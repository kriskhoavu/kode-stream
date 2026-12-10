package harness

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"

	"kode-stream/internal/harness/domain"
)

// RequestKeyPrefix starts the key of every request. The number after it is the workspace's next.
const RequestKeyPrefix = "REQ-"

const maxRequestTitleFromText = 120

// TextTooLongError is a request whose text is over the task body limit. The text is refused, never cut.
type TextTooLongError struct{ Bytes int }

func (e TextTooLongError) Error() string {
	return fmt.Sprintf("the text is %d bytes, and a request holds at most %d", e.Bytes, domain.MaxTaskBodyBytes)
}

func IsTextTooLong(err error) bool {
	var tooLong TextTooLongError
	return errors.As(err, &tooLong)
}

type CreateRequestInput struct {
	WorkspaceID    string
	Title          string
	Text           string
	StartNow       bool
	AskQuestions   *bool
	IdempotencyKey string
}

// CreateRequest creates a task from text the caller sends. The text lives in the task, and no source lists it. A
// repeat of an idempotency key returns the first task, and created is false.
func (s *Service) CreateRequest(ctx context.Context, input CreateRequestInput, actor domain.Actor, channel domain.Channel) (task domain.Task, created bool, err error) {
	if err := s.mutable(); err != nil {
		return domain.Task{}, false, err
	}
	workspaceID, text, idempotencyKey := strings.TrimSpace(input.WorkspaceID), strings.TrimSpace(input.Text), strings.TrimSpace(input.IdempotencyKey)
	switch {
	case workspaceID == "":
		return domain.Task{}, false, domain.Invalid("a workspace is required")
	case text == "":
		return domain.Task{}, false, domain.Invalid("text is required")
	case idempotencyKey == "":
		return domain.Task{}, false, domain.Invalid("idempotencyKey is required")
	case len(idempotencyKey) > 200:
		return domain.Task{}, false, domain.Invalid("idempotencyKey is longer than 200 characters")
	case len(text) > domain.MaxTaskBodyBytes:
		return domain.Task{}, false, TextTooLongError{Bytes: len(text)}
	}
	if s.workspaces == nil {
		return domain.Task{}, false, fmt.Errorf("workspace %s is not registered: %w", workspaceID, domain.ErrNotFound)
	}
	if _, found, err := s.workspaces.Get(workspaceID); err != nil {
		return domain.Task{}, false, err
	} else if !found {
		return domain.Task{}, false, fmt.Errorf("workspace %s is not registered: %w", workspaceID, domain.ErrNotFound)
	}
	task, created, err = s.insertRequest(ctx, workspaceID, text, input, requestID(idempotencyKey), actor, channel)
	if err != nil {
		return domain.Task{}, false, err
	}
	if !input.StartNow || (task.StartRequested && task.State != domain.TaskCancelled) || !domain.TaskStartable(task.State) {
		task.Body = ""
		return task, created, nil
	}
	task, err = s.StartTask(ctx, task.ID, task.Revision, idempotencyKey, actor, channel)
	return task, created, err
}

func (s *Service) insertRequest(ctx context.Context, workspaceID, text string, input CreateRequestInput, id string, actor domain.Actor, channel domain.Channel) (domain.Task, bool, error) {
	s.requestMu.Lock()
	defer s.requestMu.Unlock()
	if existing, found, err := s.repository.FindTaskByRequestID(ctx, workspaceID, id); err != nil || found {
		return existing, false, err
	}
	number, err := s.repository.NextSequence(ctx, "request:"+workspaceID)
	if err != nil {
		return domain.Task{}, false, err
	}
	now := s.now()
	source := domain.Source{Kind: domain.SourceRequest, Key: fmt.Sprintf("%s%d", RequestKeyPrefix, number), Labels: []string{}}
	// The person who sent a request is its reporter.
	if actor.ActorID != "" || actor.DisplayName != "" {
		source.Reporter = &domain.Person{Name: boundedText(actorName(actor), 200)}
	}
	task := domain.Task{
		ID: domain.NewID("tsk"), WorkspaceID: workspaceID, Source: source,
		Title: requestTitle(input.Title, text), Body: text, State: domain.TaskRanked, AskQuestions: input.AskQuestions, RequestID: id,
		ScoreReasons: []string{}, DependsOn: []string{}, DiscoveredAt: now, UpdatedAt: now,
	}
	s.rescore(s.settingsNow(ctx), &task)
	if err := s.repository.InsertTask(ctx, task); err != nil {
		return domain.Task{}, false, err
	}
	s.emit(ctx, domain.Event{Kind: domain.EventTaskDiscovered, TaskID: task.ID, Actor: actorOrNil(actor), Payload: payload(map[string]any{"state": task.State, "sourceKey": task.Source.Key, "title": task.Title, "from": "request"})})
	s.emit(ctx, domain.Event{Kind: domain.EventTaskCreated, TaskID: task.ID, Actor: actorOrNil(actor), Payload: payload(map[string]any{"sourceKey": task.Source.Key, "title": task.Title, "channel": channel, "summary": fmt.Sprintf("%s created %s", actorName(actor), task.Source.Key)})})
	return task, true, nil
}

// The stored id is a digest, so the caller's key is never kept and the lookup needs no escaping.
func requestID(idempotencyKey string) string {
	sum := sha256.Sum256([]byte(idempotencyKey))
	return hex.EncodeToString(sum[:])
}

func requestTitle(title, text string) string {
	if title = strings.TrimSpace(title); title != "" {
		return boundedText(title, 1024)
	}
	line, _, _ := strings.Cut(text, "\n")
	line = strings.TrimSpace(strings.TrimLeft(strings.TrimSpace(line), "#"))
	runes := []rune(line)
	if len(runes) > maxRequestTitleFromText {
		return strings.TrimSpace(string(runes[:maxRequestTitleFromText])) + "…"
	}
	return line
}
