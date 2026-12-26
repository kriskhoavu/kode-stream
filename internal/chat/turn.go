package chat

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"time"

	"github.com/google/uuid"

	"kode-stream/internal/harness/domain"
)

var (
	errStopped = errors.New("the person stopped the turn")
	errClosing = errors.New("the server stops")
	errTimeout = errors.New("the turn ran past its time limit")
)

// Send starts the turn that answers a message. The turn belongs to the server: it continues when the request ends.
func (s *Service) Send(ctx context.Context, owner, id, message string) (Chat, error) {
	message, err := checkMessage(message)
	if err != nil {
		return Chat{}, err
	}
	if _, err := s.repository.Get(ctx, owner, id); err != nil {
		return Chat{}, err
	}
	settings, err := s.settings()
	if err != nil {
		return Chat{}, fmt.Errorf("%w: %w", ErrEngineUnavailable, err)
	}
	turn, err := s.reserve(owner, id, settings.TurnsTogether)
	if err != nil {
		return Chat{}, err
	}
	// The turn is this request's until it starts, so a page that closes now must not leave half of a start behind.
	ctx = context.WithoutCancel(ctx)
	chat, invocation, err := s.begin(ctx, owner, id, message, settings, turn)
	if err != nil {
		s.release(id, turn)
		return Chat{}, err
	}
	s.keepRecord(chat)
	go s.answer(chat, invocation, turn)
	return chat, nil
}

// reserve takes the chat's place among the running turns.
func (s *Service) reserve(owner, id string, together int) (*liveTurn, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	switch {
	case s.closing:
		return nil, fmt.Errorf("%w: %w", ErrEngineUnavailable, errClosing)
	case s.turns[id] != nil:
		return nil, ErrTurnRunning
	case s.working() >= together:
		return nil, ErrTurnLimit
	}
	turn := newLiveTurn(s.now)
	turn.owner, turn.chatID, turn.token = owner, id, newToolToken()
	s.turns[id] = turn
	close(s.started)
	s.started = make(chan struct{})
	return turn, nil
}

// working counts the turns that hold a place. A turn that waits for the person holds none. It takes its place again with
// the answer, also when another turn took it in between, because its process already runs.
func (s *Service) working() int {
	count := 0
	for _, turn := range s.turns {
		if !turn.asks() {
			count++
		}
	}
	return count
}

// release gives the place back, then ends the turn's events. A message is welcome before a page reads the last event.
func (s *Service) release(id string, turn *liveTurn, last ...Event) {
	s.mu.Lock()
	delete(s.turns, id)
	s.mu.Unlock()
	turn.end(last...)
}

// begin records the turn and says what the engine gets. The first turn starts a conversation, and so does a turn whose
// transcript is gone. Every other turn continues the conversation, and forks it when the turn runs in another directory
// than the one before: Claude Code keeps a conversation with its directory. The conversation of a chat with an origin
// starts as a fork of it.
func (s *Service) begin(ctx context.Context, owner, id, message string, settings EngineSettings, turn *liveTurn) (Chat, Invocation, error) {
	chat, workspace, linked, err := s.readLink(ctx, owner, id, turn)
	if err == nil {
		err = s.checkTerminal(chat)
	}
	if err != nil {
		return Chat{}, Invocation{}, err
	}
	dir, err := s.makeDirectory(id)
	if err != nil {
		return Chat{}, Invocation{}, err
	}
	files := linked && isDirectory(workspace.Path)
	level, workDir := s.place(chat, workspace, files)
	if workDir != "" {
		// A path through a link is a path outside the checkout to the engine, so the brief names the real one.
		workspace.Path = workDir
	}
	invocation := Invocation{Settings: settings, Dir: dir, WorkDir: workDir, Level: level, Ask: s.asker(owner, id, level, turn), Conversation: chat.Conversation, Resume: exists(chat.TranscriptPath), Message: message}
	if level.changes() {
		invocation.AllowedTools = chat.AllowedTools
	}
	if invocation, err = s.withWorkspace(ctx, invocation, chat, workspace, linked, files, turn); err != nil {
		return Chat{}, Invocation{}, err
	}
	path, earlier := chat.TranscriptPath, 0
	if invocation.Resume {
		page, err := s.transcripts.Page(path, 0, 1)
		if err != nil {
			return Chat{}, Invocation{}, fmt.Errorf("the chat's transcript cannot be read: %w", err)
		}
		earlier = page.Total
	}
	if invocation.Resume && workDir != chat.WorkDir {
		if invocation, path, err = s.newConversation(chat, invocation, earlier == 0); err != nil {
			return Chat{}, Invocation{}, err
		}
		if earlier > 0 {
			invocation.ForkOf, turn.movedFrom = chat.Conversation, &chat
		}
	} else if !invocation.Resume {
		invocation, path, err = s.newConversation(chat, invocation, chat.Turns == 0)
		if err != nil {
			return Chat{}, Invocation{}, err
		}
	}
	now := s.now().UTC()
	if err := s.repository.StartTurn(ctx, owner, id, TurnStart{Title: titleFrom(message), Conversation: invocation.Conversation, TranscriptPath: path, WorkDir: workDir, At: now}); err != nil {
		return Chat{}, Invocation{}, err
	}
	started, err := s.Get(ctx, owner, id)
	if err != nil {
		// No turn runs, so the chat goes back to how it was and must not stay answering.
		back := TurnEnd{State: chat.State, Failure: chat.Failure, At: now}
		if invocation.Resume || turn.movedFrom != nil {
			back.ConversationCostUSD = chat.ConversationCostUSD
		}
		return Chat{}, Invocation{}, errors.Join(err, s.moveBack(ctx, turn, now), s.repository.EndTurn(ctx, owner, id, back))
	}
	turn.begin(earlier, chat.TranscriptPath, Event{Type: EventStarted, Message: message, At: &now})
	return started, invocation, nil
}

// readLink reads the chat for a turn. A change of the link after it finds the turn, and ends it when it has to.
func (s *Service) readLink(ctx context.Context, owner, id string, turn *liveTurn) (Chat, Workspace, bool, error) {
	s.linking.Lock()
	defer s.linking.Unlock()
	chat, err := s.repository.Get(ctx, owner, id)
	if err != nil {
		return Chat{}, Workspace{}, false, err
	}
	workspace, linked, err := s.linkedWorkspace(ctx, chat)
	turn.linkRead = true
	return chat, workspace, linked, err
}

// withWorkspace gives the turn the linked workspace, the chat tools and the brief that tells of them.
func (s *Service) withWorkspace(ctx context.Context, invocation Invocation, chat Chat, workspace Workspace, linked, files bool, turn *liveTurn) (Invocation, error) {
	told := briefing{level: invocation.Level, linked: linked, workspace: workspace, files: files, tools: s.toolsURL != "", tasks: s.tasks != nil}
	if told.files {
		invocation.Workspace = workspace.Path
	}
	if told.tools {
		invocation.Tools = &ToolServer{URL: s.toolsURL, Token: turn.token, Tools: s.toolNames()}
	}
	var err error
	if told.removed, err = s.linkRemoved(ctx, chat); err != nil {
		return invocation, err
	}
	invocation.Brief = told.compose()
	return invocation, nil
}

// The engine files a conversation under the real path of its directory.
func (s *Service) makeDirectory(id string) (string, error) {
	if err := os.MkdirAll(s.directory(id), 0o700); err != nil {
		return "", fmt.Errorf("the chat's directory cannot be created: %w", err)
	}
	return filepath.EvalSymlinks(s.directory(id))
}

// newConversation gives the turn a conversation of its own. first says that no transcript of the chat held a turn yet. A
// chat that lost its text later starts empty, as its page says.
func (s *Service) newConversation(chat Chat, invocation Invocation, first bool) (Invocation, string, error) {
	invocation.Conversation, invocation.Resume, invocation.ForkOf = uuid.NewString(), false, ""
	if first && chat.Origin != nil {
		invocation.ForkOf = chat.Origin.Conversation
	}
	path, err := s.transcripts.Path(invocation.Directory(), invocation.Conversation)
	return invocation, path, err
}

func (s *Service) answer(chat Chat, invocation Invocation, turn *liveTurn) {
	ctx, cancel := context.WithCancelCause(turn.ctx)
	defer cancel(nil)
	turn.startClock(s.turnTimeout, func() { cancel(errTimeout) })
	defer turn.stopClock()
	result, err := s.engine.Turn(ctx, invocation, turn.append)
	if (invocation.Resume || turn.movedFrom != nil) && result.UnknownConversation && ctx.Err() == nil {
		// The transcript went away, or it holds no message because the first turn was cut. Nothing ran, so ask again.
		if fresh, path, restartErr := s.restart(ctx, chat, invocation, turn); restartErr != nil {
			err = restartErr
		} else {
			chat.TranscriptPath, chat.ConversationCostUSD = path, 0
			turn.movedFrom, invocation = nil, fresh
			result, err = s.engine.Turn(ctx, fresh, turn.append)
		}
	}
	s.finish(chat, invocation, turn, result, err, context.Cause(ctx))
}

func (s *Service) restart(ctx context.Context, chat Chat, invocation Invocation, turn *liveTurn) (Invocation, string, error) {
	earlier, _, _ := turn.earlierEntries()
	invocation, path, err := s.newConversation(chat, invocation, earlier == 0)
	if err != nil {
		return invocation, "", err
	}
	turn.startOver()
	return invocation, path, s.repository.StartTurn(ctx, chat.Owner, chat.ID, TurnStart{Conversation: invocation.Conversation, TranscriptPath: path, WorkDir: invocation.WorkDir, At: s.now().UTC()})
}

// moveBack gives a chat the conversation that it had before a turn tried to fork it into another directory.
func (s *Service) moveBack(ctx context.Context, turn *liveTurn, at time.Time) error {
	before := turn.movedFrom
	if before == nil {
		return nil
	}
	return s.repository.StartTurn(ctx, before.Owner, before.ID, TurnStart{Conversation: before.Conversation, TranscriptPath: before.TranscriptPath, WorkDir: before.WorkDir, At: at})
}

func (s *Service) finish(chat Chat, invocation Invocation, turn *liveTurn, result Result, turnErr, cause error) {
	end := TurnEnd{Recorded: exists(chat.TranscriptPath), Usage: result.Usage, ConversationCostUSD: chat.ConversationCostUSD, At: s.now().UTC()}
	end.State, end.Failure = outcome(result, turnErr, cause)
	if result.Finished {
		// The engine restores a conversation's cost when it resumes it. A lower one means that it did not.
		end.Usage.CostUSD = result.ConversationCostUSD - chat.ConversationCostUSD
		switch {
		case chat.ConversationCostUSD == 0 && (chat.Origin != nil || invocation.ForkOf != "" || invocation.WorkDir != ""):
			// The first cost that a fork states holds the cost of what it was forked from, which this turn did not spend.
			// That is so for the second turn too when the first one was cut. A chat on a checkout may be such a fork.
			end.Usage.CostUSD = result.TurnCostUSD
		case end.Usage.CostUSD < 0:
			end.Usage.CostUSD = result.ConversationCostUSD
		}
		end.ConversationCostUSD = result.ConversationCostUSD
	}
	last := Event{Type: EventEnded, Stopped: end.State == StateIdle && !answered(result), At: &end.At, Usage: usageOf(end)}
	if end.State == StateFailed {
		last.Error = result.Error
		if last.Error == "" && turnErr != nil {
			last.Error = turnErr.Error()
		}
		log.Printf("chat %s: a turn failed: %s", chat.ID, end.Failure)
	}
	ctx, cancel := context.WithTimeout(context.Background(), saveTimeout)
	defer cancel()
	if before := turn.movedFrom; before != nil && !end.Recorded {
		// The engine did not start the fork, so the next message tries it again.
		end.ConversationCostUSD = before.ConversationCostUSD
		if err := s.moveBack(ctx, turn, end.At); err != nil {
			log.Printf("chat %s: going back to the earlier conversation: %v", chat.ID, err)
		}
	} else if before != nil && (result.Finished || s.holdsEarlier(chat.TranscriptPath, *before, turn)) {
		// The fork holds the earlier turns, so the chat keeps one copy of its text.
		turn.readHistory(chat.TranscriptPath)
		if err := removeTranscript(*before); err != nil {
			log.Printf("chat %s: removing the earlier transcript: %v", chat.ID, err)
		}
	}
	if err := s.repository.EndTurn(ctx, chat.Owner, chat.ID, end); err != nil {
		log.Printf("chat %s: saving the end of a turn: %v", chat.ID, err)
	}
	if saved, err := s.Get(ctx, chat.Owner, chat.ID); err == nil {
		last.Chat = &saved
		s.keepRecord(saved)
	}
	s.release(chat.ID, turn, last)
}

// holdsEarlier says whether a fork that was cut has the entries of the conversation it was forked from, up to the last.
func (s *Service) holdsEarlier(path string, before Chat, turn *liveTurn) bool {
	earlier, _, _ := turn.earlierEntries()
	from, err := s.transcripts.Page(before.TranscriptPath, earlier, 1)
	if err != nil || len(from.Turns) != 1 {
		return false
	}
	fork, err := s.transcripts.Page(path, earlier, 1)
	return err == nil && fork.Total >= earlier && len(fork.Turns) == 1 && fork.Turns[0].Role == from.Turns[0].Role && fork.Turns[0].Text == from.Turns[0].Text
}

func answered(result Result) bool { return result.Finished && !result.Failed }

func usageOf(end TurnEnd) *domain.Usage {
	usage := end.Usage
	return &usage
}

// outcome says how a turn leaves its chat. A turn that was answered before its stop arrived was answered.
func outcome(result Result, turnErr, cause error) (State, Failure) {
	switch {
	case turnErr == nil && answered(result):
		return StateIdle, ""
	case errors.Is(cause, errStopped):
		return StateIdle, ""
	case errors.Is(cause, errClosing):
		return StateInterrupted, ""
	case errors.Is(cause, errTimeout):
		return StateFailed, FailureTimeout
	case turnErr != nil || !result.Finished:
		return StateFailed, FailureNoResult
	default:
		return StateFailed, FailureEngine
	}
}

// Stop ends the running turn and waits for its process. A chat without one stays as it is.
func (s *Service) Stop(ctx context.Context, owner, id string) (Chat, error) {
	if _, err := s.repository.Get(ctx, owner, id); err != nil {
		return Chat{}, err
	}
	s.mu.Lock()
	turn := s.turns[id]
	s.mu.Unlock()
	if turn != nil {
		turn.cancel(errStopped)
		select {
		case <-turn.free:
		case <-ctx.Done():
			return Chat{}, ctx.Err()
		}
	}
	return s.Get(ctx, owner, id)
}
