package canvas

import (
	"context"
	"fmt"
	"sort"

	"kode-stream/internal/ai"
	"kode-stream/internal/harness/domain"
)

// The Canvas draws the latest few of each kind, so a busy workspace stays readable.
const maxAgentNodesPerKind = 12

const (
	agentNodeWidth  = 245
	agentNodeHeight = 116
	agentNodeGutter = 28
	agentRowGap     = 92
)

// A conversation a person runs with Claude Code in their own terminal.
type TranscriptNode struct {
	Transcript ai.ClaudeTranscript `json:"transcript"`
	// ItemID is the plan on this Canvas the conversation names most.
	ItemID string `json:"itemId,omitempty"`
}

type HarnessRunNode struct {
	Run domain.Run `json:"run"`
	// ItemID is the plan on this Canvas with the run's ticket key.
	ItemID string `json:"itemId,omitempty"`
}

type transcriptReader interface {
	ClaudeTranscripts(workspaceID, branch string) ([]ai.ClaudeTranscript, error)
}

type HarnessRunReader interface {
	Runs(ctx context.Context, filter domain.RunFilter) ([]domain.Run, error)
}

// ConfigureHarnessRuns lets the Canvas draw the workspace's harness runs.
func (s *Service) ConfigureHarnessRuns(runs HarnessRunReader) *Service {
	s.harnessRuns = runs
	return s
}

// Both sources are optional: a workspace without them draws plans and sessions only.
func (p *projector) agentSources() ([]ai.ClaudeTranscript, []domain.Run) {
	var transcripts []ai.ClaudeTranscript
	if reader, ok := p.s.sessions.(transcriptReader); ok {
		if found, err := reader.ClaudeTranscripts(p.layout.WorkspaceID, p.layout.BranchKey); err == nil {
			transcripts = found
		}
	}
	sort.SliceStable(transcripts, func(i, j int) bool { return transcripts[i].LastActiveAt.After(transcripts[j].LastActiveAt) })
	transcripts = transcripts[:min(len(transcripts), maxAgentNodesPerKind)]
	var runs []domain.Run
	if p.s.harnessRuns != nil {
		if found, err := p.s.harnessRuns.Runs(p.ctx, domain.RunFilter{WorkspaceID: p.layout.WorkspaceID, Limit: 1000}); err == nil {
			runs = found
		}
	}
	sort.SliceStable(runs, func(i, j int) bool { return runs[i].StartedAt.After(runs[j].StartedAt) })
	runs = runs[:min(len(runs), maxAgentNodesPerKind)]
	return transcripts, runs
}

// agentNodes draws conversations and harness runs in one row below every other node. They are not
// placements: their sources keep them, so they come and go with those sources and are never saved.
func agentNodes(workspaceID string, nodes []ProjectedNode, transcripts []ai.ClaudeTranscript, runs []domain.Run) []ProjectedNode {
	plansByItem, plansByKey := map[string]bool{}, map[string]string{}
	left, bottom, seen := 0.0, 0.0, false
	for _, node := range nodes {
		if node.Kind == EntityWorkspace {
			continue
		}
		if node.Kind == EntityPlan && node.State == NodeResolved && node.Plan != nil {
			plansByItem[node.Plan.ItemID] = true
			if node.Plan.Identifier != "" {
				plansByKey[node.Plan.Identifier] = node.Plan.ItemID
			}
		}
		height := float64(agentNodeHeight)
		if node.Kind == EntitySession && !node.Collapsed && node.Size != nil {
			height = node.Size.Height
		}
		if !seen || node.Position.X < left {
			left = node.Position.X
		}
		bottom = max(bottom, node.Position.Y+height)
		seen = true
	}
	y := bottom + agentRowGap
	if !seen {
		y = 0
	}
	result := make([]ProjectedNode, 0, len(transcripts)+len(runs))
	place := func(node ProjectedNode) {
		node.Position = Position{X: left + float64(len(result))*(agentNodeWidth+agentNodeGutter), Y: y}
		node.State, node.Collapsed, node.Ephemeral = NodeResolved, true, true
		result = append(result, node)
	}
	for _, run := range runs {
		place(ProjectedNode{ID: harnessRunNodeID(run.ID), Kind: EntityHarnessRun, EntityRef: EntityRef{Kind: EntityHarnessRun, WorkspaceID: run.WorkspaceID, BranchKey: run.Branch, RunID: run.ID}, HarnessRun: &HarnessRunNode{Run: run, ItemID: plansByKey[run.SourceKey]}})
	}
	for _, transcript := range transcripts {
		itemID := ""
		for _, candidate := range transcript.ItemIDs {
			if plansByItem[candidate] {
				itemID = candidate
				break
			}
		}
		place(ProjectedNode{ID: transcriptNodeID(transcript.SessionID), Kind: EntityTranscript, EntityRef: EntityRef{Kind: EntityTranscript, WorkspaceID: workspaceID, BranchKey: transcript.Branch, SessionID: transcript.SessionID}, Transcript: &TranscriptNode{Transcript: transcript, ItemID: itemID}})
	}
	return result
}

// agentConnections joins each conversation and harness run to the plan it works on.
func agentConnections(nodes []ProjectedNode) []Connection {
	connections := []Connection{}
	for _, node := range nodes {
		itemID := ""
		switch {
		case node.Transcript != nil:
			itemID = node.Transcript.ItemID
		case node.HarnessRun != nil:
			itemID = node.HarnessRun.ItemID
		}
		if itemID == "" {
			continue
		}
		source := planNodeID(itemID)
		connections = append(connections, Connection{ID: fmt.Sprintf("agent_works_on:%s:%s", source, node.ID), Source: source, Target: node.ID, Kind: "agent_works_on", SourceOfTruth: "derived"})
	}
	return connections
}

func transcriptNodeID(id string) string { return "transcript:" + id }

func harnessRunNodeID(id string) string { return "harness:" + id }
