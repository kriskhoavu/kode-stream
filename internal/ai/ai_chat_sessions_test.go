package ai

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	gitadapter "kode-stream/internal/git"
)

func TestAChatOfACardHasOneRecordForAllItsTurns(t *testing.T) {
	service, item, workspace, _, _, _ := launchTestService(t, true)
	records := newMemorySessionRecords()
	service.ConfigureEmbedded(NewTerminalManager(Config{})).ConfigureSessionRecords(records, gitadapter.New())
	t.Cleanup(func() { _ = service.EmbeddedManager().Close() })
	keep := func(state string) SessionRecord {
		t.Helper()
		if err := service.KeepChatSession(ChatSession{ChatID: "c1", WorkspaceID: workspace.ID, ItemKey: item.Identifier, State: state}); err != nil {
			t.Fatal(err)
		}
		record, _, err := records.Get("chat-c1")
		if err != nil {
			t.Fatal(err)
		}
		return record
	}
	if early := keep(StateExited); early.ID != "" {
		t.Fatalf("the end of an unknown turn wrote %#v", early)
	}
	first := keep(StateRunning)
	if first.PlanRef == nil || first.PlanRef.ItemID != item.ID || first.PlanRef.ItemPath != item.ItemPath || first.Provider != "claude" || first.Intent != ChatIntent || first.RequestedBranch != "main" || first.ObservedCommit == "" {
		t.Fatalf("record = %#v", first)
	}
	views, err := service.SessionRecords(workspace.ID, "main")
	if err != nil || len(views) != 1 || !views[0].Live {
		t.Fatalf("views = %#v, err = %v", views, err)
	}
	ended := keep(StateExited)
	if ended.State != StateExited || ended.EndedAt.IsZero() || ended.PlanRef == nil {
		t.Fatalf("record = %#v", ended)
	}
	if views, _ = service.SessionRecords(workspace.ID, "main"); views[0].Live {
		t.Fatal("an ended chat is live")
	}
	if again := keep(StateRunning); !again.EndedAt.IsZero() || !again.StartedAt.Equal(first.StartedAt) {
		t.Fatalf("record = %#v", again)
	}

	// A server that stops in a turn leaves a running record, and the next server closes it.
	if err := service.ReconcileSessionRecords(); err != nil {
		t.Fatal(err)
	}
	if record, _, _ := records.Get("chat-c1"); record.State != StateInterrupted {
		t.Fatalf("record = %#v", record)
	}

	// The checkout moved to a branch without this card.
	gitCommand(t, workspace.Path, "checkout", "-b", "other")
	if moved := keep(StateRunning); moved.RequestedBranch != "other" || moved.PlanRef != nil {
		t.Fatalf("record = %#v", moved)
	}
	if err := service.DropChatSession("c1"); err != nil {
		t.Fatal(err)
	}
	if stored, _ := records.Snapshot(); len(stored) != 0 {
		t.Fatalf("records = %#v", stored)
	}
}

func TestAChatOpensInATerminalThatResumesItsConversation(t *testing.T) {
	service, item, workspace, _ := transcriptTestService(t)
	argsPath := filepath.Join(t.TempDir(), "args")
	executable := filepath.Join(t.TempDir(), "claude")
	// It stays until the test closes it, so it is a live session.
	if err := os.WriteFile(executable, []byte("#!/bin/sh\nprintf '%s\\n' \"$PWD\" \"$@\" > "+argsPath+"\nexec sleep 60\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	if _, err := service.Save(Settings{DefaultProvider: "claude", DefaultTerminal: "wezterm", Providers: map[string]LaunchTemplate{"claude": {Enabled: true, Executable: executable, Args: []string{"{prompt}"}}}}); err != nil {
		t.Fatal(err)
	}
	manager := NewTerminalManager(Config{})
	t.Cleanup(func() { _ = manager.Close() })
	records := newMemorySessionRecords()
	service.ConfigureEmbedded(manager).ConfigureSessionRecords(records, gitadapter.New())
	if live := service.LiveTerminalOf(conversationA); live != "" {
		t.Fatalf("live = %q", live)
	}

	id, err := service.OpenChatTerminal(ChatTerminal{Conversation: conversationA, WorkspaceID: workspace.ID, ItemKey: item.Identifier, Dir: workspace.Path})
	if err != nil {
		t.Fatal(err)
	}
	if service.LiveTerminalOf(conversationA) != id || service.LiveTerminalOf(conversationB) != "" {
		t.Fatalf("live = %q, want %q", service.LiveTerminalOf(conversationA), id)
	}
	record, found, _ := records.Get(id)
	if !found || record.Intent != "resume" || record.PlanRef == nil || record.PlanRef.ItemID != item.ID {
		t.Fatalf("record = %#v", record)
	}
	var args []byte
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline) && len(args) == 0; time.Sleep(20 * time.Millisecond) {
		args, _ = os.ReadFile(argsPath)
	}
	if lines := strings.Split(string(args), "\n"); len(lines) != 4 || filepath.Base(lines[0]) != filepath.Base(workspace.Path) || lines[1] != "--resume" || lines[2] != conversationA {
		t.Fatalf("claude ran with %q", args)
	}
	if _, err := manager.Cancel(id); err != nil {
		t.Fatal(err)
	}
	if live := service.LiveTerminalOf(conversationA); live != "" {
		t.Fatalf("a closed terminal is live: %q", live)
	}

	// A chat without a card opens too, and a workspace that is gone is refused.
	free, err := service.OpenChatTerminal(ChatTerminal{Conversation: conversationB, WorkspaceID: workspace.ID, Dir: workspace.Path})
	if err != nil {
		t.Fatal(err)
	}
	if record, _, _ := records.Get(free); record.PlanRef != nil {
		t.Fatalf("record = %#v", record)
	}
	var refused *LaunchError
	if _, err := service.OpenChatTerminal(ChatTerminal{Conversation: conversationB, WorkspaceID: "gone"}); !errors.As(err, &refused) || refused.Code != "workspace_not_found" {
		t.Fatalf("err = %v", err)
	}
}

func TestAChatStartsWithTheTextOfATerminal(t *testing.T) {
	service, item, workspace, _, _, _ := launchTestService(t, true)
	manager := NewTerminalManager(Config{})
	t.Cleanup(func() { _ = manager.Close() })
	service.ConfigureEmbedded(manager).ConfigureSessionRecords(newMemorySessionRecords(), gitadapter.New())
	settings, err := service.Settings()
	if err != nil {
		t.Fatal(err)
	}
	provider := settings.Providers["test-ai"]
	provider.Args = []string{"--verbose", "The card is at {itemPath}. Then: {prompt}"}
	settings.Providers["test-ai"] = provider
	if _, err := service.Save(settings); err != nil {
		t.Fatal(err)
	}
	for mode, want := range map[string]string{"card_context": "The card is at " + item.ItemPath + ". Then: Check the plan", "workspace_only": "Check the plan"} {
		got, err := service.CardPrompt(item.ID, EmbeddedInput{Provider: "test-ai", ContextMode: mode, PromptDraft: "Check the plan", ExpectedBranch: "main"})
		if err != nil || got.Prompt != want || got.ItemKey != item.Identifier || got.WorkspaceID != workspace.ID || got.Title != item.Identifier+" · "+item.Title {
			t.Errorf("%s: %#v, err = %v, want %q", mode, got, err, want)
		}
	}
	gitCommand(t, workspace.Path, "checkout", "-b", "other")
	var refused *LaunchError
	if _, err := service.CardPrompt(item.ID, EmbeddedInput{Provider: "test-ai", ContextMode: "card_context", PromptDraft: "Check the plan"}); !errors.As(err, &refused) || refused.Code != "terminal_branch_mismatch" {
		t.Errorf("another branch: %v", err)
	}
	if len(manager.List()) != 0 {
		t.Error("the text of a chat started a terminal")
	}
}
