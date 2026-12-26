package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kode-stream/internal/chat"
	"kode-stream/internal/common/models"
	"kode-stream/internal/harness/domain"
	"kode-stream/internal/storage/storagetest"
	"kode-stream/internal/system"
)

// askingChatEngine asks one question for each turn and ends with the answer. It writes its transcripts in a directory.
type askingChatEngine struct{ transcripts string }

func (askingChatEngine) ID() string { return "fake" }

func (e askingChatEngine) Turn(ctx context.Context, invocation chat.Invocation, _ func(chat.Event)) (chat.Result, error) {
	if err := os.WriteFile(filepath.Join(e.transcripts, invocation.Conversation), nil, 0o600); err != nil {
		return chat.Result{}, err
	}
	invocation.Ask(chat.Question{ID: "q-1", Tool: "Edit", Text: "Edit · notes.md", Files: []string{"notes.md"}, Input: json.RawMessage(`{"file_path":"notes.md"}`), ToolUseID: "call-1", Allowance: "Edit"})(ctx)
	return chat.Result{Finished: true}, nil
}

type checkouts struct{ dir string }

func (c checkouts) List(context.Context) ([]chat.Workspace, error) {
	return []chat.Workspace{{ID: "w1", Name: "Docs", Path: c.dir}, {ID: "w2", Name: "Server", Path: c.dir, Hosted: true}, {ID: "w3", Name: "Gone", Path: filepath.Join(c.dir, "gone")}}, nil
}

func (c checkouts) Get(ctx context.Context, id string) (chat.Workspace, bool, error) {
	all, _ := c.List(ctx)
	for _, workspace := range all {
		if workspace.ID == id {
			return workspace, true, nil
		}
	}
	return chat.Workspace{}, false, nil
}

// oneTerminal holds the conversation that opened last.
type oneTerminal struct{ conversation string }

func (*oneTerminal) Keep(chat.CardSession) error { return nil }
func (*oneTerminal) Drop(string) error           { return nil }
func (o *oneTerminal) Terminal(conversation string) string {
	if conversation == o.conversation {
		return "embedded-1"
	}
	return ""
}
func (o *oneTerminal) Open(terminal chat.Terminal) (string, error) {
	o.conversation = terminal.Conversation
	return "embedded-1", nil
}

// levelAPI wires the capability into the chats as the server does.
func levelAPI(t *testing.T, config system.RuntimeConfig) func(method, path, body string, want int) map[string]any {
	t.Helper()
	dir := t.TempDir()
	service := chat.New(chat.Dependencies{Repository: storagetest.OpenIn(t, dir, nil).Chats, Engine: askingChatEngine{dir}, Transcripts: noTranscripts{dir}, Root: filepath.Join(dir, "chats"), Workspaces: checkouts{t.TempDir()},
		Sessions: &oneTerminal{},
		Tasks:    oneTask{},
		MayEdit:  config.Capabilities(models.RoleAdmin)[models.CapabilityAI],
		Settings: func() (chat.EngineSettings, error) { return chat.EngineSettings{TurnsTogether: 1}, nil }})
	t.Cleanup(func() { service.Close(5 * time.Second) })
	handler := New(Dependencies{Chats: service, RuntimeConfig: config}).Routes()
	return func(method, path, body string, want int) map[string]any {
		t.Helper()
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(method, "/api/chat/sessions"+path, strings.NewReader(body)))
		var payload map[string]any
		_ = json.Unmarshal(response.Body.Bytes(), &payload)
		if response.Code != want {
			t.Fatalf("%s %s %s = %d %s, want %d", method, path, body, response.Code, response.Body, want)
		}
		return payload
	}
}

func TestAChatAsksAndIsAnsweredOverTheAPI(t *testing.T) {
	call := levelAPI(t, system.RuntimeConfig{AuthMode: system.AuthModeNone})
	created := call(http.MethodPost, "", `{"workspaceId":"w1","level":"ask","itemKey":"KS-1"}`, http.StatusCreated)
	if created["level"] != "ask" || created["itemKey"] != "KS-1" || created["workspace"].(map[string]any)["id"] != "w1" {
		t.Fatalf("created = %v", created)
	}
	id := "/" + created["id"].(string)
	asking := func() map[string]any {
		t.Helper()
		for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(2 * time.Millisecond) {
			if found := call(http.MethodGet, id, "", http.StatusOK); found["state"] == "asking" {
				return found["question"].(map[string]any)
			}
		}
		t.Fatal("the chat does not ask")
		return nil
	}
	call(http.MethodPost, id+"/messages", `{"text":"Change it"}`, http.StatusAccepted)
	question := asking()
	if question["id"] != "q-1" || question["tool"] != "Edit" || question["text"] != "Edit · notes.md" || question["allowChat"] != true || question["toolUseId"] != "call-1" || question["input"].(map[string]any)["file_path"] != "notes.md" || question["expiresAt"] == nil {
		t.Fatalf("question = %v", question)
	}
	if refused := call(http.MethodPut, id+"/level", `{"level":"read"}`, http.StatusConflict); refused["code"] != "turn_running" {
		t.Fatalf("refused = %v", refused)
	}
	for body, want := range map[string]int{`{"decision":"always"}`: http.StatusBadRequest, `{}`: http.StatusBadRequest, `{"allow":true}`: http.StatusBadRequest} {
		call(http.MethodPost, id+"/questions/q-1", body, want)
	}
	if closed := call(http.MethodPost, id+"/questions/q-2", `{"decision":"allow"}`, http.StatusConflict); closed["code"] != "question_closed" {
		t.Fatalf("closed = %v", closed)
	}
	if answered := call(http.MethodPost, id+"/questions/q-1", `{"decision":"allow_chat"}`, http.StatusOK); answered["question"] != nil || answered["allowedTools"].([]any)[0] != "Edit" {
		t.Fatalf("answered = %v", answered)
	}
	call(http.MethodPost, id+"/stop", "", http.StatusOK)
	if raised := call(http.MethodPut, id+"/level", `{"level":"edit"}`, http.StatusOK); raised["level"] != "edit" || raised["allowedTools"] != nil {
		t.Fatalf("raised = %v", raised)
	}
	call(http.MethodPut, id+"/level", `{"level":"root"}`, http.StatusBadRequest)
	call(http.MethodPut, "/none/level", `{"level":"read"}`, http.StatusNotFound)
	call(http.MethodPost, "/none/questions/q-1", `{"decision":"deny"}`, http.StatusNotFound)
	for body, want := range map[string]string{`{"level":"ask"}`: "not_linked", `{"level":"ask","workspaceId":"w3"}`: "no_checkout"} {
		if refused := call(http.MethodPost, "", body, http.StatusConflict); refused["code"] != want {
			t.Fatalf("%s: refused = %v", body, refused)
		}
	}
	if refused := call(http.MethodPost, "", `{"level":"ask","workspaceId":"w2"}`, http.StatusForbidden); refused["code"] != "forbidden" {
		t.Fatalf("refused = %v", refused)
	}
}

// Without the AI capability a chat still talks and reads. It takes no higher level and no answer.
func TestAChatWithoutTheAICapabilityStaysReadOnly(t *testing.T) {
	call := levelAPI(t, system.RuntimeConfig{AuthMode: system.AuthModeNone, Disabled: []models.Capability{models.CapabilityAI}})
	created := call(http.MethodPost, "", `{"workspaceId":"w1"}`, http.StatusCreated)
	if created["level"] != "read" {
		t.Fatalf("created = %v", created)
	}
	id := "/" + created["id"].(string)
	call(http.MethodPost, "", `{"workspaceId":"w1","level":"plan"}`, http.StatusForbidden)
	for _, level := range []string{"ask", "edit", "plan"} {
		if refused := call(http.MethodPut, id+"/level", `{"level":"`+level+`"}`, http.StatusForbidden); refused["code"] != "forbidden" {
			t.Fatalf("refused = %v", refused)
		}
	}
	call(http.MethodPut, id+"/level", `{"level":"read"}`, http.StatusOK)
	if refused := call(http.MethodPost, id+"/questions/q-1", `{"decision":"allow"}`, http.StatusForbidden); refused["error"] != "ai is off for you on this server" {
		t.Fatalf("refused = %v", refused)
	}
}

func TestAChatOpensInATerminalOverTheAPI(t *testing.T) {
	call := levelAPI(t, system.RuntimeConfig{AuthMode: system.AuthModeNone})
	id := "/" + call(http.MethodPost, "", `{"workspaceId":"w1","level":"ask"}`, http.StatusCreated)["id"].(string)
	if refused := call(http.MethodPost, id+"/terminal", "", http.StatusConflict); refused["code"] != "not_on_checkout" {
		t.Fatalf("refused = %v", refused)
	}
	call(http.MethodPost, "/none/terminal", "", http.StatusNotFound)
	call(http.MethodPost, id+"/messages", `{"text":"Change it"}`, http.StatusAccepted)
	if refused := call(http.MethodPost, id+"/terminal", "", http.StatusConflict); refused["code"] != "turn_running" {
		t.Fatalf("refused = %v", refused)
	}
	call(http.MethodPost, id+"/stop", "", http.StatusOK)
	if opened := call(http.MethodPost, id+"/terminal", "", http.StatusOK); opened["terminal"] != "embedded-1" || opened["onCheckout"] != true {
		t.Fatalf("opened = %v", opened)
	}
	for _, request := range [][3]string{{http.MethodPost, id + "/messages", `{"text":"Go on"}`}, {http.MethodPost, id + "/terminal", ""}, {http.MethodDelete, id, ""}} {
		if refused := call(request[0], request[1], request[2], http.StatusConflict); refused["code"] != "terminal_open" {
			t.Fatalf("%v: refused = %v", request, refused)
		}
	}
	closed := levelAPI(t, system.RuntimeConfig{AuthMode: system.AuthModeNone, Disabled: []models.Capability{models.CapabilityAI}})
	closed(http.MethodPost, id+"/terminal", "", http.StatusForbidden)
}

// oneTask is a harness that holds the task of the card KS-1.
type oneTask struct{ chat.Tasks }

func (oneTask) Task(_ context.Context, id string) (chat.TaskView, bool, error) {
	return chat.TaskView{Task: domain.Task{ID: "tsk-1", WorkspaceID: "w1", Source: domain.Source{Key: "KS-1"}}}, id == "tsk-1", nil
}

func (oneTask) Works(context.Context) (map[string]chat.TaskWork, error) { return nil, nil }

func TestAChatNotesAStartedTaskOverTheAPI(t *testing.T) {
	call := levelAPI(t, system.RuntimeConfig{AuthMode: system.AuthModeNone})
	id := "/" + call(http.MethodPost, "", `{"workspaceId":"w1","itemKey":"KS-1"}`, http.StatusCreated)["id"].(string)
	if noted := call(http.MethodPost, id+"/tasks", `{"taskId":"tsk-1"}`, http.StatusOK); noted["tasks"].([]any)[0].(map[string]any)["id"] != "tsk-1" {
		t.Fatalf("noted = %v", noted)
	}
	if event := call(http.MethodGet, id+"/timeline", "", http.StatusOK)["events"].([]any)[1].(map[string]any); event["kind"] != "task_created" || event["actor"] != "person" || event["taskId"] != "tsk-1" {
		t.Fatalf("event = %v", event)
	}
	if refused := call(http.MethodPost, id+"/tasks", `{"taskId":"tsk-2"}`, http.StatusNotFound); refused["code"] != "nothing_found" {
		t.Fatalf("refused = %v", refused)
	}
	other := "/" + call(http.MethodPost, "", `{"workspaceId":"w1"}`, http.StatusCreated)["id"].(string)
	call(http.MethodPost, other+"/tasks", `{"taskId":"tsk-1"}`, http.StatusBadRequest)
	call(http.MethodPost, "/none/tasks", `{"taskId":"tsk-1"}`, http.StatusNotFound)
	closed := levelAPI(t, system.RuntimeConfig{AuthMode: system.AuthModeNone, Disabled: []models.Capability{models.CapabilityHarness}})
	if refused := closed(http.MethodPost, id+"/tasks", `{"taskId":"tsk-1"}`, http.StatusForbidden); refused["error"] != "harness is off for you on this server" {
		t.Fatalf("refused = %v", refused)
	}
}

func TestOnlyTheAnswerTheTerminalAndTheStartedTaskNeedASecondCapability(t *testing.T) {
	second := map[string]models.Capability{"/chat/sessions/:id/questions/:question": models.CapabilityAI, "/chat/sessions/:id/terminal": models.CapabilityAI, "/chat/sessions/:id/tasks": models.CapabilityHarness}
	apiHandler := &API{}
	apiHandler.initializeControllers()
	for _, route := range routeManifest(apiHandler) {
		if route.access != protectedRoute {
			continue
		}
		policy, _ := policyForRoute(route)
		if policy.also != second[route.path] || (policy.also != "" && policy.capability != models.CapabilityChat) {
			t.Errorf("%s %s needs %q and %q", route.method, route.path, policy.capability, policy.also)
		}
	}
}
