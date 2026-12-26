package chat_test

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"kode-stream/internal/ai"
	"kode-stream/internal/chat"
	"kode-stream/internal/harness/domain"
	"kode-stream/internal/storage/storagetest"
)

const owner = "local"

// fakeEngine writes a transcript as the CLI does and answers without a model.
type fakeEngine struct {
	transcripts fakeTranscripts
	// hold keeps each turn running after its first words, until it closes or the turn is cancelled.
	hold chan struct{}
	// silent ends a turn without a transcript or a result.
	silent bool
	// unknown refuses to resume, as the CLI does for a transcript without a message.
	unknown bool
	failure string
	// refusal is what the CLI says of a fork that it cannot start.
	refusal string
	// asks are the questions of each turn, one after the other. answers holds what came back.
	asks    []chat.Question
	answers []chat.Answer
	// originCost is what the Claude session of a fork cost.
	originCost float64
	// noHistory starts a fork without the history of its conversation.
	noHistory bool

	mu    sync.Mutex
	calls []chat.Invocation
	cost  map[string]float64
}

func (e *fakeEngine) ID() string { return "fake" }

func (e *fakeEngine) Turn(ctx context.Context, invocation chat.Invocation, emit func(chat.Event)) (chat.Result, error) {
	e.mu.Lock()
	e.calls = append(e.calls, invocation)
	e.mu.Unlock()
	if e.unknown && invocation.Resume {
		return chat.Result{Finished: true, Failed: true, UnknownConversation: true}, nil
	}
	if e.silent {
		return chat.Result{}, nil
	}
	if e.refusal != "" && invocation.ForkOf != "" {
		return chat.Result{Finished: true, Failed: true, UnknownConversation: true, Error: e.refusal}, nil
	}
	path, _ := e.transcripts.Path(invocation.Directory(), invocation.Conversation)
	write := func(role, text string) {
		_ = os.MkdirAll(filepath.Dir(path), 0o700)
		file, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
		if err != nil {
			panic(err)
		}
		defer file.Close()
		fmt.Fprintf(file, `{"type":%q,"timestamp":"2026-01-01T00:00:00Z","message":{"role":%q,"content":%q}}`+"\n", role, role, text)
	}
	e.mu.Lock()
	if e.cost == nil {
		e.cost = map[string]float64{}
	}
	if invocation.ForkOf != "" && !e.noHistory {
		// The CLI writes the history of a fork before it asks the model.
		if earlier, _ := filepath.Glob(filepath.Join(e.transcripts.root, "*", invocation.ForkOf+".jsonl")); len(earlier) == 1 {
			history, _ := os.ReadFile(earlier[0])
			_ = errors.Join(os.MkdirAll(filepath.Dir(path), 0o700), os.WriteFile(path, history, 0o600))
		} else {
			write("user", "Question to the session")
			write("assistant", "Answer of the session")
		}
		e.cost[invocation.Conversation] = e.originCost
	}
	e.mu.Unlock()
	write("user", invocation.Message)
	emit(chat.Event{Type: chat.EventText, Text: "Answer to "})
	emit(chat.Event{Type: chat.EventText, Text: invocation.Message})
	for _, question := range e.asks {
		answer := invocation.Ask(question)(ctx)
		if ctx.Err() != nil {
			return chat.Result{}, nil
		}
		e.mu.Lock()
		e.answers = append(e.answers, answer)
		e.mu.Unlock()
	}
	if e.hold != nil {
		select {
		case <-e.hold:
		case <-ctx.Done():
			return chat.Result{}, nil
		}
	}
	if e.failure != "" {
		return chat.Result{Finished: true, Failed: true, Error: e.failure}, nil
	}
	write("assistant", "Answer to "+invocation.Message)
	e.mu.Lock()
	defer e.mu.Unlock()
	e.cost[invocation.Conversation] += 0.01
	return chat.Result{Finished: true, Usage: domain.Usage{InputTokens: 10, OutputTokens: 2}, ConversationCostUSD: e.cost[invocation.Conversation], TurnCostUSD: 0.01}, nil
}

func (e *fakeEngine) invocations() []chat.Invocation {
	e.mu.Lock()
	defer e.mu.Unlock()
	return append([]chat.Invocation{}, e.calls...)
}

type fakeTranscripts struct{ root string }

func (f fakeTranscripts) Path(dir, conversation string) (string, error) {
	return filepath.Join(f.root, "-chats-"+filepath.Base(dir), conversation+".jsonl"), nil
}

func (f fakeTranscripts) Page(path string, before, limit int) (chat.Page, error) {
	page, err := ai.ReadClaudeTranscriptPage(path, before, limit)
	turns := []domain.TranscriptTurn{}
	for _, turn := range page.Turns {
		turns = append(turns, domain.TranscriptTurn{Role: turn.Role, Text: turn.Text, At: turn.At})
	}
	return chat.Page{Turns: turns, Before: page.Before, Total: page.Total}, err
}

type fixture struct {
	t      *testing.T
	dir    string
	engine *fakeEngine
	spaces fakeWorkspaces
	tasks  *fakeTasks
	claude *fakeClaudeSessions
	// sessions is nil in a test that needs no list of sessions.
	sessions *fakeSessions
	// repository is the store of service.
	repository chat.Repository
	service    *chat.Service
}

func newFixture(t *testing.T) *fixture {
	dir := t.TempDir()
	state := storagetest.OpenIn(t, dir, nil)
	transcripts := fakeTranscripts{root: filepath.Join(dir, "projects")}
	engine := &fakeEngine{transcripts: transcripts}
	f := &fixture{t: t, dir: dir, repository: state.Chats, engine: engine, spaces: fakeWorkspaces{}, tasks: &fakeTasks{views: map[string]chat.TaskView{}, works: map[string]chat.TaskWork{}}, claude: &fakeClaudeSessions{}}
	for _, id := range []string{"docs", "shop"} {
		path := filepath.Join(dir, id)
		if err := os.Mkdir(path, 0o700); err != nil {
			t.Fatal(err)
		}
		f.spaces[id] = chat.Workspace{ID: id, Name: strings.ToUpper(id), Path: path, Guides: []string{"AGENTS.md"}}
	}
	f.service = f.server(true)
	return f
}

// server is a server on the fixture's store. mayEdit is its AI capability.
func (f *fixture) server(mayEdit bool) *chat.Service {
	var sessions chat.Sessions
	if f.sessions != nil {
		sessions = f.sessions
	}
	service := chat.New(chat.Dependencies{Repository: f.repository, Sessions: sessions, Engine: f.engine, Transcripts: f.engine.transcripts, Root: filepath.Join(f.dir, "chats"), MayEdit: mayEdit,
		Workspaces: f.spaces, Library: fakeLibrary{}, Tasks: f.tasks, ClaudeSessions: f.claude, ToolsURL: "http://127.0.0.1:1",
		Settings: func() (chat.EngineSettings, error) { return chat.EngineSettings{TurnsTogether: 2}, nil }})
	f.t.Cleanup(func() { service.Close(5 * time.Second) })
	return service
}

func (f *fixture) create() string {
	f.t.Helper()
	created, err := f.service.Create(context.Background(), owner, chat.NewChat{})
	if err != nil {
		f.t.Fatal(err)
	}
	return created.ID
}

func (f *fixture) send(id, message string) {
	f.t.Helper()
	if sent, err := f.service.Send(context.Background(), owner, id, message); err != nil || sent.State != chat.StateAnswering {
		f.t.Fatalf("sent = %+v, err = %v", sent, err)
	}
}

// settled waits until the chat's turn ended.
func (f *fixture) settled(id string) chat.Chat {
	f.t.Helper()
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(2 * time.Millisecond) {
		found, err := f.service.Get(context.Background(), owner, id)
		if err != nil {
			f.t.Fatal(err)
		}
		if found.State != chat.StateAnswering && found.State != chat.StateAsking {
			_, _ = f.service.Stop(context.Background(), owner, id) // waits until the chat takes a message again
			return found
		}
	}
	f.t.Fatal("the turn did not end")
	return chat.Chat{}
}

// until reads a stream up to the first event of a type.
func (f *fixture) until(stream *chat.Stream, last chat.EventType) []chat.Event {
	f.t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	seen := []chat.Event{}
	for {
		events, err := stream.Next(ctx)
		if err != nil {
			f.t.Fatalf("no %s event: %v after %+v", last, err, seen)
		}
		seen = append(seen, events...)
		if events[len(events)-1].Type == last {
			return seen
		}
	}
}

func (f *fixture) open(id, after string) *chat.Stream {
	f.t.Helper()
	stream, err := f.service.Stream(context.Background(), owner, id, after)
	if err != nil {
		f.t.Fatal(err)
	}
	return stream
}

func kinds(events []chat.Event) string {
	names := []string{}
	for _, event := range events {
		names = append(names, string(event.Type))
	}
	return strings.Join(names, " ")
}

func TestTwoTurnsOfOneChatShareOneConversation(t *testing.T) {
	f := newFixture(t)
	id := f.create()
	f.send(id, "First   question\nwith more")
	f.settled(id)
	f.send(id, "Second question")
	done := f.settled(id)
	calls := f.engine.invocations()
	if len(calls) != 2 || calls[0].Resume || !calls[1].Resume || calls[0].Conversation == "" || calls[0].Conversation != calls[1].Conversation || calls[0].Dir != calls[1].Dir {
		t.Fatalf("calls = %+v", calls)
	}
	if done.State != chat.StateIdle || done.Title != "First question" || done.Turns != 2 || done.Usage.InputTokens != 20 {
		t.Fatalf("chat = %+v", done)
	}
	// The engine reports 0.01 and then 0.02, the cost of the whole conversation.
	if math.Abs(done.Usage.CostUSD-0.02) > 1e-9 {
		t.Fatalf("cost = %v, want 0.02", done.Usage.CostUSD)
	}
}

func TestATitleIsCutAt80CharactersAndARenameStays(t *testing.T) {
	f := newFixture(t)
	id := f.create()
	f.send(id, strings.Repeat("ä", 200))
	if title := f.settled(id).Title; len([]rune(title)) != chat.MaxTitle {
		t.Fatalf("title has %d characters", len([]rune(title)))
	}
	if renamed, err := f.service.Update(context.Background(), owner, id, chat.Change{Title: text(" Release notes ")}); err != nil || renamed.Title != "Release notes" {
		t.Fatalf("renamed = %+v, err = %v", renamed, err)
	}
	f.send(id, "Another message")
	if title := f.settled(id).Title; title != "Release notes" {
		t.Fatalf("title = %q", title)
	}
	var invalid chat.InvalidError
	if _, err := f.service.Update(context.Background(), owner, id, chat.Change{Title: text("  ")}); !errors.As(err, &invalid) {
		t.Fatalf("err = %v", err)
	}
}

func TestNoTextOfAConversationReachesATable(t *testing.T) {
	f := newFixture(t)
	id := f.create()
	f.send(id, "The title line\nsecret-message")
	f.settled(id)
	f.engine.failure = "secret-error"
	f.send(id, "secret-again")
	if failed := f.settled(id); failed.State != chat.StateFailed || failed.Failure != chat.FailureEngine {
		t.Fatalf("chat = %+v", failed)
	}
	db, err := sql.Open("sqlite", filepath.Join(f.dir, "kode-stream.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	names, err := db.Query(`SELECT name FROM sqlite_master WHERE type = 'table'`)
	if err != nil {
		t.Fatal(err)
	}
	tables := []string{}
	for names.Next() {
		var name string
		_ = names.Scan(&name)
		tables = append(tables, name)
	}
	names.Close()
	sawTitle := false
	for _, table := range tables {
		rows, err := db.Query(`SELECT * FROM "` + table + `"`)
		if err != nil {
			t.Fatal(err)
		}
		columns, _ := rows.Columns()
		for rows.Next() {
			values, targets := make([]any, len(columns)), make([]any, len(columns))
			for i := range values {
				targets[i] = &values[i]
			}
			if err := rows.Scan(targets...); err != nil {
				t.Fatal(err)
			}
			text := fmt.Sprintf("%s", values)
			sawTitle = sawTitle || strings.Contains(text, "The title line")
			if strings.Contains(text, "secret-") || strings.Contains(text, "Answer to") {
				t.Errorf("table %s holds text of the conversation: %s", table, text)
			}
		}
		rows.Close()
	}
	if !sawTitle {
		t.Fatal("the scan did not find the title, so it proves nothing")
	}
}

func TestAStoppedTurnLeavesTheChatIdleAndTheConversationContinues(t *testing.T) {
	f := newFixture(t)
	f.engine.hold = make(chan struct{})
	id := f.create()
	stream := f.open(id, "")
	f.send(id, "Count")
	if _, err := f.service.Send(context.Background(), owner, id, "Again"); !errors.Is(err, chat.ErrTurnRunning) {
		t.Fatalf("a second turn: err = %v", err)
	}
	f.until(stream, chat.EventText)
	stopped, err := f.service.Stop(context.Background(), owner, id)
	if err != nil || stopped.State != chat.StateIdle || stopped.Failure != "" {
		t.Fatalf("stopped = %+v, err = %v", stopped, err)
	}
	events := f.until(stream, chat.EventEnded)
	last := events[len(events)-1]
	if !last.Stopped || last.Chat == nil || last.Chat.State != chat.StateIdle {
		t.Fatalf("last event = %+v", last)
	}
	close(f.engine.hold)
	f.send(id, "Go on")
	f.settled(id)
	if calls := f.engine.invocations(); !calls[1].Resume || calls[1].Conversation != calls[0].Conversation {
		t.Fatalf("calls = %+v", calls)
	}
	if again, err := f.service.Stop(context.Background(), owner, id); err != nil || again.State != chat.StateIdle {
		t.Fatalf("a stop without a turn: %+v, err = %v", again, err)
	}
}

func TestASettingBoundsTheTurnsThatRunTogether(t *testing.T) {
	f := newFixture(t)
	f.engine.hold = make(chan struct{})
	first, second, third := f.create(), f.create(), f.create()
	f.send(first, "One")
	f.send(second, "Two")
	if _, err := f.service.Send(context.Background(), owner, third, "Three"); !errors.Is(err, chat.ErrTurnLimit) {
		t.Fatalf("err = %v", err)
	}
	if refused, _ := f.service.Get(context.Background(), owner, third); refused.State != chat.StateIdle || refused.Title != "" {
		t.Fatalf("the refused message changed the chat: %+v", refused)
	}
	if _, err := f.service.Stop(context.Background(), owner, first); err != nil {
		t.Fatal(err)
	}
	f.send(third, "Three")
}

func TestAStreamJoinsARunningTurnAndContinuesAfterAnEvent(t *testing.T) {
	f := newFixture(t)
	f.engine.hold = make(chan struct{})
	id := f.create()
	early := f.open(id, "")
	f.send(id, "Question")
	f.until(early, chat.EventText)

	late := f.open(id, "")
	events := f.until(late, chat.EventText)
	if kinds(events) != "chat started text" || events[1].Message != "Question" || events[2].Text != "Answer to Question" {
		t.Fatalf("a late page got %s: %+v", kinds(events), events)
	}
	again := f.open(id, events[1].ID)
	if events := f.until(again, chat.EventText); kinds(events) != "chat text" {
		t.Fatalf("a page that came back got %s", kinds(events))
	}
	other := f.open(id, "another:7")
	if events := f.until(other, chat.EventText); kinds(events) != "chat started text" {
		t.Fatalf("a page with an old turn's event got %s", kinds(events))
	}
	close(f.engine.hold)
	f.until(late, chat.EventEnded)
	f.settled(id)
	f.send(id, "Next")
	if events := f.until(late, chat.EventEnded); events[0].Type != chat.EventStarted || events[0].Message != "Next" {
		t.Fatalf("the stream missed the next turn: %+v", events)
	}
}

func TestTurnsPageBackwardsAndLeaveOutTheRunningTurn(t *testing.T) {
	f := newFixture(t)
	id := f.create()
	if page, err := f.service.Turns(context.Background(), owner, id, 0, 0); err != nil || page.Turns == nil || len(page.Turns) != 0 {
		t.Fatalf("a new chat: %+v, err = %v", page, err)
	}
	for _, message := range []string{"One", "Two"} {
		f.send(id, message)
		f.settled(id)
	}
	page, err := f.service.Turns(context.Background(), owner, id, 0, 3)
	if err != nil || len(page.Turns) != 3 || page.Turns[0].Text != "Answer to One" || page.Before != 1 {
		t.Fatalf("page = %+v, err = %v", page, err)
	}
	older, err := f.service.Turns(context.Background(), owner, id, page.Before, 3)
	if err != nil || len(older.Turns) != 1 || older.Turns[0].Text != "One" || older.Before != 0 {
		t.Fatalf("older = %+v, err = %v", older, err)
	}
	f.engine.hold = make(chan struct{})
	stream := f.open(id, "")
	f.send(id, "Three")
	f.until(stream, chat.EventText)
	if page, _ := f.service.Turns(context.Background(), owner, id, 0, 0); len(page.Turns) != 4 {
		t.Fatalf("the running turn shows twice: %+v", page.Turns)
	}
	fresh := f.create()
	stream = f.open(fresh, "")
	f.send(fresh, "First")
	f.until(stream, chat.EventText)
	if page, _ := f.service.Turns(context.Background(), owner, fresh, 0, 0); len(page.Turns) != 0 {
		t.Fatalf("a first turn shows twice: %+v", page.Turns)
	}
}

func TestATurnThatTheServerCutIsInterrupted(t *testing.T) {
	f := newFixture(t)
	f.engine.hold = make(chan struct{})
	id := f.create()
	f.send(id, "Question")
	f.service.Close(5 * time.Second)
	if cut, _ := f.service.Get(context.Background(), owner, id); cut.State != chat.StateInterrupted {
		t.Fatalf("after a stop: %+v", cut)
	}
	if _, err := f.service.Send(context.Background(), owner, id, "Late"); !errors.Is(err, chat.ErrEngineUnavailable) {
		t.Fatalf("a server that stops took a message: %v", err)
	}

	// A server that was killed leaves the chat answering.
	repository := storagetest.OpenIn(t, f.dir, nil).Chats
	if err := repository.StartTurn(context.Background(), owner, id, chat.TurnStart{Conversation: "c", At: time.Now()}); err != nil {
		t.Fatal(err)
	}
	next := chat.New(chat.Dependencies{Repository: repository, Engine: f.engine, Transcripts: f.engine.transcripts, Root: filepath.Join(f.dir, "chats")})
	defer next.Close(time.Second)
	if err := next.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	if cut, _ := next.Get(context.Background(), owner, id); cut.State != chat.StateInterrupted {
		t.Fatalf("after a restart: %+v", cut)
	}
}

func (f *fixture) transcripts(id string) []string {
	files, _ := filepath.Glob(filepath.Join(f.dir, "projects", "-chats-"+id, "*.jsonl"))
	return files
}

func TestStartGivesEveryTranscriptANewDate(t *testing.T) {
	f := newFixture(t)
	kept, gone := f.create(), f.create()
	for _, id := range []string{kept, gone} {
		f.send(id, "Question")
		f.settled(id)
	}
	old := time.Now().Add(-29 * 24 * time.Hour)
	if err := os.Chtimes(f.transcripts(kept)[0], old, old); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(f.transcripts(gone)[0]); err != nil {
		t.Fatal(err)
	}
	if err := f.service.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	if info, err := os.Stat(f.transcripts(kept)[0]); err != nil || time.Since(info.ModTime()) > time.Minute {
		t.Fatalf("info = %+v, err = %v", info, err)
	}
	if len(f.transcripts(gone)) != 0 {
		t.Fatal("a transcript that is gone came back")
	}
}

func TestAChatWithoutItsTranscriptSaysSoAndStartsANewConversation(t *testing.T) {
	f := newFixture(t)
	id := f.create()
	f.send(id, "Question")
	f.settled(id)
	if err := os.Remove(f.transcripts(id)[0]); err != nil {
		t.Fatal(err)
	}
	if missing, _ := f.service.Get(context.Background(), owner, id); !missing.TranscriptMissing {
		t.Fatalf("chat = %+v", missing)
	}
	if page, err := f.service.Turns(context.Background(), owner, id, 0, 0); err != nil || len(page.Turns) != 0 {
		t.Fatalf("page = %+v, err = %v", page, err)
	}
	f.send(id, "Again")
	done := f.settled(id)
	calls := f.engine.invocations()
	if calls[1].Resume || calls[1].Conversation == calls[0].Conversation || done.TranscriptMissing || math.Abs(done.Usage.CostUSD-0.02) > 1e-9 {
		t.Fatalf("calls = %+v, chat = %+v", calls, done)
	}

	// The engine does not know a transcript that holds no message.
	f.engine.unknown = true
	f.send(id, "Once more")
	done = f.settled(id)
	calls = f.engine.invocations()
	if len(calls) != 4 || !calls[2].Resume || calls[3].Resume || calls[3].Message != "Once more" || done.State != chat.StateIdle || math.Abs(done.Usage.CostUSD-0.03) > 1e-9 {
		t.Fatalf("calls = %+v, chat = %+v", calls, done)
	}
}

func TestDeleteRemovesTheChatItsDirectoryAndItsTranscript(t *testing.T) {
	f := newFixture(t)
	f.engine.hold = make(chan struct{})
	id, other := f.create(), f.create()
	stream := f.open(id, "")
	f.send(id, "Question")
	f.until(stream, chat.EventText)
	if err := f.service.Delete(context.Background(), "someone", id); !errors.Is(err, chat.ErrNotFound) {
		t.Fatalf("another person's delete: %v", err)
	}
	if err := f.service.Delete(context.Background(), owner, id); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{filepath.Join(f.dir, "chats", id), filepath.Join(f.dir, "projects", "-chats-"+id)} {
		if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("%s stays: %v", path, err)
		}
	}
	if chats, _ := f.service.List(context.Background(), owner); len(chats) != 1 || chats[0].ID != other {
		t.Fatalf("chats = %+v", chats)
	}
}

func TestAPersonReachesOnlyTheirOwnChats(t *testing.T) {
	f := newFixture(t)
	id := f.create()
	ctx := context.Background()
	calls := map[string]func() error{
		"get": func() error { _, err := f.service.Get(ctx, "someone", id); return err },
		"rename": func() error {
			_, err := f.service.Update(ctx, "someone", id, chat.Change{Title: text("Mine")})
			return err
		},
		"send":   func() error { _, err := f.service.Send(ctx, "someone", id, "Hi"); return err },
		"stop":   func() error { _, err := f.service.Stop(ctx, "someone", id); return err },
		"turns":  func() error { _, err := f.service.Turns(ctx, "someone", id, 0, 0); return err },
		"stream": func() error { _, err := f.service.Stream(ctx, "someone", id, ""); return err },
		"delete": func() error { return f.service.Delete(ctx, "someone", id) },
		"level":  func() error { _, err := f.service.SetLevel(ctx, "someone", id, chat.LevelRead); return err },
		"answer": func() error {
			_, err := f.service.AnswerQuestion(ctx, "someone", id, "q", chat.DecisionAllow)
			return err
		},
		"notes": func() error { _, err := f.service.Notes(ctx, "someone", id); return err },
		"set notes": func() error {
			_, err := f.service.SetNotes(ctx, "someone", id, []chat.Note{{ID: "n", Width: 200, Height: 120, Color: "yellow", Text: "Mine"}})
			return err
		},
	}
	for name, call := range calls {
		if err := call(); !errors.Is(err, chat.ErrNotFound) {
			t.Errorf("%s: err = %v", name, err)
		}
	}
	if chats, err := f.service.List(ctx, "someone"); err != nil || len(chats) != 0 {
		t.Fatalf("chats = %+v, err = %v", chats, err)
	}
}

func TestATurnWithoutAResultFails(t *testing.T) {
	f := newFixture(t)
	f.engine.silent = true
	id := f.create()
	f.send(id, "Question")
	if failed := f.settled(id); failed.State != chat.StateFailed || failed.Failure != chat.FailureNoResult || failed.TranscriptMissing {
		t.Fatalf("chat = %+v", failed)
	}
}

func TestASendThatFailsAfterItsTurnIsRecordedLeavesTheChatAsItWas(t *testing.T) {
	f := newFixture(t)
	id := f.create()
	f.send(id, "First")
	before := f.settled(id)
	if _, err := f.repository.AddTask(context.Background(), owner, id, chat.TaskAdded{TaskID: "task", WorkspaceID: "docs", At: time.Now()}); err != nil {
		t.Fatal(err)
	}
	f.tasks.worksErr = errors.New("the harness is not there")
	if _, err := f.service.Send(context.Background(), owner, id, "Second"); !errors.Is(err, f.tasks.worksErr) {
		t.Fatalf("err = %v, want %v", err, f.tasks.worksErr)
	}
	f.tasks.worksErr = nil
	after, err := f.service.Get(context.Background(), owner, id)
	if err != nil || after.State != chat.StateIdle || after.Turns != before.Turns || after.Usage != before.Usage || after.ConversationCostUSD != before.ConversationCostUSD {
		t.Fatalf("chat = %+v, err = %v, want it as before: %+v", after, err, before)
	}
	f.send(id, "Third")
	if done := f.settled(id); done.State != chat.StateIdle || done.Turns != 2 || len(f.engine.invocations()) != 2 {
		t.Fatalf("chat = %+v after %d turns of the engine", done, len(f.engine.invocations()))
	}
}
