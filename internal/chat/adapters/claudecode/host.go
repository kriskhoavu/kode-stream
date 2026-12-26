package claudecode

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"kode-stream/internal/chat"
)

const exitPlanMode = "ExitPlanMode"

const (
	// allowanceEdit is what a chat keeps when the person allows file edits for all of it. The CLI applies a rule for Edit
	// to every tool that edits files.
	allowanceEdit = "Edit"
	// checkoutFiles limits that rule to the directory that the turn runs in. A bare rule would allow an edit of every file
	// that the server can write.
	checkoutFiles = "./**"
)

// request is a permission question of the CLI.
type request struct {
	Subtype   string          `json:"subtype"`
	ToolName  string          `json:"tool_name"`
	Input     json.RawMessage `json:"input"`
	ToolUseID string          `json:"tool_use_id"`
}

// host is the other side of a turn that may ask. It writes the message and the answers to the process's standard input,
// one line each, as scripts/chat-engine-facts.sh proves them.
type host struct {
	invocation chat.Invocation
	// ctx ends the waits for the person when the turn is over.
	ctx    context.Context
	cancel context.CancelCauseFunc
	waits  sync.WaitGroup

	mu     sync.Mutex
	stdin  io.WriteCloser
	closed sync.Once
}

var errAnswered = errors.New("the turn is over")

func newHost(ctx context.Context, stdin io.WriteCloser, invocation chat.Invocation) *host {
	ctx, cancel := context.WithCancelCause(ctx)
	return &host{invocation: invocation, ctx: ctx, cancel: cancel, stdin: stdin}
}

func (h *host) say(message string) {
	h.write(map[string]any{"type": "user", "message": map[string]any{"role": "user", "content": message}})
}

// write drops what a process that ended cannot read. Its end is on its standard output.
func (h *host) write(line any) {
	data, err := json.Marshal(line)
	if err != nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	_, _ = h.stdin.Write(append(data, '\n'))
}

// close ends the input, and with it the process. No question stays open.
func (h *host) close() {
	h.closed.Do(func() {
		h.cancel(errAnswered)
		_ = h.stdin.Close()
	})
	h.waits.Wait()
}

// ask opens the question at once, so it keeps its place among the events, and waits for the answer beside the stream.
func (h *host) ask(id string, asked request, question chat.Question) {
	wait := func(context.Context) chat.Answer { return chat.Answer{Message: "Nobody can answer this question."} }
	if h.invocation.Ask != nil {
		wait = h.invocation.Ask(question)
	}
	h.waits.Go(func() {
		answer := wait(h.ctx)
		if h.ctx.Err() == nil {
			h.respond(id, asked, answer)
		}
	})
}

func (h *host) respond(id string, asked request, answer chat.Answer) {
	h.write(map[string]any{"type": "control_response", "response": map[string]any{"subtype": "success", "request_id": id, "response": decision(asked, answer)}})
}

// isChatTool finds the tools that a chat has at every level. The CLI allows them by name, but in the plan mode it asks
// for them all the same.
func (h *host) isChatTool(name string) bool {
	tool, ok := strings.CutPrefix(name, ToolPrefix)
	return ok && h.invocation.Tools != nil && slices.Contains(h.invocation.Tools.Tools, tool)
}

func (h *host) allow(id string, asked request) {
	h.waits.Go(func() { h.respond(id, asked, chat.Answer{Allow: true}) })
}

type ruleUpdate struct {
	Type        string `json:"type"`
	Rules       []rule `json:"rules"`
	Behavior    string `json:"behavior"`
	Destination string `json:"destination"`
}

type rule struct {
	ToolName    string `json:"toolName"`
	RuleContent string `json:"ruleContent,omitempty"`
}

// decision never sends one of the CLI's own suggestions back: they reach further than the question.
func decision(asked request, answer chat.Answer) map[string]any {
	if !answer.Allow {
		return map[string]any{"behavior": "deny", "message": answer.Message}
	}
	allow := map[string]any{"behavior": "allow", "updatedInput": asked.Input}
	if answer.ForChat {
		allow["updatedPermissions"] = []ruleUpdate{{Type: "addRules", Rules: []rule{{ToolName: allowanceEdit, RuleContent: checkoutFiles}}, Behavior: "allow", Destination: "session"}}
	}
	return allow
}

// allowance is what the person may allow for the whole chat: edits of the checkout's files. A command is never that, and
// neither is a file outside the checkout.
func (h *host) allowance(asked request) string {
	if asked.ToolName != "Edit" && asked.ToolName != "Write" {
		return ""
	}
	var edit struct {
		FilePath string `json:"file_path"`
	}
	if json.Unmarshal(asked.Input, &edit) != nil || edit.FilePath == "" {
		return ""
	}
	path := edit.FilePath
	if !filepath.IsAbs(path) {
		path = filepath.Join(h.invocation.Directory(), path)
	}
	// The CLI compares paths as they are written, so a path that reaches the checkout through a link asks each time.
	if inside, err := filepath.Rel(h.invocation.Directory(), path); err != nil || !filepath.IsLocal(inside) {
		return ""
	}
	return allowanceEdit
}
