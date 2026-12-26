package chat

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Level is what a chat may do on the checkout of its workspace.
type Level string

const (
	// LevelRead reads and changes nothing.
	LevelRead Level = "read"
	// LevelAsk asks the person before each edit, and before each command that the engine does not hold for harmless.
	LevelAsk Level = "ask"
	// LevelEdit edits the checkout's files, and asks before the other commands.
	LevelEdit Level = "edit"
	// LevelPlan proposes and changes nothing.
	LevelPlan Level = "plan"
)

var (
	// ErrMayNotEdit refuses a level above read on a server whose AI capability is off.
	ErrMayNotEdit = errors.New("a chat only reads on this server")
	// ErrNoCheckout refuses a level above read while the workspace's directory is missing.
	ErrNoCheckout = errors.New("the directory of this workspace is missing on this computer")
)

// AboveRead says that a turn at this level runs in the checkout. A turn without a level reads.
func (l Level) AboveRead() bool { return l != "" && l != LevelRead }

// changes says that the person may allow a change at this level.
func (l Level) changes() bool { return l == LevelAsk || l == LevelEdit }

func (l Level) valid() bool {
	return l == LevelRead || l == LevelAsk || l == LevelEdit || l == LevelPlan
}

// NewChat is what a person may choose for a new chat. The zero value is an empty chat that reads.
type NewChat struct {
	WorkspaceID string
	Level       Level
	ItemKey     string
}

func (n NewChat) check() (NewChat, error) {
	if n.Level == "" {
		n.Level = LevelRead
	}
	if !n.Level.valid() {
		return n, errUnknownLevel
	}
	if n.ItemKey = strings.TrimSpace(n.ItemKey); n.ItemKey == "" {
		return n, nil
	}
	if utf8.RuneCountInString(n.ItemKey) > MaxItemKey || strings.ContainsFunc(n.ItemKey, unicode.IsControl) {
		return n, InvalidError{fmt.Sprintf("an item key is one line of at most %d characters", MaxItemKey)}
	}
	if n.WorkspaceID == "" {
		return n, InvalidError{"an item key needs the workspace of the item"}
	}
	return n, nil
}

var errUnknownLevel = InvalidError{"level must be read, ask, edit or plan"}

// SetLevel changes what the chat's next turns may do. It takes back what the person allowed for the whole chat, so a
// level means the same each time it is chosen.
func (s *Service) SetLevel(ctx context.Context, owner, id string, level Level) (Chat, error) {
	if !level.valid() {
		return Chat{}, errUnknownLevel
	}
	if err := s.setLevel(ctx, owner, id, level); err != nil {
		return Chat{}, err
	}
	return s.Get(ctx, owner, id)
}

func (s *Service) setLevel(ctx context.Context, owner, id string, level Level) error {
	// A turn that starts now reads the level after this change, as it does the link.
	s.linking.Lock()
	defer s.linking.Unlock()
	chat, err := s.repository.Get(ctx, owner, id)
	if err != nil {
		return err
	}
	s.mu.Lock()
	running := s.turns[id] != nil
	s.mu.Unlock()
	if running {
		return ErrTurnRunning
	}
	if level.AboveRead() {
		workspaceID := ""
		if chat.Workspace != nil {
			workspaceID = chat.Workspace.WorkspaceID
		}
		if err := s.checkCheckout(ctx, workspaceID); err != nil {
			return err
		}
	}
	return s.repository.SetLevel(ctx, owner, id, level)
}

// checkCheckout says why a chat of this workspace may not work on its checkout.
func (s *Service) checkCheckout(ctx context.Context, workspaceID string) error {
	if !s.mayEdit {
		return ErrMayNotEdit
	}
	if workspaceID == "" {
		return ErrNotLinked
	}
	workspace, found, err := s.workspaces.Get(ctx, workspaceID)
	switch {
	case err != nil:
		return err
	case !found:
		return ErrNotLinked
	case workspace.Hosted:
		return ErrHosted
	case !isDirectory(workspace.Path):
		return ErrNoCheckout
	}
	return nil
}

// withLevel shows the level that a turn would get. A server whose AI capability was turned off, and a chat whose
// workspace is gone, only read.
func (s *Service) withLevel(chat Chat) Chat {
	if !s.mayEdit || chat.Workspace == nil {
		chat.Level = LevelRead
	}
	return chat
}

// place says what a turn may do and where it runs. A conversation stays in the checkout it runs in when the chat goes
// back to reading, and leaves it with the workspace.
func (s *Service) place(chat Chat, workspace Workspace, files bool) (Level, string) {
	if !files {
		return LevelRead, ""
	}
	checkout := realPath(workspace.Path)
	if s.mayEdit && chat.Level.AboveRead() {
		return chat.Level, checkout
	}
	if chat.WorkDir == checkout {
		return LevelRead, checkout
	}
	return LevelRead, ""
}
