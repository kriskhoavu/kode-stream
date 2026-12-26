// Package chat owns the chat: a conversation a person drives, headless, in its own directory. A message starts one
// engine process, and the process ends with the turn. The text stays in the engine's transcript, never in the store.
package chat

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"kode-stream/internal/cliprocess"
	"kode-stream/internal/harness/domain"
)

type State string

const (
	// StateIdle waits for the person.
	StateIdle State = "idle"
	// StateAnswering has a running turn.
	StateAnswering State = "answering"
	// StateAsking has a running turn that waits for the person's answer to a question. Only a live process asks, so the
	// store never holds this state: there the chat is answering.
	StateAsking State = "asking"
	// StateInterrupted had its last turn cut by a server that stopped.
	StateInterrupted State = "interrupted"
	// StateFailed had a last turn without an answer. Failure says why.
	StateFailed State = "failed"
)

// Failure is why a turn failed, as one fixed word. The engine's own words go to the page and are not stored.
type Failure string

const (
	// FailureEngine is a turn whose engine reported an error.
	FailureEngine Failure = "engine_error"
	// FailureNoResult is a turn whose engine ended without a result.
	FailureNoResult Failure = "no_result"
	// FailureTimeout is a turn that ran past the time limit.
	FailureTimeout Failure = "timeout"
)

const (
	// MaxTitle is the length a title is cut at, in characters.
	MaxTitle = 80
	// MaxMessageBytes bounds one message.
	MaxMessageBytes = 256 << 10
	// MaxItemKey bounds the key of a card, in characters.
	MaxItemKey = 200
)

type Chat struct {
	ID     string `json:"id"`
	Owner  string `json:"-"`
	Title  string `json:"title"`
	Engine string `json:"engine"`
	State  State  `json:"state"`
	// Level is what the chat may do on the checkout of its workspace.
	Level Level `json:"level"`
	// AllowedTools holds what the person allowed for the whole chat.
	AllowedTools []string `json:"allowedTools,omitempty"`
	// Question is the oldest open question of a chat that asks.
	Question *Question `json:"question,omitempty"`
	// ItemKey names the card that the chat was started from. It goes with the workspace.
	ItemKey string  `json:"itemKey,omitempty"`
	Failure Failure `json:"failure,omitempty"`
	// OnCheckout says that the conversation runs on the checkout, so a terminal there can take it on.
	OnCheckout bool `json:"onCheckout,omitempty"`
	// Terminal is the id of the live terminal that holds the conversation. The chat takes no message until it ends.
	Terminal string `json:"terminal,omitempty"`
	// Workspace is the chat's link, or nil for a chat in No Workspace.
	Workspace *Link `json:"workspace,omitempty"`
	// Origin is the Claude session that this chat continues, or nil for a chat that started as a chat.
	Origin *Origin `json:"origin,omitempty"`
	// Tasks are the requests this chat created. Only their ids are stored, and the harness says the rest.
	Tasks []ChatTask `json:"tasks,omitempty"`
	// Turns counts the turns that a transcript recorded.
	Turns int `json:"turns"`
	// Usage sums the tokens and the cost of every turn.
	Usage domain.Usage `json:"usage"`
	// TranscriptMissing says that the engine removed the text of this chat. A new message starts a new conversation.
	TranscriptMissing bool      `json:"transcriptMissing"`
	CreatedAt         time.Time `json:"createdAt"`
	UpdatedAt         time.Time `json:"updatedAt"`

	// Conversation is the engine's id of the conversation, empty before the first turn.
	Conversation string `json:"-"`
	// ConversationCostUSD is what Conversation cost so far. The engine reports a conversation's whole cost on each turn,
	// and that of a fork holds the cost of its origin.
	ConversationCostUSD float64 `json:"-"`
	TranscriptPath      string  `json:"-"`
	// WorkDir is the checkout that Conversation runs in, or empty for one that runs in the chat's own directory.
	WorkDir string `json:"-"`
}

// Origin is the Claude session that a chat was forked from. The store keeps these two facts of it and no text.
type Origin struct {
	Conversation string       `json:"session"`
	Source       ClaudeSource `json:"source"`
}

var (
	ErrNotFound = errors.New("chat not found")
	// ErrTurnRunning refuses a message while the chat's turn runs.
	ErrTurnRunning = errors.New("this chat is still answering")
	// ErrTurnLimit refuses a message while as many turns run as the settings allow.
	ErrTurnLimit = errors.New("too many chats are answering")
	// ErrEngineUnavailable is a turn that cannot start: no CLI, or a provider profile that cannot be used.
	ErrEngineUnavailable = errors.New("the chat's engine is unavailable")
)

// InvalidError is a request that the person can correct.
type InvalidError struct{ Message string }

func (e InvalidError) Error() string { return e.Message }

// titleFrom is the first line of a text, cut at MaxTitle.
func titleFrom(text string) string {
	line, _, _ := strings.Cut(strings.TrimSpace(text), "\n")
	return cliprocess.Summary(line, MaxTitle)
}

func checkMessage(message string) (string, error) {
	message = strings.TrimSpace(message)
	if message == "" {
		return "", InvalidError{"a message needs text"}
	}
	if len(message) > MaxMessageBytes {
		return "", InvalidError{fmt.Sprintf("a message holds at most %d KB", MaxMessageBytes>>10)}
	}
	return message, nil
}
