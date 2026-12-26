package chat_test

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"kode-stream/internal/chat"
)

func edit(id string) chat.Question {
	return chat.Question{ID: id, Tool: "Edit", Text: "Edit · notes.md", Input: json.RawMessage(`{"file_path":"notes.md"}`), ToolUseID: "call-" + id, Allowance: "Edit"}
}

func command(id string) chat.Question {
	return chat.Question{ID: id, Tool: "Bash", Text: "Bash · make test", Input: json.RawMessage(`{"command":"make test"}`)}
}

// at creates a chat on docs at a level.
func (f *fixture) at(level chat.Level) string {
	f.t.Helper()
	created, err := f.service.Create(context.Background(), owner, chat.NewChat{WorkspaceID: "docs", Level: level})
	if err != nil || created.Level != level {
		f.t.Fatalf("chat = %+v, err = %v", created, err)
	}
	return created.ID
}

func (f *fixture) answer(id, question string, decision chat.Decision) chat.Chat {
	f.t.Helper()
	answered, err := f.service.AnswerQuestion(context.Background(), owner, id, question, decision)
	if err != nil {
		f.t.Fatal(err)
	}
	return answered
}

func (f *fixture) answers() []chat.Answer {
	f.engine.mu.Lock()
	defer f.engine.mu.Unlock()
	return slices.Clone(f.engine.answers)
}

func last(events []chat.Event) chat.Event { return events[len(events)-1] }

func TestATurnAsksAndGoesOnWithTheAnswer(t *testing.T) {
	f := newFixture(t)
	f.engine.asks = []chat.Question{edit("q1"), command("q2")}
	id := f.at(chat.LevelAsk)
	stream := f.open(id, "")
	f.send(id, "Change it")
	asked := last(f.until(stream, chat.EventQuestion))
	if q := asked.Question; q.ID != "q1" || q.Tool != "Edit" || q.ToolUseID != "call-q1" || !q.AllowChat || time.Until(q.ExpiresAt) < 29*time.Minute || asked.Chat.State != chat.StateAsking {
		t.Fatalf("event = %+v, question = %+v", asked, asked.Question)
	}
	// A page that loads now draws the question from the chat, from the list and from the stream.
	found, err := f.service.Get(context.Background(), owner, id)
	if err != nil || found.State != chat.StateAsking || found.Question == nil || found.Question.ID != "q1" || found.TranscriptMissing {
		t.Fatalf("chat = %+v, err = %v", found, err)
	}
	if listed, _ := f.service.List(context.Background(), owner); listed[0].State != chat.StateAsking || listed[0].Question == nil {
		t.Fatalf("list = %+v", listed)
	}
	if late := f.until(f.open(id, ""), chat.EventQuestion); kinds(late) != "chat started text question" {
		t.Fatalf("a late page got %s", kinds(late))
	}
	if _, err := f.service.Send(context.Background(), owner, id, "More"); !errors.Is(err, chat.ErrTurnRunning) {
		t.Fatalf("a message while asking: %v", err)
	}
	f.answer(id, "q1", chat.DecisionAllow)
	closed := last(f.until(stream, chat.EventAnswered))
	if *closed.Answer != (chat.QuestionAnswer{QuestionID: "q1", Decision: chat.DecisionAllow}) || closed.Chat.State != chat.StateAnswering || closed.Chat.Question != nil {
		t.Fatalf("event = %+v", closed)
	}
	if second := last(f.until(stream, chat.EventQuestion)); second.Question.ID != "q2" || second.Question.AllowChat {
		t.Fatalf("question = %+v", second.Question)
	}
	if _, err := f.service.AnswerQuestion(context.Background(), owner, id, "q1", chat.DecisionDeny); !errors.Is(err, chat.ErrQuestionClosed) {
		t.Fatalf("a second answer: %v", err)
	}
	var invalid chat.InvalidError
	for _, decision := range []chat.Decision{chat.DecisionAllowChat, "maybe", ""} {
		if _, err := f.service.AnswerQuestion(context.Background(), owner, id, "q2", decision); !errors.As(err, &invalid) {
			t.Fatalf("%q for a command: %v", decision, err)
		}
	}
	f.answer(id, "q2", chat.DecisionDeny)
	if done := f.settled(id); done.State != chat.StateIdle || done.Turns != 1 {
		t.Fatalf("chat = %+v", done)
	}
	if got := f.answers(); len(got) != 2 || !got[0].Allow || got[0].ForChat || got[1].Allow || !strings.Contains(got[1].Message, "The person said no") {
		t.Fatalf("answers = %+v", got)
	}
	if _, err := f.service.AnswerQuestion(context.Background(), owner, id, "q2", chat.DecisionAllow); !errors.Is(err, chat.ErrQuestionClosed) {
		t.Fatalf("an answer after the turn: %v", err)
	}
}

func TestAnAllowForTheChatGoesWithEveryLaterTurnUntilALevelIsChosen(t *testing.T) {
	f := newFixture(t)
	f.engine.asks = []chat.Question{edit("q1")}
	id := f.at(chat.LevelAsk)
	stream := f.open(id, "")
	f.send(id, "Change it")
	f.until(stream, chat.EventQuestion)
	f.answer(id, "q1", chat.DecisionAllowChat)
	f.settled(id)
	if got := f.answers(); !got[0].Allow || !got[0].ForChat || f.last().AllowedTools != nil {
		t.Fatalf("answers = %+v, first turn = %+v", got, f.last())
	}
	f.engine.asks = nil
	f.send(id, "Again")
	if done := f.settled(id); !slices.Equal(done.AllowedTools, []string{"Edit"}) || !slices.Equal(f.last().AllowedTools, []string{"Edit"}) {
		t.Fatalf("chat = %+v, later turn = %+v", done, f.last())
	}
	for _, level := range []chat.Level{chat.LevelPlan, chat.LevelAsk} {
		if changed, err := f.service.SetLevel(context.Background(), owner, id, level); err != nil || changed.Level != level || changed.AllowedTools != nil {
			t.Fatalf("chat = %+v, err = %v", changed, err)
		}
	}
	f.send(id, "And now?")
	f.settled(id)
	if f.last().AllowedTools != nil {
		t.Fatalf("turn = %+v", f.last())
	}
}

func TestAQuestionThatNobodyAnswersIsDeniedAndTheTurnGoesOn(t *testing.T) {
	f := newFixture(t)
	f.service.SetLimits(time.Minute, 20*time.Millisecond)
	f.engine.asks = []chat.Question{edit("q1")}
	id := f.at(chat.LevelEdit)
	stream := f.open(id, "")
	f.send(id, "Change it")
	closed := last(f.until(stream, chat.EventAnswered))
	if *closed.Answer != (chat.QuestionAnswer{QuestionID: "q1", Decision: chat.DecisionDeny, TimedOut: true}) {
		t.Fatalf("answer = %+v", closed.Answer)
	}
	if done := f.settled(id); done.State != chat.StateIdle || f.answers()[0].Allow || !strings.Contains(f.answers()[0].Message, "Nobody answered") {
		t.Fatalf("chat = %+v, answers = %+v", done, f.answers())
	}
}

func TestTheTurnsClockStandsStillWhileItAsks(t *testing.T) {
	f := newFixture(t)
	const limit = 400 * time.Millisecond
	f.service.SetLimits(limit, time.Minute)
	f.engine.asks, f.engine.hold = []chat.Question{edit("q1")}, make(chan struct{})
	id := f.at(chat.LevelAsk)
	stream := f.open(id, "")
	f.send(id, "Change it")
	f.until(stream, chat.EventQuestion)
	time.Sleep(limit + limit/2)
	if waiting, _ := f.service.Get(context.Background(), owner, id); waiting.State != chat.StateAsking {
		t.Fatalf("the wait used up the turn's time: %+v", waiting)
	}
	f.answer(id, "q1", chat.DecisionAllow)
	if done := f.settled(id); done.State != chat.StateFailed || done.Failure != chat.FailureTimeout {
		t.Fatalf("the clock did not go on: %+v", done)
	}
}

func TestATurnThatAsksHoldsNoPlaceAmongTheRunningTurns(t *testing.T) {
	f := newFixture(t)
	f.engine.asks, f.engine.hold = []chat.Question{edit("q1")}, make(chan struct{})
	first, second, third, fourth := f.at(chat.LevelAsk), f.at(chat.LevelAsk), f.create(), f.create()
	for _, id := range []string{first, second} {
		stream := f.open(id, "")
		f.send(id, "Change it")
		f.until(stream, chat.EventQuestion)
	}
	f.engine.asks = nil
	f.send(third, "One place is free")
	f.answer(first, "q1", chat.DecisionAllow)
	if _, err := f.service.Send(context.Background(), owner, fourth, "None is"); !errors.Is(err, chat.ErrTurnLimit) {
		t.Fatalf("an answered turn holds no place: err = %v", err)
	}
}

func TestAStopAndAServerThatClosesEndATurnThatAsks(t *testing.T) {
	f := newFixture(t)
	f.engine.asks = []chat.Question{edit("q1")}
	stopped, cut := f.at(chat.LevelAsk), f.at(chat.LevelAsk)
	streams := map[string]*chat.Stream{stopped: f.open(stopped, ""), cut: f.open(cut, "")}
	for id, stream := range streams {
		f.send(id, "Change it")
		f.until(stream, chat.EventQuestion)
	}
	if after, err := f.service.Stop(context.Background(), owner, stopped); err != nil || after.State != chat.StateIdle || after.Question != nil {
		t.Fatalf("stopped = %+v, err = %v", after, err)
	}
	if ended := last(f.until(streams[stopped], chat.EventEnded)); !ended.Stopped {
		t.Fatalf("event = %+v", ended)
	}
	f.service.Close(5 * time.Second)
	if after, _ := f.service.Get(context.Background(), owner, cut); after.State != chat.StateInterrupted || after.Question != nil {
		t.Fatalf("after the close: %+v", after)
	}
	if len(f.answers()) != 0 {
		t.Fatalf("answers = %+v", f.answers())
	}
	if _, err := f.service.AnswerQuestion(context.Background(), owner, cut, "q1", chat.DecisionAllow); !errors.Is(err, chat.ErrQuestionClosed) {
		t.Fatalf("err = %v", err)
	}
}

func TestAServerThatWasKilledWhileAChatAskedLeavesItInterrupted(t *testing.T) {
	f := newFixture(t)
	f.engine.asks = []chat.Question{edit("q1")}
	id := f.at(chat.LevelAsk)
	stream := f.open(id, "")
	f.send(id, "Change it")
	f.until(stream, chat.EventQuestion)
	if moved, err := f.repository.Interrupt(context.Background()); err != nil || moved != 1 {
		t.Fatalf("moved = %d, err = %v", moved, err)
	}
}

func TestThePlanLevelDeniesEveryQuestionAndAsksNobody(t *testing.T) {
	f := newFixture(t)
	plan, none := "Make it blue.", ""
	f.engine.asks = []chat.Question{edit("q1"), {ID: "q2", Tool: "ExitPlanMode", Plan: &plan}, {ID: "q3", Tool: "ExitPlanMode", Plan: &none}}
	id := f.at(chat.LevelPlan)
	stream := f.open(id, "")
	f.send(id, "Plan it")
	if events := f.until(stream, chat.EventEnded); kinds(events) != "chat started text ended" && kinds(events) != "chat started text text ended" {
		t.Fatalf("events = %s", kinds(events))
	}
	f.settled(id)
	got := f.answers()
	for i, want := range []string{"changes nothing", "The person has your plan", "write it there now"} {
		if got[i].Allow || !strings.Contains(got[i].Message, want) || !strings.Contains(got[i].Message, "tay in plan mode") {
			t.Errorf("answer %d = %+v, want %q", i, got[i], want)
		}
	}
	if len(got) != 3 {
		t.Fatalf("answers = %+v", got)
	}
}
