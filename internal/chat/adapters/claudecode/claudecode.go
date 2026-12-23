// Package claudecode answers a chat's message with one headless process of Claude Code.
package claudecode

import (
	"context"
	"encoding/json"
	"strings"

	"kode-stream/internal/chat"
	"kode-stream/internal/cliprocess"
	"kode-stream/internal/common/environ"
)

const ID = "claudecode"

const (
	maxLineBytes  = 4 << 20
	stderrBytes   = 64 << 10
	maxErrorChars = 600
)

// readTools are the only built-in tools a chat has. No list of allowed tools names them: a bare Read there would open
// every file the server can read.
var readTools = []string{"Read", "Grep", "Glob"}

// inherited names what the CLI may read from the server besides its profile. It holds no credential.
var inherited = []string{"CLAUDE_CONFIG_DIR", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "SSL_CERT_FILE"}

type Engine struct {
	Getenv func(string) string
	// ToolText describes a tool call in the words of the transcript reader.
	ToolText func(name string, input json.RawMessage) string
	// Executable is this binary, which also runs the chat tools.
	Executable string
}

func New(toolText func(string, json.RawMessage) string, executable string) *Engine {
	return &Engine{Getenv: environ.Get, ToolText: toolText, Executable: executable}
}

func (e *Engine) ID() string { return ID }

// Args holds no text of the person: the message goes in on standard input. scripts/chat-engine-facts.sh proves what
// these flags do.
func Args(invocation chat.Invocation) []string {
	args := []string{
		"-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
		"--setting-sources", "project", "--strict-mcp-config",
		"--permission-mode", "dontAsk", "--tools", strings.Join(readTools, ","),
	}
	if invocation.Settings.Model != "" {
		args = append(args, "--model", invocation.Settings.Model)
	}
	if invocation.Brief != "" {
		// Without the second flag, a resumed conversation keeps the brief of its first turn.
		args = append(args, "--append-system-prompt", invocation.Brief, "--system-prompt-snapshot", "off")
	}
	if invocation.Workspace != "" {
		args = append(args, "--add-dir", invocation.Workspace)
	}
	if invocation.Tools != nil {
		args = append(args, "--mcp-config", toolsPath(invocation.Dir), "--allowedTools", strings.Join(allowedTools(invocation.Tools), ","))
	}
	if invocation.Resume {
		return append(args, "--resume", invocation.Conversation)
	}
	if invocation.ForkOf != "" {
		// A Claude session is never resumed under its own id: that would write to its transcript.
		args = append(args, "--resume", invocation.ForkOf, "--fork-session")
	}
	return append(args, "--session-id", invocation.Conversation)
}

// input keeps a message that starts with a slash a message. Without the space, the CLI takes it as its own command.
func input(message string) string {
	if strings.HasPrefix(message, "/") {
		return " " + message
	}
	return message
}

func (e *Engine) Turn(ctx context.Context, invocation chat.Invocation, emit func(chat.Event)) (chat.Result, error) {
	if err := ctx.Err(); err != nil {
		return chat.Result{}, err
	}
	if invocation.Tools != nil {
		remove, err := writeTools(invocation.Dir, e.Executable, invocation.Tools)
		if err != nil {
			return chat.Result{}, err
		}
		defer remove()
	}
	cmd, release, err := cliprocess.Command(invocation.Settings.Executable, Args(invocation)...)
	if err != nil {
		return chat.Result{}, err
	}
	defer release()
	cmd.Dir = invocation.Dir
	cmd.Env = cliprocess.Environment(e.Getenv, inherited, environment(invocation))
	cmd.Stdin = strings.NewReader(input(invocation.Message))
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return chat.Result{}, err
	}
	stderr := cliprocess.NewRing(stderrBytes)
	cmd.Stderr = stderr
	cliprocess.Prepare(cmd)
	if err := cmd.Start(); err != nil {
		return chat.Result{}, err
	}
	done, watched := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(watched)
		select {
		case <-ctx.Done():
			cliprocess.NewStop(cmd, done).Terminate()
		case <-done:
		}
	}()
	stream := parser{emit: emit, toolText: e.ToolText}
	readErr := cliprocess.Lines(stdout, maxLineBytes, stream.line)
	_ = cmd.Wait()
	close(done)
	<-watched
	result := stream.result
	if !result.Finished && ctx.Err() == nil {
		err = readErr
	}
	if result.Failed || !result.Finished {
		said := stderr.String()
		result.UnknownConversation = strings.Contains(said, "No conversation found")
		if result.Error == "" {
			result.Error = said
		}
		result.Error = cliprocess.Summary(result.Error, maxErrorChars)
	}
	return result, err
}
