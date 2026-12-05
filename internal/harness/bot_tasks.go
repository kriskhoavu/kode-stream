package harness

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"kode-stream/internal/harness/domain"
)

// UnreadableKeyError is a key the workspace's source cannot read: no source, no such issue, or no access to it.
type UnreadableKeyError struct {
	Key    string
	Reason string
}

func (e UnreadableKeyError) Error() string {
	return fmt.Sprintf("%s cannot be read from the workspace's source: %s", e.Key, e.Reason)
}

func IsUnreadableKey(err error) bool {
	var unreadable UnreadableKeyError
	return errors.As(err, &unreadable)
}

// CreateTaskFromSource creates a task by key. The harness reads the ticket through the workspace's source, so the
// caller sends no ticket text. A key that already has a task returns that task, and created is false.
func (s *Service) CreateTaskFromSource(ctx context.Context, input CreateTaskInput, actor domain.Actor, channel domain.Channel) (task domain.Task, created bool, err error) {
	if err := s.mutable(); err != nil {
		return domain.Task{}, false, err
	}
	input.Key, input.WorkspaceID = strings.TrimSpace(input.Key), strings.TrimSpace(input.WorkspaceID)
	if input.Key == "" || input.WorkspaceID == "" {
		return domain.Task{}, false, domain.Invalid("a workspace and a Jira key are required")
	}
	if s.workspaces == nil {
		return domain.Task{}, false, fmt.Errorf("workspace %s is not registered: %w", input.WorkspaceID, domain.ErrNotFound)
	}
	workspace, found, err := s.workspaces.Get(input.WorkspaceID)
	if err != nil {
		return domain.Task{}, false, err
	}
	if !found {
		return domain.Task{}, false, fmt.Errorf("workspace %s is not registered: %w", input.WorkspaceID, domain.ErrNotFound)
	}
	if _, exists, err := s.repository.FindTaskBySource(ctx, "", domain.SourceJira, input.Key); err != nil {
		return domain.Task{}, false, err
	} else if exists {
		task, err := s.CreateTask(ctx, input, actor, channel)
		return task, false, err
	}
	if s.poller == nil {
		return domain.Task{}, false, UnreadableKeyError{Key: input.Key, Reason: "the server has no Jira source"}
	}
	scout, reader, ok := s.poller.KeyReader(domain.SourceJira)
	settings, configured := s.settingsNow(ctx).Workspace(input.WorkspaceID)
	if !ok || !configured || !scout.Enabled(workspace, settings) {
		return domain.Task{}, false, UnreadableKeyError{Key: input.Key, Reason: "the workspace has no Jira source"}
	}
	candidate, err := reader.ReadKey(ctx, workspace, settings, input.Key)
	if err != nil {
		return domain.Task{}, false, UnreadableKeyError{Key: input.Key, Reason: boundedText(err.Error(), 300)}
	}
	input.Title, input.Body, input.URL = candidate.Title, candidate.Body, candidate.Source.URL
	task, err = s.CreateTask(ctx, input, actor, channel)
	if err != nil {
		return task, false, err
	}
	s.emit(ctx, domain.Event{Kind: domain.EventTaskCreated, TaskID: task.ID, Actor: actorOrNil(actor), Payload: payload(map[string]any{"sourceKey": task.Source.Key, "title": task.Title, "channel": channel, "summary": fmt.Sprintf("%s created %s", actorName(actor), task.Source.Key)})})
	return task, true, nil
}

func actorName(actor domain.Actor) string {
	if actor.DisplayName != "" {
		return actor.DisplayName
	}
	if actor.ActorID != "" {
		return actor.ActorID
	}
	return "Someone"
}
