package chat

import (
	"context"
	"time"

	"kode-stream/internal/harness/domain"
)

// Repository keeps the safe record of each chat. Every call but Interrupt and TranscriptPaths names the owner, and a
// chat of another person answers ErrNotFound.
type Repository interface {
	Create(ctx context.Context, chat Chat) error
	// List returns the owner's chats, the last active first.
	List(ctx context.Context, owner string) ([]Chat, error)
	// Get returns a chat whose link holds the workspace's id and who linked it, and no name.
	Get(ctx context.Context, owner, id string) (Chat, error)
	Rename(ctx context.Context, owner, id, title string) error
	StartTurn(ctx context.Context, owner, id string, start TurnStart) error
	EndTurn(ctx context.Context, owner, id string, end TurnEnd) error
	// Link sets or removes the chat's link and records one event with it. It returns that event and the workspace the chat
	// had before. A chat that leaves a workspace leaves its level, its allowed tools and its item key there. A change that
	// changes nothing returns no event. The agent's change on a linked chat answers ErrLinked.
	Link(ctx context.Context, owner, id string, change LinkChange) (*TimelineEvent, string, error)
	// Timeline lists the chat's events, the oldest first.
	Timeline(ctx context.Context, owner, id string) ([]TimelineEvent, error)
	// AddTask records a task that the chat created. It returns no event for a task that the chat has.
	AddTask(ctx context.Context, owner, id string, added TaskAdded) (*TimelineEvent, error)
	// TaskIDs lists the tasks that each chat of the owner created, the oldest first.
	TaskIDs(ctx context.Context, owner string) (map[string][]string, error)
	// TaskChat returns the id of the owner's chat that created a task.
	TaskChat(ctx context.Context, owner, taskID string) (string, error)
	// Delete removes the chat, its events and its notes.
	Delete(ctx context.Context, owner, id string) error
	// Notes lists a chat's notes in the order they were set.
	Notes(ctx context.Context, id string) ([]Note, error)
	// SetNotes replaces a chat's notes.
	SetNotes(ctx context.Context, id string, notes []Note) error
	// Interrupt moves every answering chat to interrupted and returns how many it moved.
	Interrupt(ctx context.Context) (int, error)
	// TranscriptPaths lists the transcript of every chat.
	TranscriptPaths(ctx context.Context) ([]string, error)
	// SetLevel sets what the chat may do, and forgets the tools that the person allowed for the whole chat.
	SetLevel(ctx context.Context, owner, id string, level Level) error
	// AllowTool keeps a tool that the person allowed for the whole chat.
	AllowTool(ctx context.Context, owner, id, tool string) error
}

type TurnStart struct {
	// Title names a chat that has no title.
	Title          string
	Conversation   string
	TranscriptPath string
	WorkDir        string
	At             time.Time
}

type TurnEnd struct {
	State   State
	Failure Failure
	// Recorded says that the transcript holds the turn, so the turn counts.
	Recorded            bool
	Usage               domain.Usage
	ConversationCostUSD float64
	At                  time.Time
}

// Engine answers one message with one process.
type Engine interface {
	ID() string
	// Turn returns when the process ended. It ends the process when ctx is done. emit never blocks.
	Turn(ctx context.Context, invocation Invocation, emit func(Event)) (Result, error)
}

// Invocation is what one turn passes to the engine.
type Invocation struct {
	Settings EngineSettings
	// Dir is the chat's own directory.
	Dir string
	// WorkDir is the checkout that the turn runs in. Empty runs it in Dir. See Directory.
	WorkDir string
	Level   Level
	// AllowedTools holds what the person allowed for the whole chat, as Question.Allowance named it.
	AllowedTools []string
	// Ask opens a question to the person and returns the function that waits for the answer. The engine calls Ask in the
	// order of its events. The wait ends without an answer when its context does.
	Ask          func(Question) func(context.Context) Answer
	Conversation string
	// Resume continues Conversation. Otherwise the turn starts it.
	Resume bool
	// ForkOf is the conversation whose history Conversation starts with: a Claude session, or the chat's own conversation
	// from another directory. It is empty on a turn that resumes. The engine reads that conversation and never adds to it.
	ForkOf  string
	Brief   string
	Message string
	// Workspace is the directory of the linked workspace, which the turn may read. It is empty without one.
	Workspace string
	// Tools is nil when the engine cannot reach the chat tools.
	Tools *ToolServer
}

// Directory is where the process runs. The engine files the conversation under it.
func (i Invocation) Directory() string {
	if i.WorkDir != "" {
		return i.WorkDir
	}
	return i.Dir
}

type Result struct {
	// Finished says that the engine reported the end of the turn.
	Finished bool
	Failed   bool
	// Error is the engine's own words for a turn that failed. It may quote the conversation, so it is never stored.
	Error string
	// UnknownConversation says that the engine did not find the conversation to resume, so nothing ran.
	UnknownConversation bool
	// Usage holds the tokens of this turn.
	Usage domain.Usage
	// ConversationCostUSD is the cost of the whole conversation so far. That of a fork holds the cost of its origin.
	ConversationCostUSD float64
	// TurnCostUSD is the cost of this turn alone.
	TurnCostUSD float64
}

// EngineSettings is what the AI settings say about the engine of a chat.
type EngineSettings struct {
	Executable string
	// Env holds the variables of the provider profile. Empty keeps the CLI's own sign-in.
	Env   map[string]string
	Model string
	// TurnsTogether bounds the turns that run at the same time, over all chats.
	TurnsTogether int
}

// Transcripts reads the engine's transcript files.
type Transcripts interface {
	// Path is where the engine keeps the transcript of a conversation.
	Path(dir, conversation string) (string, error)
	// Page reads the entries before a cursor, or the last ones when before is 0.
	Page(path string, before, limit int) (Page, error)
}

// Page is a part of a chat's text, in order.
type Page struct {
	Turns []domain.TranscriptTurn `json:"turns"`
	// Before is the cursor of the entries older than these, or 0 when none is older.
	Before int `json:"before"`
	// Total counts every entry of the transcript.
	Total int `json:"-"`
}
