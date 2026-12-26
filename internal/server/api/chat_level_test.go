package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kode-stream/internal/chat"
	"kode-stream/internal/common/models"
	"kode-stream/internal/storage/storagetest"
	"kode-stream/internal/system"
)

// askingChatEngine asks one question for each turn and ends with the answer.
type askingChatEngine struct{}

func (askingChatEngine) ID() string { return "fake" }

func (askingChatEngine) Turn(ctx context.Context, invocation chat.Invocation, _ func(chat.Event)) (chat.Result, error) {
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

// levelAPI wires the capability into the chats as the server does.
func levelAPI(t *testing.T, config system.RuntimeConfig) func(method, path, body string, want int) map[string]any {
	t.Helper()
	dir := t.TempDir()
	service := chat.New(chat.Dependencies{Repository: storagetest.OpenIn(t, dir, nil).Chats, Engine: askingChatEngine{}, Transcripts: noTranscripts{dir}, Root: filepath.Join(dir, "chats"), Workspaces: checkouts{t.TempDir()},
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

func TestOnlyTheAnswerRouteNeedsASecondCapability(t *testing.T) {
	apiHandler := &API{}
	apiHandler.initializeControllers()
	for _, route := range routeManifest(apiHandler) {
		if route.access != protectedRoute {
			continue
		}
		policy, _ := policyForRoute(route)
		if answers := route.path == "/chat/sessions/:id/questions/:question"; answers != (policy.also != "") || (answers && (policy.also != models.CapabilityAI || policy.capability != models.CapabilityChat)) {
			t.Errorf("%s %s needs %q and %q", route.method, route.path, policy.capability, policy.also)
		}
	}
}
