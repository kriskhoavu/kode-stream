package server

import (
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
	tasks    chat.Tasks
	toolsURL string
}

func newChatService(w chatWiring) (*chat.Service, error) {
	executable, err := os.Executable()
	if err != nil {
		return nil, err
	}
	return chat.New(chat.Dependencies{
		Repository:  w.state.Chats,
		Engine:      chatclaude.New(ai.ClaudeToolCallText, executable),
		Transcripts: chatTranscripts{},
		Workspaces:  chatWorkspaces{w.state.Workspaces},
		Library:     w.library,
		Tasks:       w.tasks,
		ToolsURL:    w.toolsURL,
		Settings: func() (chat.EngineSettings, error) {
			engine, err := w.sessions.ChatEngine()
			return chat.EngineSettings{Executable: engine.Executable, Env: engine.Env, Model: engine.Model, TurnsTogether: engine.TurnsTogether}, err
		},
		Root: filepath.Join(w.paths.Dir, "chats"),
	}), nil
}

// chatTranscripts reads a chat's text with the reader that feeds a harness agent's Conversation tab.
type chatTranscripts struct{}

func (chatTranscripts) Path(dir, conversation string) (string, error) {
	return ai.ClaudeTranscriptPath(dir, conversation)
}

func (chatTranscripts) Page(path string, before, limit int) (chat.Page, error) {
	page, err := ai.ReadClaudeTranscriptPage(path, before, limit)
	return chat.Page{Turns: transcriptTurns(page.Turns), Before: page.Before, Total: page.Total}, err
}
