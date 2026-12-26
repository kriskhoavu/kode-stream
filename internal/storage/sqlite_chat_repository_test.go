package storage

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"kode-stream/internal/chat"
	"kode-stream/internal/common/models"
	"kode-stream/internal/harness/domain"
)

func TestAChatBelongsToItsOwner(t *testing.T) {
	state, err := OpenAppOwnedState(testPaths(t.TempDir()), nil, emptyEnv)
	if err != nil {
		t.Fatal(err)
	}
	defer state.SQLStore.Close()
	ctx, now := context.Background(), time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	for id, owner := range map[string]string{"a": "ann", "b": "ben"} {
		if err := state.Chats.Create(ctx, chat.Chat{ID: id, Owner: owner, Engine: "claudecode", State: chat.StateIdle, CreatedAt: now, UpdatedAt: now}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := state.SQLStore.db.Exec(`INSERT INTO chat_events (chat_id, kind, at) VALUES ('a', 'linked', ''), ('b', 'linked', '')`); err != nil {
		t.Fatal(err)
	}
	for name, call := range map[string]func() error{
		"get":    func() error { _, err := state.Chats.Get(ctx, "ben", "a"); return err },
		"rename": func() error { return state.Chats.Rename(ctx, "ben", "a", "Mine") },
		"start":  func() error { return state.Chats.StartTurn(ctx, "ben", "a", chat.TurnStart{At: now}) },
		"end": func() error {
			return state.Chats.EndTurn(ctx, "ben", "a", chat.TurnEnd{State: chat.StateIdle, At: now})
		},
		"delete": func() error { return state.Chats.Delete(ctx, "ben", "a") },
	} {
		if err := call(); !errors.Is(err, chat.ErrNotFound) {
			t.Errorf("%s: err = %v", name, err)
		}
	}
	if err := state.Chats.StartTurn(ctx, "ann", "a", chat.TurnStart{Title: "Hello", Conversation: "c", TranscriptPath: "/t", At: now.Add(time.Second)}); err != nil {
		t.Fatal(err)
	}
	if err := state.Chats.EndTurn(ctx, "ann", "a", chat.TurnEnd{State: chat.StateIdle, Recorded: true, Usage: domain.Usage{OutputTokens: 4, CostUSD: 0.5}, ConversationCostUSD: 0.5, At: now.Add(2 * time.Second)}); err != nil {
		t.Fatal(err)
	}
	chats, err := state.Chats.List(ctx, "ann")
	if err != nil || len(chats) != 1 || chats[0].Title != "Hello" || chats[0].Turns != 1 || chats[0].Usage.CostUSD != 0.5 || chats[0].Usage.OutputTokens != 4 || !chats[0].UpdatedAt.Equal(now.Add(2*time.Second)) {
		t.Fatalf("chats = %+v, err = %v", chats, err)
	}
	if err := state.Chats.Delete(ctx, "ann", "a"); err != nil {
		t.Fatal(err)
	}
	var events int
	if err := state.SQLStore.db.QueryRow(`SELECT COUNT(*) FROM chat_events`).Scan(&events); err != nil || events != 1 {
		t.Fatalf("%d events stay, err = %v", events, err)
	}
	if _, err := state.Chats.Get(ctx, "ben", "b"); err != nil {
		t.Fatal(err)
	}
}

func TestAChatKeepsWhereItWasContinuedFrom(t *testing.T) {
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "existing.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx, now := context.Background(), time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	migrations := sqliteMigrations()
	if _, err := ensureMigrations(ctx, db, migrations[:19]); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO chats (id, owner_id, title, engine, state, created_at, updated_at) VALUES ('before', 'ann', 'Older', 'claudecode', 'idle', '', '')`); err != nil {
		t.Fatal(err)
	}
	if _, err := ensureMigrations(ctx, db, migrations); err != nil {
		t.Fatal(err)
	}
	chats, origin := &SQLiteChatRepository{db: db}, chat.Origin{Conversation: "the-session", Source: chat.SourceDesktop}
	if err := chats.Create(ctx, chat.Chat{ID: "fork", Owner: "ann", Origin: &origin, State: chat.StateIdle, CreatedAt: now, UpdatedAt: now}); err != nil {
		t.Fatal(err)
	}
	if older, err := chats.Get(ctx, "ann", "before"); err != nil || older.Title != "Older" || older.Origin != nil {
		t.Fatalf("a chat from before the migration = %+v, err = %v", older, err)
	}
	if fork, err := chats.Get(ctx, "ann", "fork"); err != nil || fork.Origin == nil || *fork.Origin != origin || fork.Conversation != "" {
		t.Fatalf("fork = %+v, err = %v", fork, err)
	}
}

func TestARemovedWorkspaceLeavesItsChatsInNoWorkspace(t *testing.T) {
	state, err := OpenAppOwnedState(testPaths(t.TempDir()), nil, emptyEnv)
	if err != nil {
		t.Fatal(err)
	}
	defer state.SQLStore.Close()
	workspaces := state.Workspaces.(*SQLiteWorkspaceRepository)
	ctx, now := context.Background(), time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	for _, id := range []string{"one", "two", "keep"} {
		if err := workspaces.upsert(models.WorkspaceConfig{ID: id, Name: id, Path: "/" + id, CreatedAt: now}); err != nil {
			t.Fatal(err)
		}
		if err := state.Chats.Create(ctx, chat.Chat{ID: id, Owner: "ann", Engine: "claudecode", State: chat.StateIdle, CreatedAt: now, UpdatedAt: now}); err != nil {
			t.Fatal(err)
		}
		event, before, err := state.Chats.Link(ctx, "ann", id, chat.LinkChange{WorkspaceID: id, Actor: chat.ActorAgent, At: now})
		if err != nil || before != "" || event.ID == 0 || event.Kind != chat.TimelineLinked {
			t.Fatalf("event = %+v, before = %q, err = %v", event, before, err)
		}
	}
	if err := workspaces.Delete("one"); err != nil {
		t.Fatal(err)
	}
	if err := workspaces.DeleteWorkspaceState("two"); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"one", "two"} {
		found, err := state.Chats.Get(ctx, "ann", id)
		if err != nil || found.Workspace != nil || !found.UpdatedAt.Equal(now) {
			t.Fatalf("chat = %+v, err = %v", found, err)
		}
		events, err := state.Chats.Timeline(ctx, "ann", id)
		if err != nil || len(events) != 2 || events[1].Kind != chat.TimelineUnlinked || events[1].Actor != "" || events[1].WorkspaceID != id || events[1].At.IsZero() {
			t.Fatalf("events = %+v, err = %v", events, err)
		}
	}
	if kept, err := state.Chats.Get(ctx, "ann", "keep"); err != nil || kept.Workspace == nil || kept.Workspace.By != chat.ActorAgent {
		t.Fatalf("chat = %+v, err = %v", kept, err)
	}
	if err := workspaces.Delete("one"); err == nil {
		t.Fatal("a workspace that is gone was removed again")
	}
}

func TestAChatKeepsItsLevelAndWhatThePersonAllowed(t *testing.T) {
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "existing.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx, now := context.Background(), time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	migrations := sqliteMigrations()
	if _, err := ensureMigrations(ctx, db, migrations[:22]); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO chats (id, owner_id, title, engine, state, created_at, updated_at) VALUES ('before', 'ann', 'Older', 'claudecode', 'idle', '', '')`); err != nil {
		t.Fatal(err)
	}
	if _, err := ensureMigrations(ctx, db, migrations); err != nil {
		t.Fatal(err)
	}
	chats := &SQLiteChatRepository{db: db}
	get := func(id string) chat.Chat {
		t.Helper()
		found, err := chats.Get(ctx, "ann", id)
		if err != nil {
			t.Fatal(err)
		}
		return found
	}
	if older := get("before"); older.Level != chat.LevelRead || older.ItemKey != "" || older.WorkDir != "" || older.AllowedTools != nil {
		t.Fatalf("a chat from before the migration = %+v", older)
	}
	if err := chats.Create(ctx, chat.Chat{ID: "a", Owner: "ann", Level: chat.LevelAsk, ItemKey: "KS-1", State: chat.StateIdle, CreatedAt: now, UpdatedAt: now}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := chats.Link(ctx, "ann", "a", chat.LinkChange{WorkspaceID: "docs", Actor: chat.ActorPerson, At: now}); err != nil {
		t.Fatal(err)
	}
	for _, tool := range []string{"Edit", "NotebookEdit", "Edit"} {
		if err := chats.AllowTool(ctx, "ann", "a", tool); err != nil {
			t.Fatal(err)
		}
	}
	if err := chats.StartTurn(ctx, "ann", "a", chat.TurnStart{Conversation: "c", TranscriptPath: "/t", WorkDir: "/work/docs", At: now}); err != nil {
		t.Fatal(err)
	}
	if kept := get("a"); kept.Level != chat.LevelAsk || kept.ItemKey != "KS-1" || kept.WorkDir != "/work/docs" || !slices.Equal(kept.AllowedTools, []string{"Edit", "NotebookEdit"}) {
		t.Fatalf("chat = %+v", kept)
	}
	if err := chats.SetLevel(ctx, "ann", "a", chat.LevelEdit); err != nil {
		t.Fatal(err)
	}
	if set := get("a"); set.Level != chat.LevelEdit || set.AllowedTools != nil || set.ItemKey != "KS-1" {
		t.Fatalf("chat = %+v", set)
	}
	for name, err := range map[string]error{"level": chats.SetLevel(ctx, "ben", "a", chat.LevelRead), "allow": chats.AllowTool(ctx, "ben", "a", "Edit")} {
		if !errors.Is(err, chat.ErrNotFound) {
			t.Errorf("%s by another person: %v", name, err)
		}
	}

	// What was given for a workspace goes with it, also when the workspace itself goes.
	if err := chats.AllowTool(ctx, "ann", "a", "Edit"); err != nil {
		t.Fatal(err)
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	if err := errors.Join(unlinkChats(tx, "docs", now), tx.Commit()); err != nil {
		t.Fatal(err)
	}
	if left := get("a"); left.Workspace != nil || left.Level != chat.LevelRead || left.AllowedTools != nil || left.ItemKey != "" || left.WorkDir != "/work/docs" {
		t.Fatalf("chat = %+v", left)
	}
}
