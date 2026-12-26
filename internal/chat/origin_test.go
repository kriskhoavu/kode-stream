package chat_test

import (
	"context"
	"errors"
	"math"
	"os"
	"path/filepath"
	"testing"

	"kode-stream/internal/chat"
)

const session = "11111111-1111-4111-8111-111111111111"

type fakeClaudeSessions struct{ sessions []chat.ClaudeSession }

func (f *fakeClaudeSessions) List(context.Context) ([]chat.ClaudeSession, error) {
	return append([]chat.ClaudeSession{}, f.sessions...), nil
}

func (f *fakeClaudeSessions) Page(context.Context, string, int, int) (chat.Page, error) {
	return chat.Page{}, nil
}

func (f *fixture) continued(directory string) chat.Chat {
	f.t.Helper()
	f.claude.sessions = []chat.ClaudeSession{{ID: session, Title: "Cart work", Source: chat.SourceDesktop, Directory: directory}}
	created, err := f.service.Continue(context.Background(), owner, session, chat.NewChat{})
	if err != nil {
		f.t.Fatal(err)
	}
	return created
}

func (f *fixture) last() chat.Invocation {
	calls := f.engine.invocations()
	return calls[len(calls)-1]
}

func near(a, b float64) bool { return math.Abs(a-b) < 1e-9 }

func TestContinueMakesAChatWithTheTitleTheOriginAndTheLink(t *testing.T) {
	f := newFixture(t)
	hosted := f.spaces["shop"]
	hosted.Hosted = true
	f.spaces["shop"] = hosted
	created := f.continued(f.spaces["docs"].Path)
	if created.Title != "Cart work" || created.State != chat.StateIdle || created.Turns != 0 || created.Origin == nil || *created.Origin != (chat.Origin{Conversation: session, Source: chat.SourceDesktop}) {
		t.Fatalf("chat = %+v", created)
	}
	if created.Workspace == nil || *created.Workspace != (chat.Link{WorkspaceID: "docs", Name: "DOCS", By: chat.ActorPerson}) {
		t.Fatalf("link = %+v", created.Workspace)
	}
	for _, directory := range []string{hosted.Path, f.dir, ""} {
		if free := f.continued(directory); free.Workspace != nil || free.ID == created.ID {
			t.Errorf("a session in %q made %+v", directory, free)
		}
	}
	if _, err := f.service.Continue(context.Background(), owner, "../"+session, chat.NewChat{}); !errors.Is(err, chat.ErrNoClaudeSession) {
		t.Fatalf("an id that is not listed: err = %v", err)
	}
	if chats, err := f.service.List(context.Background(), owner); err != nil || len(chats) != 4 || len(f.engine.invocations()) != 0 {
		t.Fatalf("%d chats, %d turns, err = %v", len(chats), len(f.engine.invocations()), err)
	}
}

func TestTheFirstTurnForksAndTheChatCountsItsOwnCost(t *testing.T) {
	f := newFixture(t)
	f.engine.originCost = 40
	id := f.continued("").ID
	f.send(id, "Go on")
	done := f.settled(id)
	first := f.last()
	if first.ForkOf != session || first.Resume || first.Conversation == "" || first.Conversation == session || filepath.Base(first.Dir) != id {
		t.Fatalf("first = %+v", first)
	}
	if done.Title != "Cart work" || done.Turns != 1 || !near(done.Usage.CostUSD, 0.01) || done.Usage.InputTokens != 10 {
		t.Fatalf("after the first turn: %+v", done)
	}
	f.send(id, "And more")
	done = f.settled(id)
	if later := f.last(); later.ForkOf != "" || !later.Resume || later.Conversation != first.Conversation {
		t.Fatalf("later = %+v", later)
	}
	if done.Turns != 2 || !near(done.Usage.CostUSD, 0.02) {
		t.Fatalf("after the second turn: %+v", done)
	}
}

func TestARefusedForkIsTriedAgain(t *testing.T) {
	f := newFixture(t)
	f.engine.originCost, f.engine.refusal = 40, "No conversation found with session ID: "+session
	id := f.continued("").ID
	stream := f.open(id, "")
	f.send(id, "Go on")
	events := f.until(stream, chat.EventEnded)
	failed := f.settled(id)
	if said := events[len(events)-1].Error; said != f.engine.refusal {
		t.Fatalf("the turn says %q", said)
	}
	if failed.State != chat.StateFailed || failed.Failure != chat.FailureEngine || failed.Turns != 0 || failed.TranscriptMissing || len(f.engine.invocations()) != 1 {
		t.Fatalf("chat = %+v after %d calls", failed, len(f.engine.invocations()))
	}
	f.engine.refusal = ""
	f.send(id, "Go on")
	if done := f.settled(id); done.State != chat.StateIdle || done.Turns != 1 || !near(done.Usage.CostUSD, 0.01) || f.last().ForkOf != session {
		t.Fatalf("chat = %+v, call = %+v", done, f.last())
	}
}

func TestACutForkGoesOnAndItsNextTurnCountsNoCostOfTheSession(t *testing.T) {
	f := newFixture(t)
	f.engine.originCost, f.engine.hold = 40, make(chan struct{})
	id := f.continued("").ID
	stream := f.open(id, "")
	f.send(id, "Go on")
	f.until(stream, chat.EventText)
	if stopped, err := f.service.Stop(context.Background(), owner, id); err != nil || stopped.State != chat.StateIdle || stopped.Usage.CostUSD != 0 {
		t.Fatalf("stopped = %+v, err = %v", stopped, err)
	}
	close(f.engine.hold)
	f.send(id, "Once more")
	if done := f.settled(id); !near(done.Usage.CostUSD, 0.01) || !f.last().Resume {
		t.Fatalf("chat = %+v, call = %+v", done, f.last())
	}
}

func TestAForkThatLostItsTextStartsEmpty(t *testing.T) {
	f := newFixture(t)
	f.engine.originCost = 40
	id := f.continued("").ID
	f.send(id, "Go on")
	f.settled(id)
	path, _ := f.engine.transcripts.Path(f.last().Dir, f.last().Conversation)
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	f.engine.originCost = 0
	f.send(id, "Anyone?")
	if done := f.settled(id); f.last().ForkOf != "" || f.last().Resume || !near(done.Usage.CostUSD, 0.02) {
		t.Fatalf("chat = %+v, call = %+v", done, f.last())
	}
}
