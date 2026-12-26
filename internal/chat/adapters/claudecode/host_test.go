package claudecode

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"kode-stream/internal/chat"
	"kode-stream/internal/cliprocess"
)

// The whole list of what each level adds. Anything new here needs a reason.
func TestEachLevelNamesItsModeAndItsTools(t *testing.T) {
	linked := chat.Invocation{Dir: "/data/chats/c", WorkDir: "/work/docs", Workspace: "/work/docs", Conversation: "c-1", Brief: "b", AllowedTools: []string{"Edit"}, Tools: &chat.ToolServer{Tools: []string{"read_item"}}}
	for level, want := range map[chat.Level][2]string{
		chat.LevelAsk:  {"manual", "Read,Grep,Glob,Edit,Write,Bash"},
		chat.LevelEdit: {"acceptEdits", "Read,Grep,Glob,Edit,Write,Bash"},
		chat.LevelPlan: {"plan", "Read,Grep,Glob"},
	} {
		linked.Level = level
		args := []string{
			"-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--setting-sources", "project", "--strict-mcp-config",
			"--input-format", "stream-json", "--permission-prompts", "host", "--permission-prompt-tool", "stdio", "--permission-mode", want[0], "--tools", want[1],
			"--append-system-prompt", "b", "--system-prompt-snapshot", "off", "--mcp-config", "/data/chats/c/chat-tools.json",
			"--allowedTools", "mcp__kode-stream__read_item,Edit(./**)", "--session-id", "c-1",
		}
		if got := Args(linked); !slices.Equal(got, args) {
			t.Errorf("%s: args = %q", level, got)
		}
	}
	if !slices.Equal(readTools, []string{"Read", "Grep", "Glob"}) {
		t.Errorf("a level changed the read tools: %v", readTools)
	}
	if got := Args(chat.Invocation{Conversation: "c-1", Level: chat.LevelRead}); !slices.Equal(got, Args(chat.Invocation{Conversation: "c-1"})) || slices.Contains(got, "--input-format") {
		t.Errorf("read: args = %q", got)
	}
}

const editLine = `{"type":"control_request","request_id":"r-1","request":{"subtype":"can_use_tool","tool_name":"Edit","display_name":"Edit","input":{"file_path":"CHECKOUT/1.txt","old_string":"color: red","new_string":"color: blue","replace_all":false},"description":"1.txt","permission_suggestions":[{"type":"setMode","mode":"acceptEdits","destination":"session"}],"tool_use_id":"toolu_1"}}`

// asking stands in for a turn that asks once. Like the CLI, it ends only when its input closes.
func asking(t *testing.T, checkout, question string) (string, string) {
	t.Helper()
	record := filepath.Join(t.TempDir(), "record")
	script := "#!/bin/sh\npwd > '" + record + ".pwd'\nIFS= read -r line\nprintf '%s\\n' \"$line\" > '" + record + ".message'\ncat <<'LINES'\n" +
		`{"type":"assistant","message":{"id":"m1","content":[{"type":"text","text":"I change it."},{"type":"tool_use","id":"toolu_1","name":"Edit","input":{"file_path":"1.txt"}}]}}` + "\n" +
		strings.ReplaceAll(question, "CHECKOUT", checkout) + "\nLINES\nIFS= read -r line\nprintf '%s\\n' \"$line\" > '" + record + ".answer'\ncat <<'LINES'\n" +
		`{"type":"assistant","message":{"id":"m2","content":[{"type":"text","text":"Done."}]}}` + "\n" +
		`{"type":"result","subtype":"success","is_error":false,"result":"Done."}` + "\nLINES\ncat > '" + record + ".rest'\necho closed >> '" + record + ".rest'\n"
	path := filepath.Join(filepath.Dir(record), "claude")
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	return path, record
}

func recorded(record, part string) string {
	data, _ := os.ReadFile(record + part)
	return strings.TrimSpace(string(data))
}

type asked struct {
	result    chat.Result
	events    []chat.Event
	questions []chat.Question
	record    string
}

func ask(t *testing.T, level chat.Level, question string, answer chat.Answer) asked {
	t.Helper()
	checkout, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	binary, record := asking(t, checkout, question)
	seen := asked{record: record}
	seen.result, err = newEngine().Turn(context.Background(), chat.Invocation{Dir: t.TempDir(), WorkDir: checkout, Workspace: checkout, Level: level, Message: "/change \"red\"\nto blue", Tools: &chat.ToolServer{Tools: []string{"search_items"}}, Settings: chat.EngineSettings{Executable: binary},
		Ask: func(q chat.Question) func(context.Context) chat.Answer {
			seen.questions = append(seen.questions, q)
			return func(context.Context) chat.Answer { return answer }
		}}, func(event chat.Event) { seen.events = append(seen.events, event) })
	if err != nil || !seen.result.Finished || seen.result.Failed {
		t.Fatalf("result = %+v, err = %v", seen.result, err)
	}
	if recorded(record, ".pwd") != checkout || recorded(record, ".rest") != "closed" {
		t.Fatalf("the turn ran in %q, and its input ended with %q", recorded(record, ".pwd"), recorded(record, ".rest"))
	}
	return seen
}

func TestAQuestionGoesToThePersonAndTheAnswerToTheProcess(t *testing.T) {
	for name, given := range map[string]struct {
		answer chat.Answer
		want   string
	}{
		"allow":          {chat.Answer{Allow: true}, `{"response":{"request_id":"r-1","response":{"behavior":"allow","updatedInput":INPUT},"subtype":"success"},"type":"control_response"}`},
		"allow for chat": {chat.Answer{Allow: true, ForChat: true}, `{"response":{"request_id":"r-1","response":{"behavior":"allow","updatedInput":INPUT,"updatedPermissions":[{"type":"addRules","rules":[{"toolName":"Edit","ruleContent":"./**"}],"behavior":"allow","destination":"session"}]},"subtype":"success"},"type":"control_response"}`},
		"deny":           {chat.Answer{Message: "The person said no."}, `{"response":{"request_id":"r-1","response":{"behavior":"deny","message":"The person said no."},"subtype":"success"},"type":"control_response"}`},
	} {
		seen := ask(t, chat.LevelAsk, editLine, given.answer)
		if len(seen.questions) != 1 {
			t.Fatalf("%s: questions = %+v", name, seen.questions)
		}
		question := seen.questions[0]
		if question.ID != "r-1" || question.Tool != "Edit" || question.ToolUseID != "toolu_1" || question.Allowance != "Edit" || len(question.Files) != 1 || !strings.HasPrefix(question.Text, "Edit") {
			t.Errorf("%s: question = %+v", name, question)
		}
		if got, want := recorded(seen.record, ".answer"), strings.ReplaceAll(given.want, "INPUT", string(question.Input)); got != want {
			t.Errorf("%s: the process read %s, want %s", name, got, want)
		}
		if got, want := recorded(seen.record, ".message"), `{"message":{"content":" /change \"red\"\nto blue","role":"user"},"type":"user"}`; got != want {
			t.Errorf("%s: the message was %s", name, got)
		}
		if at := slices.IndexFunc(seen.events, func(event chat.Event) bool { return event.Type == chat.EventTool }); at < 0 || seen.events[at].ToolUseID != question.ToolUseID {
			t.Errorf("%s: events = %+v", name, seen.events)
		}
	}
}

func TestOnlyAnEditInTheCheckoutCanBeAllowedForTheChat(t *testing.T) {
	bash := `{"type":"control_request","request_id":"r-2","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"sh a.sh"},"permission_suggestions":[{"type":"addRules","rules":[{"toolName":"Bash","ruleContent":"sh a.sh"}],"behavior":"allow","destination":"localSettings"}],"tool_use_id":"toolu_1"}}`
	for question, want := range map[string]string{
		editLine: "Edit",
		strings.Replace(editLine, `"tool_name":"Edit"`, `"tool_name":"Write"`, 1): "Edit",
		strings.Replace(editLine, "CHECKOUT/1.txt", "1.txt", 1):                   "Edit",
		strings.Replace(editLine, "CHECKOUT/1.txt", "/etc/hosts", 1):              "",
		strings.Replace(editLine, "CHECKOUT/1.txt", "CHECKOUT/../1.txt", 1):       "",
		strings.Replace(editLine, "CHECKOUT/1.txt", "", 1):                        "",
		bash: "",
	} {
		if got := ask(t, chat.LevelAsk, question, chat.Answer{Allow: true}).questions[0].Allowance; got != want {
			t.Errorf("%s offers %q, want %q", question, got, want)
		}
	}
}

// The lines of a real turn at the level plan. The CLI made a thinking block of what the agent wrote before its last call,
// so only the last message is sure to reach the person.
func TestThePlanIsTheLastMessageOfTheAnswer(t *testing.T) {
	path := filepath.Join(t.TempDir(), "claude")
	script := "#!/bin/sh\nIFS= read -r line\ncat <<'LINES'\n" +
		`{"type":"assistant","message":{"id":"m1","content":[{"type":"thinking","thinking":"I found the color in style.css."}]}}` + "\n" +
		`{"type":"assistant","message":{"id":"m1","content":[{"type":"tool_use","id":"toolu_1","name":"Read","input":{"file_path":"style.css"}}]}}` + "\n" +
		`{"type":"stream_event","event":{"type":"message_start","message":{"id":"m2"}}}` + "\n" +
		`{"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"text","text":""}}}` + "\n" +
		`{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"## Plan\n\n"}}}` + "\n" +
		`{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Make it blue."}}}` + "\n" +
		`{"type":"assistant","message":{"id":"m2","content":[{"type":"text","text":"## Plan\n\nMake it blue."}]}}` + "\n" +
		`{"type":"result","subtype":"success","is_error":false,"result":"## Plan\n\nMake it blue."}` + "\nLINES\ncat >/dev/null\n"
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	var said strings.Builder
	result, err := newEngine().Turn(context.Background(), chat.Invocation{Dir: t.TempDir(), Level: chat.LevelPlan, Message: "Plan it", Settings: chat.EngineSettings{Executable: path}},
		func(event chat.Event) { said.WriteString(string(event.Type) + ":" + event.Text + "|") })
	if err != nil || !result.Finished || result.Failed {
		t.Fatalf("result = %+v, err = %v", result, err)
	}
	if got := said.String(); !strings.HasSuffix(got, "|text:## Plan\n\n|text:Make it blue.|") || strings.Contains(got, "I found") {
		t.Fatalf("events = %q", got)
	}
}

func TestAChatToolIsAllowedWithoutAQuestion(t *testing.T) {
	tool := `{"type":"control_request","request_id":"r-4","request":{"subtype":"can_use_tool","tool_name":"mcp__kode-stream__%s","input":{"query":"plan"},"tool_use_id":"toolu_1"}}`
	seen := ask(t, chat.LevelPlan, fmt.Sprintf(tool, "search_items"), chat.Answer{Message: "no"})
	if got := recorded(seen.record, ".answer"); len(seen.questions) != 0 || got != `{"response":{"request_id":"r-4","response":{"behavior":"allow","updatedInput":{"query":"plan"}},"subtype":"success"},"type":"control_response"}` {
		t.Errorf("questions = %+v, answer = %s", seen.questions, got)
	}
	if other := ask(t, chat.LevelPlan, fmt.Sprintf(tool, "drop_items"), chat.Answer{Message: "no"}); len(other.questions) != 1 || !strings.Contains(recorded(other.record, ".answer"), `"behavior":"deny"`) {
		t.Errorf("a tool that the turn does not have: questions = %+v", other.questions)
	}
}

// Under the guard, as the server runs it: a stop ends the wait and the process, and nothing is answered.
func TestACancelledTurnThatAsksEnds(t *testing.T) {
	cliprocess.UseGuard(os.Args[0])
	t.Cleanup(func() { cliprocess.UseGuard("") })
	binary, record := asking(t, "/work", editLine)
	ctx, cancel := context.WithCancel(context.Background())
	started := time.Now()
	result, err := newEngine().Turn(ctx, chat.Invocation{Dir: t.TempDir(), Level: chat.LevelAsk, Settings: chat.EngineSettings{Executable: binary},
		Ask: func(chat.Question) func(context.Context) chat.Answer {
			cancel()
			return func(ctx context.Context) chat.Answer { <-ctx.Done(); return chat.Answer{Allow: true} }
		}}, func(chat.Event) {})
	if err != nil || result.Finished || time.Since(started) > 4*time.Second || recorded(record, ".answer") != "" {
		t.Fatalf("result = %+v, err = %v, after %s, answer = %q", result, err, time.Since(started), recorded(record, ".answer"))
	}
}

// A process that ends in the middle of a question leaves no wait behind.
func TestAProcessThatEndsWhileItAsksEndsTheTurn(t *testing.T) {
	path := filepath.Join(t.TempDir(), "claude")
	if err := os.WriteFile(path, []byte("#!/bin/sh\nIFS= read -r line\ncat <<'LINES'\n"+editLine+"\nLINES\nexit 3\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	released := false
	result, err := newEngine().Turn(context.Background(), chat.Invocation{Dir: t.TempDir(), Level: chat.LevelAsk, Settings: chat.EngineSettings{Executable: path},
		Ask: func(chat.Question) func(context.Context) chat.Answer {
			return func(ctx context.Context) chat.Answer { <-ctx.Done(); released = true; return chat.Answer{} }
		}}, func(chat.Event) {})
	if err != nil || result.Finished || !released {
		t.Fatalf("result = %+v, err = %v, released = %v", result, err, released)
	}
}
