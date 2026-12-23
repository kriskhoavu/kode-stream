package server

import (
	"context"
	"errors"

	"kode-stream/internal/chat"
	"kode-stream/internal/harness"
	"kode-stream/internal/harness/domain"
)

// chatTasks gives the chats the harness's own tasks.
type chatTasks struct{ harness *harness.Service }

func (t chatTasks) Create(ctx context.Context, owner string, request chat.TaskRequest) (domain.Task, error) {
	actor := domain.Actor{ActorID: owner}
	if owner == domain.LocalActor.ActorID {
		actor = domain.LocalActor
	}
	task, _, err := t.harness.CreateRequest(ctx, harness.CreateRequestInput{WorkspaceID: request.WorkspaceID, Title: request.Title, Text: request.Text, IdempotencyKey: request.Key}, actor, domain.ChannelChat)
	if harness.IsInvalid(err) || harness.IsTextTooLong(err) {
		return domain.Task{}, chat.InvalidError{Message: err.Error()}
	}
	return task, err
}

func (t chatTasks) Task(ctx context.Context, id string) (chat.TaskView, bool, error) {
	task, err := t.harness.Task(ctx, id)
	if errors.Is(err, domain.ErrNotFound) {
		return chat.TaskView{}, false, nil
	}
	if err != nil {
		return chat.TaskView{}, false, err
	}
	settings, err := t.harness.Settings(ctx)
	if err != nil {
		return chat.TaskView{}, false, err
	}
	_, known := settings.Workspace(task.WorkspaceID)
	view := chat.TaskView{Task: task, HarnessOff: !known || !settings.For(task.WorkspaceID).Enabled}
	runs, err := t.harness.Runs(ctx, domain.RunFilter{TaskID: id, Limit: 1})
	if err != nil {
		return chat.TaskView{}, false, err
	}
	if len(runs) > 0 {
		view.Run = &runs[0]
	}
	view.Gates, err = t.harness.Approvals(ctx, domain.ApprovalFilter{TaskID: id, States: []domain.ApprovalState{domain.ApprovalRequested}})
	return view, true, err
}

func (t chatTasks) Works(ctx context.Context) (map[string]chat.TaskWork, error) {
	runs, err := t.harness.Runs(ctx, domain.RunFilter{States: []domain.RunState{domain.RunRunning, domain.RunBlocked}, Limit: 1000})
	if err != nil {
		return nil, err
	}
	works := make(map[string]chat.TaskWork, len(runs))
	for _, run := range runs {
		works[run.TaskID] = chat.TaskWork{Key: run.SourceKey, Stage: run.CurrentStageKind, Working: run.State == domain.RunRunning}
	}
	gates, err := t.harness.Approvals(ctx, domain.ApprovalFilter{States: []domain.ApprovalState{domain.ApprovalRequested}, Limit: 1000})
	if err != nil {
		return nil, err
	}
	for _, gate := range gates {
		work := works[gate.TaskID]
		work.Key, work.Working = gate.SourceKey, false
		// A clarify gate waits for the reporter of a ticket, and nobody here decides it.
		if gate.Gate != domain.GateClarify {
			work.Gate = gate.Gate
		}
		works[gate.TaskID] = work
	}
	return works, nil
}
