package api

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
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

type tokenEngine struct{ tokens chan string }

func (tokenEngine) ID() string { return "fake" }

func (e tokenEngine) Turn(ctx context.Context, invocation chat.Invocation, _ func(chat.Event)) (chat.Result, error) {
	e.tokens <- invocation.Tools.Token
	<-ctx.Done()
	return chat.Result{}, nil
}

// The route's place in the policy is explicit: the chat capability opens it, and only a running turn's token on this
// computer is served.
func TestAChatToolAnswersOnlyARunningTurnOnThisComputer(t *testing.T) {
	apiHandler := &API{}
	apiHandler.initializeControllers()
	declared := false
	for _, route := range routeManifest(apiHandler) {
		if route.path != "/chat/tools/call" {
			continue
		}
		policy, ok := policyForRoute(route)
		declared = ok && route.owner == "chat-tools" && route.access == protectedRoute && policy.capability == models.CapabilityChat
	}
	if !declared {
		t.Fatal("the chat tools route has no policy of its own")
	}

	dir, engine := t.TempDir(), tokenEngine{tokens: make(chan string, 1)}
	service := chat.New(chat.Dependencies{Repository: storagetest.OpenIn(t, dir, nil).Chats, Engine: engine, Transcripts: noTranscripts{dir}, Root: filepath.Join(dir, "chats"), Workspaces: oneWorkspace{}, ToolsURL: "http://127.0.0.1:1",
		Settings: func() (chat.EngineSettings, error) { return chat.EngineSettings{TurnsTogether: 1}, nil }})
	t.Cleanup(func() { service.Close(5 * time.Second) })
	created, err := service.Create(context.Background(), "local", chat.NewChat{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := service.Send(context.Background(), "local", created.ID, "Hi"); err != nil {
		t.Fatal(err)
	}
	token := <-engine.tokens
	open := New(Dependencies{Chats: service, RuntimeConfig: system.RuntimeConfig{AuthMode: system.AuthModeNone}}).Routes()
	off := New(Dependencies{Chats: service, RuntimeConfig: system.RuntimeConfig{AuthMode: system.AuthModeNone, Disabled: []models.Capability{models.CapabilityChat}}}).Routes()
	shared := New(Dependencies{Chats: service, RuntimeConfig: testSignInRuntimeConfig()}).Routes()

	for _, test := range []struct {
		name    string
		handler http.Handler
		remote  string
		header  string
		body    string
		want    int
	}{
		{"a running turn", open, "127.0.0.1:5000", "Bearer " + token, `{"tool":"list_workspaces"}`, http.StatusOK},
		{"over IPv6", open, "[::1]:5000", "Bearer " + token, `{"tool":"list_workspaces"}`, http.StatusOK},
		{"another computer", open, "192.0.2.10:5000", "Bearer " + token, `{"tool":"list_workspaces"}`, http.StatusForbidden},
		{"no token", open, "127.0.0.1:5000", "", `{"tool":"list_workspaces"}`, http.StatusUnauthorized},
		{"an empty token", open, "127.0.0.1:5000", "Bearer ", `{"tool":"list_workspaces"}`, http.StatusUnauthorized},
		{"a wrong token", open, "127.0.0.1:5000", "Bearer x", `{"tool":"list_workspaces"}`, http.StatusUnauthorized},
		{"a body that names a chat", open, "127.0.0.1:5000", "Bearer " + token, `{"tool":"list_workspaces","chatId":"x"}`, http.StatusBadRequest},
		{"an unknown tool", open, "127.0.0.1:5000", "Bearer " + token, `{"tool":"start_task"}`, http.StatusBadRequest},
		{"no workspace yet", open, "127.0.0.1:5000", "Bearer " + token, `{"tool":"search_wiki","arguments":{"query":"x"}}`, http.StatusConflict},
		{"a request whose text is at the limit", open, "127.0.0.1:5000", "Bearer " + token, `{"tool":"search_items","arguments":{"text":"` + strings.Repeat(`\u003c`, domain.MaxTaskBodyBytes) + `"}}`, http.StatusBadRequest},
		{"the capability off", off, "127.0.0.1:5000", "Bearer " + token, `{"tool":"list_workspaces"}`, http.StatusForbidden},
		{"a server with sign-in", shared, "127.0.0.1:5000", "Bearer " + token, `{"tool":"list_workspaces"}`, http.StatusUnauthorized},
	} {
		request := httptest.NewRequest(http.MethodPost, "/api/chat/tools/call", strings.NewReader(test.body))
		request.RemoteAddr = test.remote
		request.Header.Set("X-Forwarded-For", "127.0.0.1")
		if test.header != "" {
			request.Header.Set("Authorization", test.header)
		}
		response := httptest.NewRecorder()
		test.handler.ServeHTTP(response, request)
		if response.Code != test.want || bytes.Contains(response.Body.Bytes(), []byte(token)) {
			t.Errorf("%s: status = %d %s, want %d", test.name, response.Code, response.Body, test.want)
		}
	}
	if _, err := service.Stop(context.Background(), "local", created.ID); err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/api/chat/tools/call", strings.NewReader(`{"tool":"list_workspaces"}`))
	request.RemoteAddr = "127.0.0.1:5000"
	request.Header.Set("Authorization", "Bearer "+token)
	response := httptest.NewRecorder()
	open.ServeHTTP(response, request)
	if response.Code != http.StatusUnauthorized {
		t.Errorf("a token after its turn: status = %d", response.Code)
	}
}
