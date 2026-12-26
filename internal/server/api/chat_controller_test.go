package api

import (
	"bufio"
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

type heldChatEngine struct{}

func (heldChatEngine) ID() string { return "fake" }

func (heldChatEngine) Turn(ctx context.Context, invocation chat.Invocation, emit func(chat.Event)) (chat.Result, error) {
	emit(chat.Event{Type: chat.EventText, Text: "Hello"})
	<-ctx.Done()
	return chat.Result{}, nil
}

type noTranscripts struct{ dir string }

func (n noTranscripts) Path(_, conversation string) (string, error) {
	return filepath.Join(n.dir, conversation), nil
}
func (noTranscripts) Page(string, int, int) (chat.Page, error) { return chat.Page{}, nil }

type oneWorkspace struct{}

func (oneWorkspace) List(context.Context) ([]chat.Workspace, error) {
	return []chat.Workspace{{ID: "w1", Name: "Docs"}, {ID: "w2", Name: "Server", Hosted: true}}, nil
}
func (oneWorkspace) Get(_ context.Context, id string) (chat.Workspace, bool, error) {
	if id == "w2" {
		return chat.Workspace{ID: "w2", Name: "Server", Hosted: true}, true, nil
	}
	return chat.Workspace{ID: "w1", Name: "Docs"}, id == "w1", nil
}

type oneClaudeSession struct{}

func (oneClaudeSession) List(context.Context) ([]chat.ClaudeSession, error) {
	return []chat.ClaudeSession{{ID: "s1", Title: "Cart work", Source: chat.SourceCLI}}, nil
}
func (oneClaudeSession) Page(context.Context, string, int, int) (chat.Page, error) {
	return chat.Page{}, nil
}

func chatTestAPI(t *testing.T, config system.RuntimeConfig) http.Handler {
	t.Helper()
	dir := t.TempDir()
	service := chat.New(chat.Dependencies{Repository: storagetest.OpenIn(t, dir, nil).Chats, Engine: heldChatEngine{}, Transcripts: noTranscripts{dir}, Root: filepath.Join(dir, "chats"), Workspaces: oneWorkspace{}, ToolsURL: "http://127.0.0.1:1", ClaudeSessions: oneClaudeSession{},
		Settings: func() (chat.EngineSettings, error) { return chat.EngineSettings{TurnsTogether: 1}, nil }})
	t.Cleanup(func() { service.Close(5 * time.Second) })
	return New(Dependencies{Chats: service, RuntimeConfig: config}).Routes()
}

func TestAChatWorksOverTheAPI(t *testing.T) {
	server := httptest.NewServer(chatTestAPI(t, system.RuntimeConfig{AuthMode: system.AuthModeNone}))
	defer server.Close()
	call := func(method, path, body string, want int) map[string]any {
		t.Helper()
		request, _ := http.NewRequest(method, server.URL+"/api/chat/sessions"+path, strings.NewReader(body))
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		var payload map[string]any
		_ = json.NewDecoder(response.Body).Decode(&payload)
		if response.StatusCode != want {
			t.Fatalf("%s %s = %d %v, want %d", method, path, response.StatusCode, payload, want)
		}
		return payload
	}
	id := "/" + call(http.MethodPost, "", "", http.StatusCreated)["id"].(string)
	other := "/" + call(http.MethodPost, "", "", http.StatusCreated)["id"].(string)
	if saved := call(http.MethodPut, other+"/notes", `{"notes":[{"id":"n1","x":12,"y":8,"width":200,"height":120,"color":"green","text":"Ask about the cart."}]}`, http.StatusOK); len(saved["notes"].([]any)) != 1 {
		t.Fatalf("saved = %v", saved)
	}
	if read := call(http.MethodGet, other+"/notes", "", http.StatusOK)["notes"].([]any); len(read) != 1 || read[0].(map[string]any)["color"] != "green" || read[0].(map[string]any)["text"] != "Ask about the cart." {
		t.Fatalf("notes = %v", read)
	}
	if refused := call(http.MethodPut, other+"/notes", `{"notes":[{"id":"n1","width":200,"height":120,"color":"red"}]}`, http.StatusBadRequest); refused["code"] != "invalid_request" {
		t.Fatalf("refused = %v", refused)
	}
	if fork := call(http.MethodPost, "", `{"fromClaudeSession":"s1"}`, http.StatusCreated); fork["title"] != "Cart work" || fork["origin"].(map[string]any)["session"] != "s1" || fork["origin"].(map[string]any)["source"] != "cli" {
		t.Fatalf("fork = %v", fork)
	}
	for body, want := range map[string]int{`{"fromClaudeSession":"s2"}`: http.StatusNotFound, `{"fromClaudeSession":""}`: http.StatusNotFound, `{"fromClaudeSession":7}`: http.StatusBadRequest, `{"title":"x"}`: http.StatusBadRequest, `{}`: http.StatusCreated} {
		call(http.MethodPost, "", body, want)
	}
	if refused := call(http.MethodPatch, id, `{"workspaceId":"w2"}`, http.StatusForbidden); refused["code"] != "forbidden" {
		t.Fatalf("refused = %v", refused)
	}
	if sent := call(http.MethodPost, id+"/messages", `{"text":"Hi there"}`, http.StatusAccepted); sent["state"] != "answering" || sent["title"] != "Hi there" {
		t.Fatalf("sent = %v", sent)
	}
	if refused := call(http.MethodPost, id+"/messages", `{"text":"More"}`, http.StatusConflict); refused["code"] != "turn_running" {
		t.Fatalf("refused = %v", refused)
	}
	if refused := call(http.MethodPost, other+"/messages", `{"text":"More"}`, http.StatusConflict); refused["code"] != "turn_limit" {
		t.Fatalf("refused = %v", refused)
	}
	if refused := call(http.MethodPost, other+"/messages", `{"text":" "}`, http.StatusBadRequest); refused["code"] != "invalid_request" {
		t.Fatalf("refused = %v", refused)
	}

	events, err := http.Get(server.URL + "/api/chat/sessions" + id + "/events")
	if err != nil {
		t.Fatal(err)
	}
	defer events.Body.Close()
	if kind := events.Header.Get("Content-Type"); kind != "text/event-stream" {
		t.Fatalf("content type = %q", kind)
	}
	lines := bufio.NewScanner(events.Body)
	next := func() chat.Event {
		t.Helper()
		for lines.Scan() {
			if data, ok := strings.CutPrefix(lines.Text(), "data: "); ok {
				var event chat.Event
				if err := json.Unmarshal([]byte(data), &event); err != nil {
					t.Fatal(err)
				}
				return event
			}
		}
		t.Fatal("the stream ended")
		return chat.Event{}
	}
	if first := next(); first.Type != chat.EventChat || first.Chat.State != chat.StateAnswering {
		t.Fatalf("first = %+v", first)
	}
	if started, text := next(), next(); started.Message != "Hi there" || text.Text != "Hello" {
		t.Fatalf("started = %+v, text = %+v", started, text)
	}
	if stopped := call(http.MethodPost, id+"/stop", "", http.StatusOK); stopped["state"] != "idle" {
		t.Fatalf("stopped = %v", stopped)
	}
	if ended := next(); ended.Type != chat.EventEnded || !ended.Stopped || ended.Chat.State != chat.StateIdle {
		t.Fatalf("ended = %+v", ended)
	}
	if renamed := call(http.MethodPatch, id, `{"title":"Greeting"}`, http.StatusOK); renamed["title"] != "Greeting" {
		t.Fatalf("renamed = %v", renamed)
	}
	for _, body := range []string{`{"title":"Other","workspaceId":"w"}`, `{"title":" ","workspaceId":"w1"}`, `{"workspaceId":7}`, `{}`, `{"engine":"x"}`} {
		call(http.MethodPatch, id, body, http.StatusBadRequest)
	}
	if unchanged := call(http.MethodGet, id, "", http.StatusOK); unchanged["title"] != "Greeting" || unchanged["workspace"] != nil {
		t.Fatalf("a refused change left %v", unchanged)
	}
	if linked, _ := call(http.MethodPatch, id, `{"workspaceId":"w1"}`, http.StatusOK)["workspace"].(map[string]any); linked["id"] != "w1" || linked["name"] != "Docs" || linked["linkedBy"] != "person" {
		t.Fatalf("link = %v", linked)
	}
	if removed := call(http.MethodPatch, id, `{"workspaceId":null}`, http.StatusOK); removed["workspace"] != nil {
		t.Fatalf("removed = %v", removed)
	}
	if events, _ := call(http.MethodGet, id+"/timeline", "", http.StatusOK)["events"].([]any); len(events) != 2 || events[1].(map[string]any)["kind"] != "unlinked" || events[1].(map[string]any)["workspaceName"] != "Docs" {
		t.Fatalf("events = %v", events)
	}
	call(http.MethodGet, id+"/turns?before=x", "", http.StatusBadRequest)
	call(http.MethodGet, id+"/turns", "", http.StatusOK)
	call(http.MethodDelete, id, "", http.StatusNoContent)
	call(http.MethodGet, id, "", http.StatusNotFound)
	call(http.MethodGet, id+"/events", "", http.StatusNotFound)
}

func TestATaskFindsItsChatForItsOwnerOnly(t *testing.T) {
	dir, ctx, now := t.TempDir(), context.Background(), time.Now().UTC()
	repository := storagetest.OpenIn(t, dir, nil).Chats
	service := chat.New(chat.Dependencies{Repository: repository, Engine: heldChatEngine{}, Transcripts: noTranscripts{dir}, Root: dir, Workspaces: oneWorkspace{}})
	for id, owner := range map[string]string{"mine": "local", "other": "ben"} {
		if err := repository.Create(ctx, chat.Chat{ID: id, Owner: owner, Title: "Chat " + id, State: chat.StateIdle, CreatedAt: now, UpdatedAt: now}); err != nil {
			t.Fatal(err)
		}
		if _, err := repository.AddTask(ctx, owner, id, chat.TaskAdded{TaskID: "tsk-" + id, WorkspaceID: "w1", At: now}); err != nil {
			t.Fatal(err)
		}
	}
	handler := New(Dependencies{Chats: service, RuntimeConfig: system.RuntimeConfig{AuthMode: system.AuthModeNone}}).Routes()
	for task, want := range map[string]int{"tsk-mine": http.StatusOK, "tsk-other": http.StatusNotFound, "tsk-none": http.StatusNotFound} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/chat/tasks/"+task, nil))
		if response.Code != want || (want == http.StatusOK) != strings.Contains(response.Body.String(), `"id":"mine"`) || strings.Contains(response.Body.String(), "Chat other") {
			t.Errorf("%s: %d %s", task, response.Code, response.Body)
		}
	}
}

// A list of chats is personal, so every route is off with the capability, reads included.
func TestNoChatRouteAnswersWithoutTheCapability(t *testing.T) {
	disabled := chatTestAPI(t, system.RuntimeConfig{AuthMode: system.AuthModeNone, Disabled: []models.Capability{models.CapabilityChat}})
	shared := chatTestAPI(t, testSignInRuntimeConfig())
	apiHandler := &API{}
	apiHandler.initializeControllers()
	routes := 0
	for _, route := range routeManifest(apiHandler) {
		if route.owner != "chat" && route.owner != "chat-tools" {
			continue
		}
		routes++
		for name, call := range map[string]func(*httptest.ResponseRecorder){
			"disabled": func(w *httptest.ResponseRecorder) {
				disabled.ServeHTTP(w, httptest.NewRequest(route.method, routePath(route), strings.NewReader(`{}`)))
			},
			"with sign-in": func(w *httptest.ResponseRecorder) {
				shared.ServeHTTP(w, signInRequest(route.method, routePath(route), models.RoleAdmin))
			},
		} {
			response := httptest.NewRecorder()
			call(response)
			if response.Code != http.StatusForbidden {
				t.Errorf("%s: %s %s status = %d, want 403", name, route.method, route.path, response.Code)
			}
		}
	}
	if routes != 19 {
		t.Fatalf("%d chat routes, want 19", routes)
	}
}
