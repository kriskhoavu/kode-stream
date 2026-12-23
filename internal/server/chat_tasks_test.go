package server

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"kode-stream/internal/chat"
	"kode-stream/internal/common/models"
	"kode-stream/internal/harness"
	"kode-stream/internal/harness/domain"
	"kode-stream/internal/storage/storagetest"
)

func TestAChatsRequestIsTheHarnesssOwnTask(t *testing.T) {
	ctx, state, now := context.Background(), storagetest.Open(t, nil), time.Now().UTC()
	declarer := state.Workspaces.(interface {
		Declare(models.WorkspaceConfig) (models.WorkspaceConfig, error)
	})
	if _, err := declarer.Declare(models.WorkspaceConfig{ID: "docs", Name: "docs", Path: t.TempDir(), CreatedAt: now}); err != nil {
		t.Fatal(err)
	}
	service := harness.New(harness.Dependencies{Repository: state.Harness, Workspaces: state.Workspaces})
	tasks := chatTasks{service}

	task, err := tasks.Create(ctx, "local", chat.TaskRequest{WorkspaceID: "docs", Title: "Say why", Text: "It stops early.", Key: "k"})
	if err != nil || task.Channel != domain.ChannelChat || task.StartRequested || task.Source.Reporter == nil || task.Source.Reporter.Name != domain.LocalActor.DisplayName {
		t.Fatalf("task = %+v, err = %v", task, err)
	}
	var invalid chat.InvalidError
	for _, request := range []chat.TaskRequest{{WorkspaceID: "docs", Key: "k2"}, {WorkspaceID: "docs", Key: "k3", Text: strings.Repeat("x", domain.MaxTaskBodyBytes+1)}} {
		if _, err := tasks.Create(ctx, "local", request); !errors.As(err, &invalid) {
			t.Errorf("err = %v", err)
		}
	}
	view, found, err := tasks.Task(ctx, task.ID)
	if err != nil || !found || view.Run != nil || !view.HarnessOff || view.Task.Body != "It stops early." {
		t.Fatalf("view = %+v, found = %v, err = %v", view, found, err)
	}
	if works, err := tasks.Works(ctx); err != nil || len(works) != 0 {
		t.Fatalf("a task that is not started works: %+v, err = %v", works, err)
	}

	if err := state.Harness.InsertRun(ctx, domain.Run{ID: "run-1", TaskID: task.ID, WorkspaceID: "docs", SourceKey: "REQ-1", State: domain.RunRunning, CurrentStageKind: domain.StagePlan, StartedAt: now}); err != nil {
		t.Fatal(err)
	}
	works, err := tasks.Works(ctx)
	if err != nil || works[task.ID] != (chat.TaskWork{Key: "REQ-1", Stage: domain.StagePlan, Working: true}) {
		t.Fatalf("works = %+v, err = %v", works, err)
	}
	for _, gate := range []domain.GateKind{domain.GateClarify, domain.GatePlan} {
		if err := state.Harness.InsertApproval(ctx, domain.Approval{ID: "apr-" + string(gate), RunID: "run-1", TaskID: task.ID, SourceKey: "REQ-1", Gate: gate, State: domain.ApprovalRequested, RequestedAt: now}); err != nil {
			t.Fatal(err)
		}
		want := chat.TaskWork{Key: "REQ-1", Stage: domain.StagePlan}
		if gate == domain.GatePlan {
			want.Gate = gate
		}
		if works, err = tasks.Works(ctx); err != nil || works[task.ID] != want {
			t.Fatalf("%s: works = %+v, err = %v", gate, works, err)
		}
	}
	if view, _, err = tasks.Task(ctx, task.ID); err != nil || view.Run == nil || len(view.Gates) != 2 {
		t.Fatalf("view = %+v, err = %v", view, err)
	}
	if _, found, err := tasks.Task(ctx, "tsk-none"); err != nil || found {
		t.Fatalf("found = %v, err = %v", found, err)
	}
}
