package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kode-stream/internal/ai"
	"kode-stream/internal/chat"
	"kode-stream/internal/common/models"
	appgit "kode-stream/internal/git"
	"kode-stream/internal/server/api"
	"kode-stream/internal/storage/storagetest"
	"kode-stream/internal/system"
)

func TestClaudeSessionsOverTheAPI(t *testing.T) {
	config := t.TempDir()
	t.Setenv("CLAUDE_CONFIG_DIR", config)
	state := storagetest.Open(t, appgit.New())
	declarer := state.Workspaces.(interface {
		Declare(models.WorkspaceConfig) (models.WorkspaceConfig, error)
	})
	shop, hosted, other := t.TempDir(), t.TempDir(), t.TempDir()
	created := time.Now().UTC()
	for _, workspace := range []models.WorkspaceConfig{
		{ID: "shop", Name: "Shop", Path: shop, BaselineBranch: "main", CreatedAt: created},
		{ID: "server", Name: "Server", Path: hosted, BaselineBranch: "main", AccessMode: models.WorkspaceAccessModeHosted, CreatedAt: created},
	} {
		if _, err := declarer.Declare(workspace); err != nil {
			t.Fatal(err)
		}
	}
	// Claude Code records the real path, and a workspace may be registered by a link.
	real := func(path string) string {
		resolved, err := filepath.EvalSymlinks(path)
		if err != nil {
			t.Fatal(err)
		}
		return resolved
	}
	const inShop, inSubfolder, inHosted, inOther = "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"
	now := time.Now().UTC().Truncate(time.Second)
	for number, session := range []struct{ id, directory, entrypoint string }{
		{inShop, real(shop), "claude-desktop"}, {inSubfolder, filepath.Join(real(shop), "web"), "cli"}, {inHosted, real(hosted), "cli"}, {inOther, real(other), ""},
	} {
		folder := filepath.Join(config, "projects", fmt.Sprint(number))
		if err := os.MkdirAll(folder, 0o755); err != nil {
			t.Fatal(err)
		}
		lines := fmt.Sprintf(`{"type":"user","cwd":%q,"entrypoint":%q,"timestamp":%q,"message":{"role":"user","content":"Question"}}
{"type":"assistant","timestamp":%[3]q,"message":{"role":"assistant","content":[{"type":"tool_use","name":"Read","input":{"file_path":"a.go"}},{"type":"text","text":"Answer"}]}}
{"type":"user","timestamp":%[3]q,"message":{"role":"user","content":[{"type":"tool_result","content":"secret"}]}}
`, session.directory, session.entrypoint, now.Add(-time.Duration(number)*time.Minute).Format(time.RFC3339))
		if err := os.WriteFile(filepath.Join(folder, session.id+".jsonl"), []byte(lines), 0o600); err != nil {
			t.Fatal(err)
		}
	}

	service := chat.New(chat.Dependencies{Repository: state.Chats, Workspaces: chatWorkspaces{state.Workspaces}, ClaudeSessions: chatClaudeSessions{ai.NewClaudeSessions(state.SessionRecords, t.TempDir())}})
	routes := api.New(api.Dependencies{Chats: service, RuntimeConfig: system.RuntimeConfig{AuthMode: system.AuthModeNone}}).Routes()
	get := func(path string, want int, into any) string {
		t.Helper()
		response := httptest.NewRecorder()
		routes.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/chat/claude-sessions"+path, nil))
		if response.Code != want {
			t.Fatalf("%s = %d %s, want %d", path, response.Code, response.Body, want)
		}
		if err := json.Unmarshal(response.Body.Bytes(), into); err != nil {
			t.Fatal(err)
		}
		return response.Body.String()
	}

	var sessions []chat.ClaudeSession
	get("", http.StatusOK, &sessions)
	if len(sessions) != 4 {
		t.Fatalf("sessions = %+v", sessions)
	}
	first := sessions[0]
	if first.ID != inShop || first.Title != "Question" || first.Source != chat.SourceDesktop || first.Directory != real(shop) || first.Messages != 2 || first.State != "" || !first.UpdatedAt.Equal(now) || first.Workspace == nil || *first.Workspace != (chat.SessionWorkspace{ID: "shop", Name: "Shop"}) {
		t.Fatalf("first = %+v", first)
	}
	for _, session := range sessions[1:] {
		if session.Workspace != nil || session.Source != chat.SourceCLI {
			t.Errorf("%s: workspace %+v source %q, want no workspace and cli", session.ID, session.Workspace, session.Source)
		}
	}

	var page chat.Page
	body := get("/"+inShop+"/turns?limit=2", http.StatusOK, &page)
	if len(page.Turns) != 2 || page.Turns[0].Role != "tool" || page.Turns[1].Text != "Answer" || page.Before != 1 || strings.Contains(body, "secret") {
		t.Fatalf("page = %s", body)
	}
	get(fmt.Sprintf("/%s/turns?before=%d", inShop, page.Before), http.StatusOK, &page)
	if len(page.Turns) != 1 || page.Turns[0].Text != "Question" || page.Before != 0 {
		t.Fatalf("older = %+v", page)
	}
	var refused map[string]string
	if get("/55555555-5555-4555-8555-555555555555/turns", http.StatusNotFound, &refused); refused["code"] != "not_found" {
		t.Fatalf("refused = %v", refused)
	}
	get("/not-an-id/turns", http.StatusNotFound, &refused)
	get("/"+inShop+"/turns?before=x", http.StatusBadRequest, &refused)
}

func TestClaudeSessionsOfAClonedWorkspaceAreListed(t *testing.T) {
	config := t.TempDir()
	t.Setenv("CLAUDE_CONFIG_DIR", config)
	data := t.TempDir()
	paths := system.Paths{Dir: data, CloneRootDir: filepath.Join(data, "clone-root")}
	worktrees := filepath.Join(data, "worktrees")
	const inClone, inChat, inWorktree, onCheckout = "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"
	for id, directory := range map[string]string{
		inClone:    filepath.Join(paths.CloneRootDir, "shop"),
		inChat:     filepath.Join(chatsDir(paths), "one"),
		inWorktree: filepath.Join(worktrees, "run"),
		onCheckout: filepath.Join(paths.CloneRootDir, "shop"),
	} {
		folder := filepath.Join(config, "projects", id)
		if err := os.MkdirAll(folder, 0o755); err != nil {
			t.Fatal(err)
		}
		line := fmt.Sprintf(`{"type":"user","cwd":%q,"entrypoint":"cli","message":{"role":"user","content":"Question"}}`+"\n", directory)
		if err := os.WriteFile(filepath.Join(folder, id+".jsonl"), []byte(line), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	chats := func(context.Context) ([]string, error) {
		return []string{filepath.Join(config, "projects", onCheckout, onCheckout+".jsonl")}, nil
	}
	found, err := newChatClaudeSessions(nil, chats, paths, worktrees).List(t.Context())
	if err != nil || len(found) != 1 || found[0].ID != inClone {
		t.Fatalf("sessions = %+v err=%v, want the one in the clone", found, err)
	}
}
