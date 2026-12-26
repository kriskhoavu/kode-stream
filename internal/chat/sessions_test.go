package chat_test

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"kode-stream/internal/chat"
)

// fakeSessions notes what the chats tell the list of sessions. Its terminals start no process.
type fakeSessions struct {
	mu        sync.Mutex
	kept      []string
	terminals map[string]string
	opened    []chat.Terminal
	refusal   error
	// keeping runs before a record is written.
	keeping func()
}

func (f *fakeSessions) Keep(card chat.CardSession) error {
	if f.keeping != nil {
		f.keeping()
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.kept = append(f.kept, fmt.Sprintf("%s %s %s", card.WorkspaceID, card.ItemKey, card.State))
	return f.refusal
}

func (f *fakeSessions) Drop(string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.kept = append(f.kept, "dropped")
	return nil
}

func (f *fakeSessions) Terminal(conversation string) string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.terminals[conversation]
}

func (f *fakeSessions) Open(terminal chat.Terminal) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.refusal != nil {
		return "", f.refusal
	}
	f.opened = append(f.opened, terminal)
	f.terminals[terminal.Conversation] = "embedded-1"
	return "embedded-1", nil
}

func (f *fakeSessions) close(conversation string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.terminals, conversation)
}

func (f *fakeSessions) told() string {
	f.mu.Lock()
	defer f.mu.Unlock()
	told := strings.Join(f.kept, ", ")
	f.kept = nil
	return told
}

func sessionFixture(t *testing.T) (*fixture, *fakeSessions) {
	f := newFixture(t)
	f.sessions = &fakeSessions{terminals: map[string]string{}}
	f.service = f.server(true)
	return f, f.sessions
}

func (f *fixture) onCard(key string) string {
	f.t.Helper()
	created, err := f.service.Create(context.Background(), owner, chat.NewChat{WorkspaceID: "docs", Level: chat.LevelAsk, ItemKey: key})
	if err != nil {
		f.t.Fatal(err)
	}
	return created.ID
}

func TestAChatOfACardIsKeptInTheListOfSessions(t *testing.T) {
	f, sessions := sessionFixture(t)
	id := f.onCard("KS-1")
	if told := sessions.told(); told != "" {
		t.Fatalf("a chat without a turn told %q", told)
	}
	f.turnOf(id)
	if told := sessions.told(); told != "docs KS-1 answering, docs KS-1 idle" {
		t.Fatalf("told %q", told)
	}
	f.engine.failure = "it broke"
	f.turnOf(id)
	f.engine.failure = ""
	if told := sessions.told(); told != "docs KS-1 answering, docs KS-1 failed" {
		t.Fatalf("told %q", told)
	}
	// A list that cannot be written does not stop a turn.
	sessions.refusal = errors.New("the database is locked")
	f.turnOf(id)
	sessions.refusal = nil
	sessions.told()

	// The key goes with the workspace, and the record with the key.
	f.link(id, "shop")
	if told := sessions.told(); told != "dropped" {
		t.Fatalf("told %q", told)
	}
	f.turnOf(id)
	if told := sessions.told(); told != "" {
		t.Fatalf("a chat without a card told %q", told)
	}

	deleted := f.onCard("KS-2")
	f.turnOf(deleted)
	sessions.told()
	if err := f.service.Delete(context.Background(), owner, deleted); err != nil {
		t.Fatal(err)
	}
	if told := sessions.told(); told != "dropped" {
		t.Fatalf("told %q", told)
	}
}

func TestALinkRemovedWhileATurnStartsLeavesNoRecord(t *testing.T) {
	f, sessions := sessionFixture(t)
	id := f.onCard("KS-1")
	f.engine.hold = make(chan struct{})
	unlinked := make(chan error, 1)
	var once sync.Once
	sessions.keeping = func() {
		once.Do(func() {
			go func() {
				_, err := f.service.Update(context.Background(), owner, id, chat.Change{WorkspaceID: text("")})
				unlinked <- err
			}()
			// Long enough for the change to drop the record, when nothing holds it back.
			time.Sleep(100 * time.Millisecond)
		})
	}
	f.send(id, "Go")
	if err := <-unlinked; err != nil {
		t.Fatal(err)
	}
	f.settled(id)
	if told := sessions.told(); !strings.HasSuffix(told, "dropped") {
		t.Fatalf("told %q, so the card shows a chat that left it", told)
	}
}

func TestAChatAndItsTerminalTakeTurns(t *testing.T) {
	f, sessions := sessionFixture(t)
	ctx := context.Background()
	id := f.onCard("KS-1")
	if _, err := f.service.OpenTerminal(ctx, owner, id); !errors.Is(err, chat.ErrNotOnCheckout) {
		t.Fatalf("a chat without a turn: %v", err)
	}
	conversation := f.turnOf(id).Conversation
	if found, _ := f.service.Get(ctx, owner, id); !found.OnCheckout || found.Terminal != "" {
		t.Fatalf("chat = %+v", found)
	}
	sessions.refusal = errors.New("no Claude")
	if _, err := f.service.OpenTerminal(ctx, owner, id); !errors.Is(err, chat.ErrEngineUnavailable) {
		t.Fatalf("a terminal that does not start: %v", err)
	}
	sessions.refusal = nil
	opened, err := f.service.OpenTerminal(ctx, owner, id)
	if err != nil || opened.Terminal != "embedded-1" {
		t.Fatalf("chat = %+v, err = %v", opened, err)
	}
	if want := (chat.Terminal{Conversation: conversation, WorkspaceID: "docs", ItemKey: "KS-1", Dir: f.checkout("docs")}); len(sessions.opened) != 1 || sessions.opened[0] != want {
		t.Fatalf("opened = %+v, want %+v", sessions.opened, want)
	}
	if listed, _ := f.service.List(ctx, owner); listed[0].Terminal != "embedded-1" {
		t.Fatalf("chats = %+v", listed)
	}

	calls := len(f.engine.invocations())
	if _, err := f.service.Send(ctx, owner, id, "Go"); !errors.Is(err, chat.ErrTerminalOpen) {
		t.Fatalf("a message: %v", err)
	}
	if _, err := f.service.OpenTerminal(ctx, owner, id); !errors.Is(err, chat.ErrTerminalOpen) {
		t.Fatalf("a second terminal: %v", err)
	}
	if err := f.service.Delete(ctx, owner, id); !errors.Is(err, chat.ErrTerminalOpen) {
		t.Fatalf("a delete: %v", err)
	}
	if kept, _ := f.repository.Get(ctx, owner, id); len(f.engine.invocations()) != calls || kept.State != chat.StateIdle {
		t.Fatalf("a refused turn ran: %+v", kept)
	} else if _, err := os.Stat(kept.TranscriptPath); err != nil {
		t.Fatalf("a refused delete removed the transcript: %v", err)
	}

	sessions.close(conversation)
	if later := f.turnOf(id); !later.Resume || later.Conversation != conversation {
		t.Fatalf("later = %+v", later)
	}
}

func TestATerminalNeedsAConversationOnTheCheckoutAndNoTurn(t *testing.T) {
	f, sessions := sessionFixture(t)
	ctx := context.Background()
	reads := f.create()
	f.link(reads, "docs")
	f.turnOf(reads)
	if found, _ := f.service.Get(ctx, owner, reads); found.OnCheckout {
		t.Fatalf("chat = %+v", found)
	}
	if _, err := f.service.OpenTerminal(ctx, owner, reads); !errors.Is(err, chat.ErrNotOnCheckout) {
		t.Errorf("a chat in its own directory: %v", err)
	}
	moved := f.at(chat.LevelAsk)
	f.turnOf(moved)
	f.link(moved, "shop")
	if _, err := f.service.OpenTerminal(ctx, owner, moved); !errors.Is(err, chat.ErrNotOnCheckout) {
		t.Errorf("a chat that left for another workspace: %v", err)
	}
	if _, err := f.server(false).OpenTerminal(ctx, owner, moved); !errors.Is(err, chat.ErrMayNotEdit) {
		t.Errorf("a server without the capability: %v", err)
	}
	if _, err := f.service.OpenTerminal(ctx, "someone else", moved); !errors.Is(err, chat.ErrNotFound) {
		t.Errorf("someone else's chat: %v", err)
	}
	busy := f.at(chat.LevelAsk)
	f.turnOf(busy)
	f.engine.hold = make(chan struct{})
	f.running(busy)
	if _, err := f.service.OpenTerminal(ctx, owner, busy); !errors.Is(err, chat.ErrTurnRunning) {
		t.Errorf("a chat that answers: %v", err)
	}
	if len(sessions.opened) != 0 {
		t.Errorf("opened = %+v", sessions.opened)
	}
	closed := f.server(true)
	closed.Close(time.Second)
	if _, err := closed.OpenTerminal(ctx, owner, moved); !errors.Is(err, chat.ErrEngineUnavailable) {
		t.Errorf("a server that stops: %v", err)
	}
}
