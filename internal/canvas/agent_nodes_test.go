package canvas

import (
	"context"
	"testing"
	"time"

	"kode-stream/internal/ai"
	"kode-stream/internal/common/models"
	"kode-stream/internal/harness/domain"
)

type canvasAgentReader struct {
	canvasSessionReader
	transcripts []ai.ClaudeTranscript
}

func (reader canvasAgentReader) ClaudeTranscripts(string, string) ([]ai.ClaudeTranscript, error) {
	return reader.transcripts, nil
}

type canvasRunReader []domain.Run

func (runs canvasRunReader) Runs(_ context.Context, filter domain.RunFilter) ([]domain.Run, error) {
	result := []domain.Run{}
	for _, run := range runs {
		if run.WorkspaceID == filter.WorkspaceID {
			result = append(result, run)
		}
	}
	return result, nil
}

func TestConversationsAndHarnessRunsAreDrawnBelowTheCanvasAndJoinTheirPlans(t *testing.T) {
	repository, reg, items, git, workspaceConfig, initialItems, session := canvasServiceFixture(t)
	now := time.Now()
	reader := canvasAgentReader{
		canvasSessionReader: canvasSessionReader{records: []ai.SessionRecordView{session}},
		transcripts: []ai.ClaudeTranscript{
			{SessionID: "talk-old", LastActiveAt: now.Add(-time.Hour), ItemIDs: []string{"elsewhere", initialItems[1].ID}},
			{SessionID: "talk-new", LastActiveAt: now, ItemIDs: nil},
		},
	}
	runs := canvasRunReader{
		{ID: "run-1", WorkspaceID: workspaceConfig.ID, SourceKey: initialItems[0].Identifier, StartedAt: now},
		{ID: "run-other", WorkspaceID: "another-workspace", SourceKey: initialItems[0].Identifier, StartedAt: now},
	}
	service := NewService(repository, reg, items, git, reader, nil, models.RuntimeModeLocal, models.AppStateDatastoreDataDir, nil).ConfigureHarnessRuns(runs)

	projection, err := service.ResolveDefault("", workspaceConfig.ID, "main")
	if err != nil {
		t.Fatal(err)
	}
	run := findProjectedNode(t, projection, harnessRunNodeID("run-1"))
	older := findProjectedNode(t, projection, transcriptNodeID("talk-old"))
	newer := findProjectedNode(t, projection, transcriptNodeID("talk-new"))
	for _, node := range projection.Nodes {
		if node.ID == harnessRunNodeID("run-other") {
			t.Fatal("another workspace's harness run was drawn")
		}
		if node.Kind != EntityHarnessRun && node.Kind != EntityTranscript && node.Position.Y >= run.Position.Y {
			t.Fatalf("node %s at %v is not above the agent row at %v", node.ID, node.Position, run.Position)
		}
	}
	if !run.Ephemeral || !older.Ephemeral || run.Position.Y != newer.Position.Y || !(run.Position.X < newer.Position.X && newer.Position.X < older.Position.X) {
		t.Fatalf("agent row: run=%v newer=%v older=%v", run.Position, newer.Position, older.Position)
	}
	if older.Transcript.ItemID != initialItems[1].ID || newer.Transcript.ItemID != "" || run.HarnessRun.ItemID != initialItems[0].ID {
		t.Fatalf("plans: older=%q newer=%q run=%q", older.Transcript.ItemID, newer.Transcript.ItemID, run.HarnessRun.ItemID)
	}
	joined := map[string]string{}
	for _, connection := range projection.Connections {
		if connection.Kind == "agent_works_on" {
			joined[connection.Target] = connection.Source
		}
	}
	if joined[older.ID] != planNodeID(initialItems[1].ID) || joined[run.ID] != planNodeID(initialItems[0].ID) || joined[newer.ID] != "" {
		t.Fatalf("connections = %#v", joined)
	}
	for _, ref := range projection.Unplaced {
		if ref.Kind == EntityTranscript || ref.Kind == EntityHarnessRun {
			t.Fatalf("agent node offered for placement: %#v", ref)
		}
	}
}
