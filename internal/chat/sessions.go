package chat

import (
	"context"
	"errors"
	"fmt"
	"log"
)

// Sessions is Kode Stream's list of agent sessions and its terminals.
type Sessions interface {
	// Keep writes the session record of a chat that belongs to a card.
	Keep(CardSession) error
	// Drop removes the record of a chat that was deleted or left its card.
	Drop(chatID string) error
	// Terminal returns the id of the live terminal that holds a conversation, or nothing.
	Terminal(conversation string) string
	// Open resumes a conversation in a terminal and returns the terminal's id.
	Open(Terminal) (string, error)
}

// CardSession is a chat that belongs to a card.
type CardSession struct {
	ChatID, WorkspaceID, ItemKey string
	State                        State
}

// Terminal is a chat's conversation that a person takes on in a terminal.
type Terminal struct {
	Conversation, WorkspaceID, ItemKey string
	// Dir is the checkout that the conversation runs in.
	Dir string
}

var (
	// ErrTerminalOpen refuses a turn while a terminal holds the conversation: one of the two would lose its messages.
	ErrTerminalOpen = errors.New("this conversation is open in a terminal")
	// ErrNotOnCheckout refuses a terminal for a conversation that did not run on the checkout.
	ErrNotOnCheckout = errors.New("this conversation does not run on the checkout yet")
)

// keepRecord tells the lists of sessions what a chat of a card does. A list that is behind must not stop a turn.
func (s *Service) keepRecord(chat Chat) {
	if s.sessions == nil || chat.ItemKey == "" || chat.Workspace == nil {
		return
	}
	if err := s.sessions.Keep(CardSession{ChatID: chat.ID, WorkspaceID: chat.Workspace.WorkspaceID, ItemKey: chat.ItemKey, State: chat.State}); err != nil {
		log.Printf("chat %s: keeping its session record: %v", chat.ID, err)
	}
}

// record reads the chat and tells the list of sessions how it stands. A change of the link waits meanwhile, so the record
// that it drops is not written back.
func (s *Service) record(ctx context.Context, owner, id string) (Chat, error) {
	s.linking.Lock()
	defer s.linking.Unlock()
	chat, err := s.Get(ctx, owner, id)
	if err == nil {
		s.keepRecord(chat)
	}
	return chat, err
}

func (s *Service) dropRecord(id string) {
	if s.sessions == nil {
		return
	}
	if err := s.sessions.Drop(id); err != nil {
		log.Printf("chat %s: removing its session record: %v", id, err)
	}
}

// checkTerminal refuses to go on with a conversation that a terminal holds.
func (s *Service) checkTerminal(chat Chat) error {
	if s.sessions != nil && chat.Conversation != "" && s.sessions.Terminal(chat.Conversation) != "" {
		return ErrTerminalOpen
	}
	return nil
}

// withTerminal shows whether a terminal holds the conversation, and whether one can take it on.
func (s *Service) withTerminal(chat Chat) Chat {
	if s.sessions == nil || !s.mayEdit {
		return chat
	}
	chat.OnCheckout = chat.WorkDir != "" && chat.Workspace != nil && exists(chat.TranscriptPath)
	if chat.Conversation != "" {
		chat.Terminal = s.sessions.Terminal(chat.Conversation)
	}
	return chat
}

// OpenTerminal resumes the chat's conversation in a terminal on the checkout. The chat takes no message until that
// terminal ends.
func (s *Service) OpenTerminal(ctx context.Context, owner, id string) (Chat, error) {
	if _, err := s.repository.Get(ctx, owner, id); err != nil {
		return Chat{}, err
	}
	if s.sessions == nil || !s.mayEdit {
		return Chat{}, ErrMayNotEdit
	}
	hold, err := s.holdIdle(id)
	if err != nil {
		return Chat{}, err
	}
	err = s.openTerminal(ctx, owner, id)
	s.release(id, hold)
	if err != nil {
		return Chat{}, err
	}
	return s.Get(ctx, owner, id)
}

func (s *Service) openTerminal(ctx context.Context, owner, id string) error {
	chat, err := s.repository.Get(ctx, owner, id)
	if err != nil {
		return err
	}
	if err := s.checkTerminal(chat); err != nil {
		return err
	}
	workspace, linked, err := s.linkedWorkspace(ctx, chat)
	if err != nil {
		return err
	}
	// The conversation runs in the directory that it has now, and the chat may have moved to another workspace since.
	if !linked || chat.WorkDir == "" || chat.WorkDir != realPath(workspace.Path) || !exists(chat.TranscriptPath) {
		return ErrNotOnCheckout
	}
	if _, err := s.sessions.Open(Terminal{Conversation: chat.Conversation, WorkspaceID: workspace.ID, ItemKey: chat.ItemKey, Dir: chat.WorkDir}); err != nil {
		return fmt.Errorf("%w: %w", ErrEngineUnavailable, err)
	}
	return nil
}

// holdIdle takes the place of a chat whose turn does not run, so no message starts one.
func (s *Service) holdIdle(id string) (*liveTurn, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	switch {
	case s.closing:
		return nil, fmt.Errorf("%w: %w", ErrEngineUnavailable, errClosing)
	case s.turns[id] != nil:
		return nil, ErrTurnRunning
	}
	hold := newLiveTurn(s.now)
	s.turns[id] = hold
	return hold, nil
}
