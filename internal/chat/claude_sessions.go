package chat

import (
	"context"
	"errors"
	"path/filepath"
	"slices"
	"time"

	"kode-stream/internal/harness/domain"
)

// ErrNoClaudeSession answers every id that the list of Claude sessions does not hold.
var ErrNoClaudeSession = errors.New("no Claude session has this id")

// ClaudeSource is where a Claude session ran.
type ClaudeSource string

const (
	SourceDesktop ClaudeSource = "desktop"
	SourceCLI     ClaudeSource = "cli"
)

// ClaudeSession is a Claude Code conversation that Kode Stream did not start. Kode Stream reads it and stores nothing
// about it.
type ClaudeSession struct {
	ID        string       `json:"id"`
	Title     string       `json:"title"`
	Source    ClaudeSource `json:"source"`
	Directory string       `json:"directory"`
	// ParentID is the listed session that this one was started from, or empty.
	ParentID string `json:"parentId,omitempty"`
	// Workspace is the local workspace whose path is Directory, or nil.
	Workspace *SessionWorkspace `json:"workspace,omitempty"`
	// State is `working` or `open`, and empty for a session that does not run.
	State     string    `json:"state,omitempty"`
	Messages  int       `json:"messages"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type SessionWorkspace struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// ClaudeSessions reads the sessions from the CLI's files.
type ClaudeSessions interface {
	// List returns the sessions without their workspaces, the last active first.
	List(ctx context.Context) ([]ClaudeSession, error)
	// Page reads the entries before a cursor, or the last ones when before is 0. An id that List does not return answers
	// ErrNoClaudeSession.
	Page(ctx context.Context, id string, before, limit int) (Page, error)
}

// ClaudeSessions lists the person's Claude sessions, each with its workspace.
func (s *Service) ClaudeSessions(ctx context.Context) ([]ClaudeSession, error) {
	if s.claude == nil {
		return []ClaudeSession{}, nil
	}
	sessions, err := s.claude.List(ctx)
	if err != nil {
		return nil, err
	}
	workspaces, err := s.workspaces.List(ctx)
	if err != nil {
		return nil, err
	}
	byPath := map[string]*SessionWorkspace{}
	for _, workspace := range workspaces {
		if !workspace.Hosted && workspace.Path != "" {
			byPath[realPath(workspace.Path)] = &SessionWorkspace{ID: workspace.ID, Name: workspace.Name}
		}
	}
	for i := range sessions {
		if sessions[i].Directory != "" {
			sessions[i].Workspace = byPath[realPath(sessions[i].Directory)]
		}
	}
	return sessions, nil
}

// Continue creates a chat that goes on from a Claude session. The session is not changed: the chat's first turn forks it.
// The chat gets the session's workspace, so asked names none.
func (s *Service) Continue(ctx context.Context, owner, sessionID string, asked NewChat) (Chat, error) {
	if asked.WorkspaceID != "" {
		return Chat{}, InvalidError{"a chat that continues a Claude session gets the workspace of the session"}
	}
	sessions, err := s.ClaudeSessions(ctx)
	if err != nil {
		return Chat{}, err
	}
	at := slices.IndexFunc(sessions, func(session ClaudeSession) bool { return session.ID == sessionID })
	if at < 0 {
		return Chat{}, ErrNoClaudeSession
	}
	session := sessions[at]
	if session.Workspace != nil {
		asked.WorkspaceID = session.Workspace.ID
	}
	if asked, err = asked.check(); err != nil {
		return Chat{}, err
	}
	return s.create(ctx, owner, asked, titleFrom(session.Title), &Origin{Conversation: session.ID, Source: session.Source})
}

// ClaudeSessionTurns reads a Claude session's text as Turns reads a chat's.
func (s *Service) ClaudeSessionTurns(ctx context.Context, id string, before, limit int) (Page, error) {
	if s.claude == nil {
		return Page{Turns: []domain.TranscriptTurn{}}, ErrNoClaudeSession
	}
	if limit <= 0 || limit > PageLimit {
		limit = PageLimit
	}
	return s.claude.Page(ctx, id, before, limit)
}

// realPath follows links, because Claude Code records the real directory. A directory that is gone keeps its name.
func realPath(path string) string {
	if resolved, err := filepath.EvalSymlinks(path); err == nil {
		return resolved
	}
	return filepath.Clean(path)
}
