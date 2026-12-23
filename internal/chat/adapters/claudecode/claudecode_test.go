package claudecode

import (
	"context"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"kode-stream/internal/ai"
	"kode-stream/internal/chat"
	"kode-stream/internal/cliprocess"
)

// The test binary stands in for kode-stream: started with the guard's command, it is the guard.
func TestMain(m *testing.M) {
	if len(os.Args) > 1 && os.Args[1] == cliprocess.GuardCommand {
		os.Exit(cliprocess.RunGuard(os.Args[2:]))
	}
	os.Exit(m.Run())
}

func fakeClaude(t *testing.T, output string) (string, string) {
	t.Helper()
	dir := t.TempDir()
	record := filepath.Join(dir, "record")
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" > '" + record + ".args'\ncat > '" + record + ".stdin'\nenv > '" + record + ".env'\n" + output + "\n"
	path := filepath.Join(dir, "claude")
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	return path, record
}

func newEngine() *Engine {
	return &Engine{ToolText: ai.ClaudeToolCallText, Getenv: func(name string) string {
		return map[string]string{"PATH": os.Getenv("PATH"), "HOME": "/home/test", "ANTHROPIC_API_KEY": "loose", "CLAUDE_CONFIG_DIR": "/cfg"}[name]
	}}
}

func turn(t *testing.T, ctx context.Context, invocation chat.Invocation) (chat.Result, []chat.Event) {
	t.Helper()
	invocation.Dir = t.TempDir()
	events := []chat.Event{}
	result, err := newEngine().Turn(ctx, invocation, func(event chat.Event) { events = append(events, event) })
	if err != nil {
		t.Fatal(err)
	}
	return result, events
}

func TestATurnHasTheReadToolsAndKeepsTheMessageOffItsArguments(t *testing.T) {
	first := Args(chat.Invocation{Conversation: "c-1", Brief: "the brief", Message: "secret", Settings: chat.EngineSettings{Model: "haiku"}})
	line := strings.Join(first, " ")
	for _, want := range []string{"--tools Read,Grep,Glob", "--permission-mode dontAsk", "--setting-sources project", "--strict-mcp-config", "--include-partial-messages", "--model haiku", "--append-system-prompt the brief --system-prompt-snapshot off", "--session-id c-1"} {
		if !strings.Contains(line, want) {
			t.Errorf("%q lacks %q", line, want)
		}
	}
	for _, never := range []string{"--resume", "--allowedTools", "--add-dir", "--mcp-config ", "secret"} {
		if strings.Contains(line, never) {
			t.Errorf("%q holds %q", line, never)
		}
	}
	later := Args(chat.Invocation{Conversation: "c-1", Resume: true})
	if !slices.Contains(later, "--resume") || slices.Contains(later, "--session-id") || slices.Contains(later, "--model") {
		t.Errorf("a later turn = %v", later)
	}
}

// To resume a Claude session under its own id would write to its transcript.
func TestAClaudeSessionIsOnlyEverForked(t *testing.T) {
	const session, own = "the-session", "c-1"
	whole := chat.Invocation{Dir: "/data/chats/c", Conversation: own, ForkOf: session, Brief: "b", Workspace: "/work/docs", Settings: chat.EngineSettings{Model: "haiku"}, Tools: &chat.ToolServer{Tools: []string{"read_item"}}}
	first := Args(whole)
	if !slices.Equal(first[len(first)-5:], []string{"--resume", session, "--fork-session", "--session-id", own}) {
		t.Errorf("a first turn ends with %q", first[len(first)-5:])
	}
	later := whole
	later.Resume, later.ForkOf = true, ""
	if args := Args(later); !slices.Equal(args[len(args)-2:], []string{"--resume", own}) || slices.Contains(args, "--fork-session") || slices.Contains(args, session) || !slices.Equal(args[:len(args)-2], first[:len(first)-5]) {
		t.Errorf("a later turn = %q", args)
	}
	for _, invocation := range []chat.Invocation{whole, later, {Conversation: own, ForkOf: session}, {Conversation: own, ForkOf: session, Resume: true}, {Conversation: own}} {
		args := Args(invocation)
		if at := slices.Index(args, "--resume"); at >= 0 && args[at+1] != own && !slices.Contains(args, "--fork-session") {
			t.Errorf("%q resumes a Claude session in place", args)
		}
	}
}

// The whole list of a linked chat's tools and directories. Anything new here needs a reason.
func TestALinkedChatGetsTheWorkspaceAndTheChatToolsAndNothingThatWrites(t *testing.T) {
	names := []string{}
	for _, tool := range chat.Tools() {
		names = append(names, tool.Name)
	}
	args := Args(chat.Invocation{Dir: "/data/chats/c", Conversation: "c-1", Resume: true, Brief: "b", Workspace: "/work/docs", Tools: &chat.ToolServer{URL: "http://127.0.0.1:1", Token: "turn-token", Tools: names}})
	want := []string{
		"-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--setting-sources", "project", "--strict-mcp-config", "--permission-mode", "dontAsk",
		"--tools", "Read,Grep,Glob", "--append-system-prompt", "b", "--system-prompt-snapshot", "off", "--add-dir", "/work/docs", "--mcp-config", "/data/chats/c/chat-tools.json", "--allowedTools",
		"mcp__kode-stream__list_workspaces,mcp__kode-stream__link_workspace,mcp__kode-stream__search_items,mcp__kode-stream__read_item,mcp__kode-stream__search_wiki,mcp__kode-stream__read_wiki_page,mcp__kode-stream__create_request,mcp__kode-stream__get_task",
		"--resume", "c-1",
	}
	if !slices.Equal(args, want) {
		t.Fatalf("args = %q", args)
	}
	for _, tool := range names {
		if text := ai.ClaudeToolCallText(ToolPrefix+tool, []byte(`{"query":"q"}`)); !strings.HasPrefix(text, "Kode Stream · ") || strings.Contains(text, "_") {
			t.Errorf("%s reads %q", tool, text)
		}
	}
}

func TestTheTokenIsInTheProcessEnvironmentAndNowhereElse(t *testing.T) {
	binary, record := fakeClaude(t, "")
	script, _ := os.ReadFile(binary)
	_ = os.WriteFile(binary, append(script, []byte("cat chat-tools.json > '"+record+".file'; ls -l chat-tools.json > '"+record+".mode'\n")...), 0o755)
	dir := t.TempDir()
	stale := filepath.Join(dir, "chat-tools.json")
	if err := os.WriteFile(stale, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	engine := newEngine()
	engine.Executable = "/bin/kode-stream"
	profile := map[string]string{"CLAUDE_CODE_OAUTH_TOKEN": "profile"}
	if _, err := engine.Turn(context.Background(), chat.Invocation{Dir: dir, Settings: chat.EngineSettings{Executable: binary, Env: profile}, Tools: &chat.ToolServer{URL: "http://127.0.0.1:1", Token: "turn-token"}}, func(chat.Event) {}); err != nil {
		t.Fatal(err)
	}
	read := func(suffix string) string { data, _ := os.ReadFile(record + suffix); return string(data) }
	if !strings.Contains(read(".env"), "KS_CHAT_TOOLS_TOKEN=turn-token") || len(profile) != 1 {
		t.Fatalf("env = %q, profile = %v", read(".env"), profile)
	}
	if strings.Contains(read(".args"), "turn-token") || strings.Contains(read(".file"), "turn-token") {
		t.Fatalf("args = %q, file = %q", read(".args"), read(".file"))
	}
	if file := read(".file"); !strings.Contains(file, `"${KS_CHAT_TOOLS_TOKEN}"`) || !strings.Contains(file, `"/bin/kode-stream"`) || !strings.HasPrefix(read(".mode"), "-rw-------") {
		t.Fatalf("file = %q, mode = %q", file, read(".mode"))
	}
	if _, err := os.Stat(stale); !os.IsNotExist(err) {
		t.Fatalf("the file stays after the turn: %v", err)
	}
}

// A feature flag that changes between two turns changes the system prompt, and the prompt cache then misses.
func TestEveryTurnRunsWithoutFeatureFlagsUnlessTheProfileSaysOtherwise(t *testing.T) {
	const name = "CLAUDE_CODE_DISABLE_FEATURE_FLAGS"
	for _, invocation := range []chat.Invocation{{Conversation: "c-1"}, {Conversation: "c-1", Resume: true}, {Conversation: "c-1", ForkOf: "s"}, {Tools: &chat.ToolServer{Token: "t"}}} {
		if got := environment(invocation)[name]; got != "1" {
			t.Errorf("%+v runs with %s=%q", invocation, name, got)
		}
	}
	if got := environment(chat.Invocation{Settings: chat.EngineSettings{Env: map[string]string{name: ""}}})[name]; got != "" {
		t.Errorf("the profile's value became %q", got)
	}
}

func TestTheStreamBecomesTextToolCallsAndUsage(t *testing.T) {
	binary, record := fakeClaude(t, `cat <<'LINES'
{"type":"system","subtype":"init","session_id":"c-1"}
not json at all
{"type":"stream_event","event":{"type":"message_start","message":{"id":"m1"}}}
{"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"text"}}}
{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Let me "}}}
{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"look."}}}
{"type":"assistant","message":{"id":"m1","content":[{"type":"text","text":"Let me look."}]}}
{"type":"assistant","message":{"id":"m1","content":[{"type":"tool_use","name":"Read","input":{"file_path":"notes/a.md"}}]}}
{"type":"user","message":{"content":[{"type":"tool_result","content":"tool output"}]}}
{"type":"stream_event","event":{"type":"message_start","message":{"id":"m2"}}}
{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hm"}}}
{"type":"assistant","message":{"id":"m2","content":[{"type":"text","text":"Whole."}]}}
{"type":"assistant","message":{"id":"m3","content":[{"type":"text","text":"Next."}]}}
{"type":"assistant","parent_tool_use_id":"t9","message":{"id":"m4","content":[{"type":"text","text":"Not ours."}]}}
{"type":"result","subtype":"success","is_error":false,"result":"Next.","total_cost_usd":0.42,"model_usage_since_last_result":{"haiku":{"costUSD":0.03},"opus":{"costUSD":0.04}},"usage":{"input_tokens":100,"output_tokens":50,"cache_read_input_tokens":7,"cache_creation_input_tokens":3}}
LINES`)
	result, events := turn(t, context.Background(), chat.Invocation{Message: "/usr/local is what?", Conversation: "c-1", Settings: chat.EngineSettings{Executable: binary, Env: map[string]string{"CLAUDE_CODE_OAUTH_TOKEN": "profile"}}})
	if !result.Finished || result.Failed || result.ConversationCostUSD != 0.42 || math.Abs(result.TurnCostUSD-0.07) > 1e-9 || result.Usage.OutputTokens != 50 || result.Usage.CacheReadTokens != 7 || result.Error != "" {
		t.Fatalf("result = %+v", result)
	}
	var said strings.Builder
	for _, event := range events {
		if event.Type == chat.EventTool {
			said.WriteString("[" + event.Tool + "|" + event.Text + "|" + strings.Join(event.Files, ",") + "]")
			continue
		}
		said.WriteString(event.Text)
	}
	if want := "Let me look.[Read|Read · notes/a.md|notes/a.md]Whole.\n\nNext."; said.String() != want {
		t.Fatalf("events say %q, want %q", said.String(), want)
	}
	// The space keeps the message from being a command of the CLI.
	if stdin, _ := os.ReadFile(record + ".stdin"); string(stdin) != " /usr/local is what?" {
		t.Fatalf("stdin = %q", stdin)
	}
	env, _ := os.ReadFile(record + ".env")
	if strings.Contains(string(env), "loose") || !strings.Contains(string(env), "CLAUDE_CODE_OAUTH_TOKEN=profile") || !strings.Contains(string(env), "CLAUDE_CONFIG_DIR=/cfg") {
		t.Fatalf("env = %q", env)
	}
}

func TestAFailedTurnSaysWhy(t *testing.T) {
	signIn, _ := fakeClaude(t, `echo '{"type":"assistant","error":"authentication_failed","message":{"id":"m","content":[{"type":"text","text":"Not logged in"}]}}'
echo '{"type":"result","subtype":"success","is_error":true,"result":"Not logged in","total_cost_usd":0}'
exit 1`)
	if result, events := turn(t, context.Background(), chat.Invocation{Settings: chat.EngineSettings{Executable: signIn}}); !result.Finished || !result.Failed || result.Error != "Not logged in" || len(events) != 0 {
		t.Fatalf("result = %+v, events = %+v", result, events)
	}
	unknown, _ := fakeClaude(t, `echo 'No conversation found with session ID: c-1' >&2
echo '{"type":"result","subtype":"error_during_execution","is_error":true}'
exit 1`)
	if result, _ := turn(t, context.Background(), chat.Invocation{Resume: true, Settings: chat.EngineSettings{Executable: unknown}}); !result.UnknownConversation || !result.Failed {
		t.Fatalf("result = %+v", result)
	}
	crash, _ := fakeClaude(t, `echo 'bad flag' >&2; exit 2`)
	if result, _ := turn(t, context.Background(), chat.Invocation{Settings: chat.EngineSettings{Executable: crash}}); result.Finished || result.Error != "bad flag" {
		t.Fatalf("result = %+v", result)
	}
}

func TestACancelledTurnEndsItsWholeProcessGroup(t *testing.T) {
	binary, _ := fakeClaude(t, "sleep 30 &\nwait")
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	started := time.Now()
	if result, _ := turn(t, ctx, chat.Invocation{Settings: chat.EngineSettings{Executable: binary}}); result.Finished || time.Since(started) > 4*time.Second {
		t.Fatalf("result = %+v after %s", result, time.Since(started))
	}
}

func TestAGuardedTurnReadsTheSameStreamAndEndsItsGroupOnCancel(t *testing.T) {
	cliprocess.UseGuard(os.Args[0])
	t.Cleanup(func() { cliprocess.UseGuard("") })
	guarded := newEngine
	binary, record := fakeClaude(t, `echo '{"type":"result","subtype":"success","is_error":false,"result":"Done."}'`)
	result, err := guarded().Turn(context.Background(), chat.Invocation{Dir: t.TempDir(), Message: "hello", Settings: chat.EngineSettings{Executable: binary}}, func(chat.Event) {})
	if err != nil || !result.Finished || result.Failed {
		t.Fatalf("result = %+v, err = %v", result, err)
	}
	if said, _ := os.ReadFile(record + ".stdin"); string(said) != "hello" {
		t.Fatalf("stdin = %q", said)
	}

	slow, _ := fakeClaude(t, "sleep 30 &\nwait")
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	started := time.Now()
	if result, _ := guarded().Turn(ctx, chat.Invocation{Dir: t.TempDir(), Settings: chat.EngineSettings{Executable: slow}}, func(chat.Event) {}); result.Finished || time.Since(started) > 4*time.Second {
		t.Fatalf("result = %+v after %s", result, time.Since(started))
	}
}
