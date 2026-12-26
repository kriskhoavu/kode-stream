package server

import (
	"kode-stream/internal/ai"
	"kode-stream/internal/chat"
)

// chatSessions puts the chats of cards in the list of agent sessions, and opens a chat's conversation in a terminal.
type chatSessions struct{ sessions *ai.Service }

func (c chatSessions) Keep(card chat.CardSession) error {
	return c.sessions.KeepChatSession(ai.ChatSession{ChatID: card.ChatID, WorkspaceID: card.WorkspaceID, ItemKey: card.ItemKey, State: chatRecordStates[card.State]})
}

// A chat that waits for its next message has no process, so its record has ended.
var chatRecordStates = map[chat.State]string{
	chat.StateAnswering:   ai.StateRunning,
	chat.StateAsking:      ai.StateRunning,
	chat.StateIdle:        ai.StateExited,
	chat.StateInterrupted: ai.StateInterrupted,
	chat.StateFailed:      ai.StateFailed,
}

func (c chatSessions) Drop(chatID string) error { return c.sessions.DropChatSession(chatID) }

func (c chatSessions) Terminal(conversation string) string {
	return c.sessions.LiveTerminalOf(conversation)
}

func (c chatSessions) Open(terminal chat.Terminal) (string, error) {
	return c.sessions.OpenChatTerminal(ai.ChatTerminal(terminal))
}
