package server

import (
	"context"
	"errors"
	"os"
	"path/filepath"

	"kode-stream/internal/ai"
	"kode-stream/internal/chat"
	chatclaude "kode-stream/internal/chat/adapters/claudecode"
	"kode-stream/internal/storage"
	"kode-stream/internal/system"
)

type chatWiring struct {
	paths    system.Paths
	state    *storage.AppOwnedState
	sessions *ai.Service
	library  chatLibrary
	claude   chat.ClaudeSessions
	tasks    chat.Tasks
	toolsURL string
	// mayEdit says that the AI capability is on. It gates a chat's work on a checkout as it gates a terminal session.
	mayEdit bool
}

func newChatService(w chatWiring) (*chat.Service, error) {
	executable, err := os.Executable()
	if err != nil {
		return nil, err
	}
	return chat.New(chat.Dependencies{
		Repository:     w.state.Chats,
		Engine:         chatclaude.New(ai.ClaudeToolCallText, executable),
		Transcripts:    chatTranscripts{},
		Workspaces:     chatWorkspaces{w.state.Workspaces},
		Library:        w.library,
		ClaudeSessions: w.claude,
		Tasks:          w.tasks,
		ToolsURL:       w.toolsURL,
		Sessions:       chatSessions{w.sessions},
		Settings: func() (chat.EngineSettings, error) {
			engine, err := w.sessions.ChatEngine()
			return chat.EngineSettings{Executable: engine.Executable, Env: engine.Env, Model: engine.Model, TurnsTogether: engine.TurnsTogether}, err
		},
		Root:    chatsDir(w.paths),
		MayEdit: w.mayEdit,
	}), nil
}

// chatTranscripts reads a chat's text with the reader that feeds a harness agent's Conversation tab.
type chatTranscripts struct{}

func (chatTranscripts) Path(dir, conversation string) (string, error) {
	return ai.ClaudeTranscriptPath(dir, conversation)
}

func (chatTranscripts) Page(path string, before, limit int) (chat.Page, error) {
	page, err := ai.ReadClaudeTranscriptPage(path, before, limit)
	return chatPage(page), err
}

func chatPage(page ai.ClaudeTranscriptPage) chat.Page {
	return chat.Page{Turns: transcriptTurns(page.Turns), Before: page.Before, Total: page.Total}
}

// chatClaudeSessions shows the chats the person's own Claude Code conversations.
type chatClaudeSessions struct{ reader *ai.ClaudeSessions }

func (c chatClaudeSessions) List(ctx context.Context) ([]chat.ClaudeSession, error) {
	found, err := c.reader.List(ctx)
	if err != nil {
		return nil, err
	}
	sessions := make([]chat.ClaudeSession, 0, len(found))
	for _, session := range found {
		source := chat.SourceCLI
		if session.Entrypoint == ai.ClaudeDesktopEntrypoint {
			source = chat.SourceDesktop
		}
		sessions = append(sessions, chat.ClaudeSession{ID: session.ID, Title: session.Title, Source: source, Directory: session.Directory, ParentID: session.ParentID, State: string(session.State), Messages: session.Messages, UpdatedAt: session.UpdatedAt})
	}
	return sessions, nil
}

func (c chatClaudeSessions) Page(ctx context.Context, id string, before, limit int) (chat.Page, error) {
	page, err := c.reader.Page(ctx, id, before, limit)
	if errors.Is(err, ai.ErrNotFound) {
		return chat.Page{}, chat.ErrNoClaudeSession
	}
	return chatPage(page), err
}

// chatsDir holds one directory for each chat. The turns of a chat that only reads run in it.
func chatsDir(paths system.Paths) string {
	return filepath.Join(paths.Dir, "chats")
}

// newChatClaudeSessions leaves out what Kode Stream runs itself: its chats, also those on a checkout, and the harness's
// worktrees.
// The rest of the data directory holds clones of workspaces, where a person has sessions of their own.
func newChatClaudeSessions(records ai.SessionRecordRepository, chats func(context.Context) ([]string, error), paths system.Paths, worktrees string) chatClaudeSessions {
	return chatClaudeSessions{ai.NewClaudeSessions(records, chatsDir(paths), worktrees).LeaveOutChats(chats)}
}
