package server

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"kode-stream/internal/ai"
	"kode-stream/internal/chat"
	"kode-stream/internal/common/models"
	gitadapter "kode-stream/internal/git"
	"kode-stream/internal/storage/storagetest"
)

// Every state of a chat needs a state of its record, and the store takes no other.
func TestEveryStateOfAChatHasASessionRecordInTheStore(t *testing.T) {
	state, checkout := storagetest.Open(t, gitadapter.New()), t.TempDir()
	if err := os.MkdirAll(filepath.Join(checkout, "plans"), 0o755); err != nil {
		t.Fatal(err)
	}
	for _, args := range [][]string{{"init", "-q", "-b", "main"}, {"-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "start"}} {
		if output, err := exec.Command("git", append([]string{"-C", checkout}, args...)...).CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v: %s", args, err, output)
		}
	}
	workspace, err := state.Workspaces.Create(models.WorkspaceInput{Name: "Docs", Path: checkout, BaselineBranch: "main", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}
	if err := state.Items.ReplaceWorkspace(workspace.ID, []models.ItemDetail{{ItemSummary: models.ItemSummary{ID: "p1", WorkspaceID: workspace.ID, Branch: "main", Identifier: "KS-1", Title: "One", ItemPath: "plans/KS-1"}}}, nil, time.Now()); err != nil {
		t.Fatal(err)
	}
	service := ai.New(state.AISettings).ConfigureLaunch(state.Workspaces, state.Items, state.Audit, t.TempDir()).ConfigureSessionRecords(state.SessionRecords, gitadapter.New())
	sessions := chatSessions{service}
	for _, step := range []struct {
		state chat.State
		want  string
		live  bool
	}{{chat.StateAnswering, ai.StateRunning, true}, {chat.StateAsking, ai.StateRunning, true}, {chat.StateIdle, ai.StateExited, false}, {chat.StateFailed, ai.StateFailed, false}, {chat.StateInterrupted, ai.StateInterrupted, false}} {
		if err := sessions.Keep(chat.CardSession{ChatID: "c1", WorkspaceID: workspace.ID, ItemKey: "KS-1", State: step.state}); err != nil {
			t.Fatalf("%s: %v", step.state, err)
		}
		records, err := service.SessionRecords(workspace.ID, "main")
		if err != nil || len(records) != 1 || records[0].ID != "chat-c1" || records[0].State != step.want || records[0].Live != step.live || records[0].PlanRef == nil || records[0].PlanRef.ItemID != "p1" {
			t.Fatalf("%s: records = %+v, err = %v", step.state, records, err)
		}
	}
	if err := sessions.Drop("c1"); err != nil {
		t.Fatal(err)
	}
	if records, _ := service.SessionRecords(workspace.ID, "main"); len(records) != 0 || sessions.Terminal("c1") != "" {
		t.Fatalf("records = %+v", records)
	}
}
