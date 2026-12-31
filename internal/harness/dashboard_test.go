package harness

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"kode-stream/internal/harness/domain"
)

func TestDashboardViewsCarryWhatTheScreensRead(t *testing.T) {
	ctx := context.Background()
	fixture := newPipeline(t, happyScript)
	fixture.settle(t)
	view := fixture.run(t)

	detail, err := fixture.service.DashboardRunDetail(ctx, view.ID)
	if err != nil || detail.Task.ID != fixture.task.ID || detail.Task.Body != "" || len(detail.Stages) != 2 || len(detail.AgentRuns) != 2 || len(detail.Approvals) != 1 || detail.Run.CurrentStage == nil || detail.Run.CurrentStage.Kind != domain.StagePlanApproval {
		t.Fatalf("detail = %#v err=%v", detail, err)
	}
	var reviewer DashboardAgentRun
	for _, agentRun := range detail.AgentRuns {
		if agentRun.Role == domain.RolePlanReviewer {
			reviewer = agentRun
		}
	}
	if reviewer.Verdict != domain.VerdictApprove || reviewer.Summary != "Fine." {
		t.Fatalf("reviewer = %#v", reviewer)
	}
	approval := detail.Approvals[0]
	if approval.Context.Difficulty != "hard" || approval.Context.Subtasks != 2 || approval.Context.CostUSD != 0.5 || approval.Context.Verdict != domain.VerdictApprove {
		t.Fatalf("approval context = %#v", approval.Context)
	}
	runs, err := fixture.service.DashboardRuns(ctx, domain.RunFilter{})
	if err != nil || len(runs) != 1 || runs[0].CurrentStage == nil {
		t.Fatalf("runs = %#v err=%v", runs, err)
	}
	wrapped, err := fixture.service.DashboardAgentRun(ctx, reviewer.ID)
	if err != nil || wrapped.AgentRun.ID != reviewer.ID {
		t.Fatalf("agent run = %#v err=%v", wrapped, err)
	}

	events, _ := fixture.repository.EventsAfter(ctx, 0, 500)
	shown := map[string]bool{}
	for _, event := range events {
		mapped, ok := fixture.service.DashboardEvent(ctx, event)
		if !ok {
			continue
		}
		data, _ := json.Marshal(mapped)
		for _, key := range []string{"task", "run", "stage", "agentRun", "approval"} {
			if strings.Contains(string(data), `"`+key+`":{`) {
				shown[key] = true
			}
		}
	}
	for _, key := range []string{"run", "stage", "agentRun", "approval"} {
		if !shown[key] {
			t.Fatalf("no event carried a %s; saw %v", key, shown)
		}
	}
	started, ok := fixture.service.DashboardEvent(ctx, domain.Event{Kind: domain.EventRunStarted, TaskID: runs[0].TaskID, RunID: runs[0].ID})
	if carried, _ := started["task"].(DashboardTask); !ok || carried.ID != runs[0].TaskID {
		t.Fatalf("run.started = %#v", started)
	}
	progress, ok := fixture.service.DashboardEvent(ctx, domain.Event{Kind: domain.EventAgentProgress, AgentRunID: reviewer.ID, Payload: []byte(`{"progress":"reading","turns":99}`)})
	if agentRun, _ := progress["agentRun"].(DashboardAgentRun); !ok || agentRun.Progress != "reading" || agentRun.Turns != 99 {
		t.Fatalf("progress = %#v", progress)
	}
	if _, ok := fixture.service.DashboardEvent(ctx, domain.Event{Kind: domain.EventSettingsUpdated}); ok {
		t.Fatal("settings.updated reached the dashboard feed")
	}

	status, err := fixture.service.DashboardStatus(ctx)
	roles := map[string]DashboardRole{}
	for _, role := range status.Roles {
		roles[role.Role] = role
	}
	if err != nil || status.WaitingCount != 1 || roles["qa"].Engine != "claudecode" || roles["reviewer"].Model != "opus" || len(status.Engines) != 1 || status.Engines[0].Limits == nil {
		t.Fatalf("status = %#v err=%v", status, err)
	}
	// The board names the run a started task waits behind, so it needs each workspace's limit.
	if limit := status.RunLimits[runs[0].WorkspaceID]; limit != domain.DefaultConcurrentRuns {
		t.Fatalf("run limits = %#v", status.RunLimits)
	}
}

func TestDashboardSettingsRoundTripKeepsWhatTheScreenDoesNotShow(t *testing.T) {
	ctx := context.Background()
	service, _ := newQueueService(t)
	stored, _ := service.Settings(ctx)
	stored.Workspaces[0].Scope = []string{"internal/"}
	stored.Workspaces[0].VerificationCommands = []string{"go test ./..."}
	stored.Workspaces[0].Bitbucket = &domain.BitbucketSourceSettings{Enabled: false, Workspace: "PROJ", Repo: "app", BaseURL: "https://bb.example", TokenEnvVar: "BB"}
	stored, err := service.SaveSettings(ctx, stored, stored.Revision, domain.Actor{})
	if err != nil {
		t.Fatal(err)
	}
	view, err := service.DashboardSettings(ctx)
	if err != nil || len(view.Sources) != 2 || view.Sources[1].Query != "PROJ/app" {
		t.Fatalf("view = %#v err=%v", view, err)
	}
	view.Sources[0].Query = "project = NEW"
	view.Sources = append(view.Sources, DashboardSource{WorkspaceID: "ws", Kind: "github", Enabled: true, Query: "acme/app", Labels: []string{"harness"}})
	view.Slots["qa"] = 2
	saved, err := service.SaveDashboardSettings(ctx, view, domain.Actor{})
	if err != nil || saved.Slots["qa"] != 2 || len(saved.Sources) != 3 {
		t.Fatalf("saved = %#v err=%v", saved, err)
	}
	after, _ := service.Settings(ctx)
	workspace := after.Workspaces[0]
	if workspace.Jira.JQL != "project = NEW" || workspace.GitHub.Repo != "acme/app" || workspace.Bitbucket.Cloud || workspace.Bitbucket.BaseURL != "https://bb.example" || workspace.Scope[0] != "internal/" || workspace.VerificationCommands[0] != "go test ./..." || after.Slots.QAFixer != 2 {
		t.Fatalf("stored = %#v", workspace)
	}
	if _, err := service.SaveDashboardSettings(ctx, view, domain.Actor{}); !IsConflict(err) {
		t.Fatalf("stale save err = %v", err)
	}
}

func TestDashboardSettingsCarryEachWorkspacesOwnChoices(t *testing.T) {
	ctx := context.Background()
	service, _ := newQueueService(t)
	view, err := service.DashboardSettings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	off := false
	view.Sources = append(view.Sources, DashboardSource{WorkspaceID: "ws", Kind: "local", Enabled: true, Query: "/tmp/sandbox/tasks"})
	view.Workspaces = []DashboardWorkspace{{WorkspaceID: "ws", RequireReview: &off, VerificationCommands: []string{" go test ./... ", ""}, Scope: []string{"greet/"},
		Models:    map[domain.Role]domain.RoleModel{domain.RoleCoder: {Model: "haiku"}},
		Procedure: map[domain.Role]domain.ProcedureStep{domain.RolePlanner: {Skill: "feature-planning"}}}}
	saved, err := service.SaveDashboardSettings(ctx, view, domain.Actor{})
	if err != nil {
		t.Fatal(err)
	}
	if local := saved.Sources[len(saved.Sources)-1]; local.Kind != "local" || local.Query != "/tmp/sandbox/tasks" {
		t.Fatalf("local source = %#v", local)
	}
	if len(saved.Workspaces) != 1 {
		t.Fatalf("workspaces = %#v", saved.Workspaces)
	}
	own := saved.Workspaces[0]
	if own.RequireReview == nil || *own.RequireReview || len(own.VerificationCommands) != 1 || own.VerificationCommands[0] != "go test ./..." || own.Models[domain.RoleCoder].Model != "haiku" || own.Procedure[domain.RolePlanner].Skill != "feature-planning" {
		t.Fatalf("workspace = %#v", own)
	}
	saved.Workspaces = nil
	if _, err := service.SaveDashboardSettings(ctx, saved, domain.Actor{}); err != nil {
		t.Fatal(err)
	}
	after, _ := service.Settings(ctx)
	if workspace, _ := after.Workspace("ws"); len(workspace.Local) == 0 || len(workspace.VerificationCommands) != 1 || after.For("ws").RequireReview {
		t.Fatalf("stored = %#v", workspace)
	}
}

func TestAWorkspaceSetsHowManyRunsItHoldsAtOnce(t *testing.T) {
	ctx := context.Background()
	service, _ := newQueueService(t)
	save := func(runs int) (DashboardSettings, error) {
		view, err := service.DashboardSettings(ctx)
		if err != nil {
			t.Fatal(err)
		}
		view.Workspaces[0].MaxConcurrentRuns = runs
		return service.SaveDashboardSettings(ctx, view, domain.Actor{})
	}
	view, err := service.DashboardSettings(ctx)
	if err != nil || view.Workspaces[0].MaxConcurrentRuns != 0 {
		t.Fatalf("default = %#v err=%v", view.Workspaces, err)
	}
	if saved, err := save(5); err != nil || saved.Workspaces[0].MaxConcurrentRuns != 5 {
		t.Fatalf("saved = %#v err=%v", saved.Workspaces, err)
	}
	if saved, err := save(0); err != nil || saved.Workspaces[0].MaxConcurrentRuns != 5 {
		t.Fatalf("a save without the number = %#v err=%v", saved.Workspaces, err)
	}
	for _, runs := range []int{-1, 9} {
		if _, err := save(runs); !IsInvalid(err) {
			t.Fatalf("%d runs err = %v", runs, err)
		}
	}
}

func TestMoveBeforeRanksATaskJustAboveAnother(t *testing.T) {
	ctx := context.Background()
	service, repository := newQueueService(t, jiraCandidate("PM-1", "Low"), jiraCandidate("PM-2", "High"))
	if _, err := service.PollNow(ctx, ""); err != nil {
		t.Fatal(err)
	}
	low, _, _ := repository.FindTaskBySource(ctx, "", domain.SourceJira, "PM-1")
	high, _, _ := repository.FindTaskBySource(ctx, "", domain.SourceJira, "PM-2")
	moved, err := service.MoveBefore(ctx, low.ID, high.ID, low.Revision, domain.Actor{})
	if err != nil || moved.Score != high.Score+0.5 {
		t.Fatalf("moved = %v (above %v) err=%v", moved.Score, high.Score, err)
	}
	if _, err := service.MoveBefore(ctx, low.ID, low.ID, moved.Revision, domain.Actor{}); !IsInvalid(err) {
		t.Fatalf("self move err = %v", err)
	}
}

func TestAWorkspaceKeepsSeveralNamedTaskFolders(t *testing.T) {
	ctx := context.Background()
	service, _ := newQueueService(t)
	view, err := service.DashboardSettings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	view.Sources = append(view.Sources,
		DashboardSource{WorkspaceID: "ws", Kind: "local", Enabled: true, Query: "tasks"},
		DashboardSource{WorkspaceID: "ws", Kind: "local", Name: "ops", Enabled: true, Query: "ops"})
	saved, err := service.SaveDashboardSettings(ctx, view, domain.Actor{})
	if err != nil {
		t.Fatal(err)
	}
	names := []string{}
	for _, source := range saved.Sources {
		if source.Kind == "local" {
			names = append(names, source.Name+"="+source.Query)
		}
	}
	if strings.Join(names, ",") != "=tasks,ops=ops" {
		t.Fatalf("local sources = %v", names)
	}
	saved.Sources = append(saved.Sources, DashboardSource{WorkspaceID: "ws", Kind: "local", Enabled: true, Query: "more"})
	if _, err := service.SaveDashboardSettings(ctx, saved, domain.Actor{}); err == nil || !strings.Contains(err.Error(), "without a name") {
		t.Fatalf("second unnamed folder err = %v", err)
	}
}

func TestStoredSettingsWithOneLocalFolderStillLoad(t *testing.T) {
	var workspace domain.WorkspaceSettings
	if err := json.Unmarshal([]byte(`{"workspaceId":"ws","local":{"enabled":true,"dir":"tasks"}}`), &workspace); err != nil {
		t.Fatal(err)
	}
	if len(workspace.Local) != 1 || workspace.Local[0].Dir != "tasks" || workspace.Local[0].TaskKey("T-1") != "T-1" {
		t.Fatalf("local = %#v", workspace.Local)
	}
}
