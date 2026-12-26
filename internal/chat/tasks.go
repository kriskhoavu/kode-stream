package chat

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"

	"kode-stream/internal/harness/domain"
)

var (
	// ErrOtherTask refuses a task that another chat, or no chat, created.
	ErrOtherTask = errors.New("this chat did not create that task. A chat reads the state of its own tasks only")
	// errTasksOff refuses the task tools on a server whose harness is off.
	errTasksOff = InvalidError{"tasks are off on this server"}
)

// Tasks reaches the harness. A chat keeps the id of a task it created and nothing else, so every state comes from here.
type Tasks interface {
	// Create makes a request that waits for a person to start it. A repeat of a key returns the first task.
	Create(ctx context.Context, owner string, request TaskRequest) (domain.Task, error)
	// Task reads one task, or says that it is gone.
	Task(ctx context.Context, id string) (TaskView, bool, error)
	// Works says what the tasks that have a running or a waiting run do now, by the task's id.
	Works(ctx context.Context) (map[string]TaskWork, error)
}

// TaskRequest is what a chat asks of the harness. It cannot ask for a start.
type TaskRequest struct {
	WorkspaceID string
	Title       string
	Text        string
	Key         string
}

type TaskView struct {
	Task domain.Task
	// Run is the task's last run, or nil before its first one.
	Run *domain.Run
	// Gates are the decisions the run waits for.
	Gates []domain.Approval
	// HarnessOff says that no task of the workspace runs now.
	HarnessOff bool
}

type TaskWork struct {
	Key string
	// Gate waits for the person. It is empty when none does.
	Gate domain.GateKind
	// Stage is the step the run is in.
	Stage domain.StageKind
	// Working says that the run goes on without anybody.
	Working bool
}

// ChatTask is a task that a chat created, with what it does now.
type ChatTask struct {
	ID      string           `json:"id"`
	Key     string           `json:"key,omitempty"`
	Gate    domain.GateKind  `json:"gate,omitempty"`
	Stage   domain.StageKind `json:"stage,omitempty"`
	Working bool             `json:"working,omitempty"`
}

// withTasks adds the tasks of the chats and what they do now.
func (s *Service) withTasks(ctx context.Context, owner string, chats []Chat) error {
	created, err := s.repository.TaskIDs(ctx, owner)
	if err != nil || len(created) == 0 {
		return err
	}
	works := map[string]TaskWork{}
	if s.tasks != nil {
		if works, err = s.tasks.Works(ctx); err != nil {
			return err
		}
	}
	for i := range chats {
		for _, id := range created[chats[i].ID] {
			work := works[id]
			chats[i].Tasks = append(chats[i].Tasks, ChatTask{ID: id, Key: work.Key, Gate: work.Gate, Stage: work.Stage, Working: work.Working})
		}
	}
	return nil
}

// TaskChat returns the owner's chat that created a task.
func (s *Service) TaskChat(ctx context.Context, owner, taskID string) (Chat, error) {
	id, err := s.repository.TaskChat(ctx, owner, taskID)
	if err != nil {
		return Chat{}, err
	}
	return s.Get(ctx, owner, id)
}

func (s *Service) createRequest(ctx context.Context, call toolCall) (string, error) {
	if s.tasks == nil {
		return "", errTasksOff
	}
	if _, err := call.workspaceID(); err != nil {
		return "", err
	}
	// The link stays as it is until the request and its event are stored.
	s.linking.Lock()
	defer s.linking.Unlock()
	chat, err := s.Get(ctx, call.owner, call.chat.ID)
	if err != nil {
		return "", err
	}
	if call.turn.ctx.Err() != nil {
		return "", ErrToolToken
	}
	call.chat = chat
	workspaceID, err := call.workspaceID()
	if err != nil {
		return "", err
	}
	title, text := call.arguments.Title, call.arguments.Text
	// The CLI may repeat a call that it got no answer for. The same words in one turn are one request.
	words := sha256.Sum256([]byte(title + "\x00" + text))
	key := strings.Join([]string{"chat", chat.ID, call.turn.id, hex.EncodeToString(words[:])}, ":")
	task, err := s.tasks.Create(ctx, call.owner, TaskRequest{WorkspaceID: workspaceID, Title: title, Text: text, Key: key})
	if err != nil {
		return "", err
	}
	event, err := s.repository.AddTask(ctx, call.owner, chat.ID, TaskAdded{Actor: ActorAgent, TaskID: task.ID, WorkspaceID: workspaceID, At: s.now().UTC()})
	if err != nil {
		return "", fmt.Errorf("%s was created and this chat could not note it, so call the tool again with the same words: %w", task.Source.Key, err)
	}
	if event != nil {
		event.WorkspaceName = chat.Workspace.Name
		live := Event{Type: EventTask, Task: event, At: &event.At}
		if chat, err := s.Get(ctx, call.owner, chat.ID); err == nil {
			live.Chat = &chat
		}
		call.turn.append(live)
	}
	return fmt.Sprintf("%s is created: %s. The person sees its card in this conversation now. Nothing runs until the person clicks Start on that card, and you cannot do that.", task.Source.Key, oneLine(task.Title)), nil
}

// RecordTask writes the task that the person started from the chat into the chat's events, so the chat follows its run. It
// starts nothing. The task must be the one of the chat's own card.
func (s *Service) RecordTask(ctx context.Context, owner, id, taskID string) (Chat, error) {
	// The link and the card stay as they are until the event is stored.
	s.linking.Lock()
	defer s.linking.Unlock()
	chat, err := s.Get(ctx, owner, id)
	if err != nil {
		return Chat{}, err
	}
	if s.tasks == nil {
		return Chat{}, errTasksOff
	}
	if chat.ItemKey == "" || chat.Workspace == nil {
		return Chat{}, InvalidError{"this chat belongs to no card"}
	}
	view, found, err := s.tasks.Task(ctx, taskID)
	if err != nil {
		return Chat{}, err
	}
	if !found {
		return Chat{}, fmt.Errorf("%w: no task has the id %s", ErrNothingFound, taskID)
	}
	if view.Task.WorkspaceID != chat.Workspace.WorkspaceID || !strings.EqualFold(strings.TrimSpace(view.Task.Source.Key), strings.TrimSpace(chat.ItemKey)) {
		return Chat{}, InvalidError{"that task is not the one of this chat's card, " + chat.ItemKey}
	}
	if _, err := s.repository.AddTask(ctx, owner, id, TaskAdded{Actor: ActorPerson, TaskID: view.Task.ID, WorkspaceID: view.Task.WorkspaceID, At: s.now().UTC()}); err != nil {
		return Chat{}, err
	}
	return s.Get(ctx, owner, id)
}

func (s *Service) getTask(ctx context.Context, call toolCall) (string, error) {
	if s.tasks == nil {
		return "", errTasksOff
	}
	events, err := s.repository.Timeline(ctx, call.owner, call.chat.ID)
	if err != nil {
		return "", err
	}
	var match *TaskView
	for i := len(events) - 1; i >= 0; i-- {
		if events[i].Kind != TimelineTaskCreated {
			continue
		}
		byID := events[i].TaskID == call.arguments.Task
		view, found, err := s.tasks.Task(ctx, events[i].TaskID)
		if err != nil {
			return "", err
		}
		if !found {
			if byID {
				return "", fmt.Errorf("%w: this chat's task was removed", ErrNothingFound)
			}
			continue
		}
		// Two workspaces may each hold a REQ-1. The one of the chat's workspace comes first, then the newest.
		here := call.chat.Workspace != nil && call.chat.Workspace.WorkspaceID == view.Task.WorkspaceID
		if byID || (strings.EqualFold(view.Task.Source.Key, call.arguments.Task) && (match == nil || (here && match.Task.WorkspaceID != view.Task.WorkspaceID))) {
			match = &view
		}
		if byID {
			break
		}
	}
	if match == nil {
		return "", ErrOtherTask
	}
	return match.text(), nil
}

func (v TaskView) text() string {
	var text strings.Builder
	fmt.Fprintf(&text, "%s: %s (id: %s)\n", v.Task.Source.Key, oneLine(v.Task.Title), v.Task.ID)
	switch {
	case v.Run == nil && v.Task.StartRequested:
		text.WriteString("The person started it, and its run has not begun yet.\n")
	case v.Run == nil:
		text.WriteString("Not started. The person starts it with Start on its card.\n")
	default:
		fmt.Fprintf(&text, "Run: %s", v.Run.State)
		if v.Run.State == domain.RunRunning || v.Run.State == domain.RunBlocked {
			fmt.Fprintf(&text, ", step: %s", v.Run.CurrentStageKind)
		}
		text.WriteString("\n")
		for _, fact := range [][2]string{{"Branch", v.Run.Branch}, {"Pull request", v.Run.PRURL}, {"Reason", v.Run.FailureReason}} {
			if fact[1] != "" {
				fmt.Fprintf(&text, "%s: %s\n", fact[0], oneLine(fact[1]))
			}
		}
	}
	if v.Task.ResetAt != nil {
		text.WriteString("The task was reset, so its earlier runs are gone.\n")
	}
	if v.Task.Note != "" {
		fmt.Fprintf(&text, "Note: %s\n", oneLine(v.Task.Note))
	}
	if v.HarnessOff {
		text.WriteString("The harness is off in this workspace, so no task runs until the person turns it on in the workspace's settings.\n")
	}
	for _, gate := range v.Gates {
		waits := "Waiting for the person, who decides on the card"
		if gate.Gate == domain.GateClarify {
			waits = "Waiting for the reporter of the ticket"
		}
		fmt.Fprintf(&text, "%s: %s", waits, gateName(gate.Gate))
		if gate.Summary != "" {
			fmt.Fprintf(&text, ". %s", clip(oneLine(gate.Summary), 2000))
		}
		text.WriteString("\n")
		for _, question := range gate.Context.Questions {
			fmt.Fprintf(&text, "- %s\n", oneLine(question))
		}
	}
	if v.Task.Body != "" {
		fmt.Fprintf(&text, "\nWhat the request says:\n\n%s\n", v.Task.Body)
	}
	return text.String()
}

func gateName(gate domain.GateKind) string {
	switch gate {
	case domain.GatePlan:
		return "approve the plan"
	case domain.GateReview:
		return "review the change"
	case domain.GateResume:
		return "say how the stopped run goes on"
	case domain.GateQuestion, domain.GateClarify:
		return "answer questions"
	default:
		return string(gate)
	}
}
