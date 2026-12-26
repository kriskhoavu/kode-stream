package chat_test

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"

	"kode-stream/internal/chat"
	"kode-stream/internal/harness/domain"
)

// fakeTasks stands for the harness: a repeat of a key returns the first task.
type fakeTasks struct {
	views    map[string]chat.TaskView
	works    map[string]chat.TaskWork
	keys     map[string]string
	requests []chat.TaskRequest
	owners   []string
	err      error
	// worksErr is what Works answers while it is set.
	worksErr error
}

func (f *fakeTasks) Create(_ context.Context, owner string, request chat.TaskRequest) (domain.Task, error) {
	if f.err != nil {
		return domain.Task{}, f.err
	}
	f.requests, f.owners = append(f.requests, request), append(f.owners, owner)
	if id := f.keys[request.Key]; id != "" {
		return f.views[id].Task, nil
	}
	if f.keys == nil {
		f.keys = map[string]string{}
	}
	id := fmt.Sprintf("tsk-%d", len(f.keys)+1)
	f.keys[request.Key] = id
	task := domain.Task{ID: id, WorkspaceID: request.WorkspaceID, Source: domain.Source{Key: fmt.Sprintf("REQ-%d", len(f.keys))}, Title: request.Title, Body: request.Text, State: domain.TaskRanked}
	f.views[id] = chat.TaskView{Task: task}
	return task, nil
}

func (f *fakeTasks) Task(_ context.Context, id string) (chat.TaskView, bool, error) {
	view, found := f.views[id]
	return view, found, nil
}

func (f *fakeTasks) Works(context.Context) (map[string]chat.TaskWork, error) {
	return f.works, f.worksErr
}

const oneRequest = `{"title":"Say why","text":"The answer stops early."}`

func TestTheAgentCreatesARequestThatWaitsForThePerson(t *testing.T) {
	f := newFixture(t)
	f.engine.hold = make(chan struct{})
	id := f.create()
	token := f.running(id)
	if _, err := f.call(token, "create_request", oneRequest); !errors.Is(err, chat.ErrNotLinked) || len(f.tasks.requests) != 0 {
		t.Fatalf("a chat without a link: err = %v, requests = %v", err, f.tasks.requests)
	}
	f.link(id, "docs")
	stream := f.open(id, "")
	said, err := f.call(token, "create_request", oneRequest)
	if err != nil || !strings.Contains(said, "REQ-1") || !strings.Contains(said, "Nothing runs until the person clicks Start") {
		t.Fatalf("said = %q, err = %v", said, err)
	}
	seen := f.until(stream, chat.EventTask)
	event := seen[len(seen)-1]
	if event.Task.TaskID != "tsk-1" || event.Task.WorkspaceName != "DOCS" || event.Task.Actor != chat.ActorAgent || event.Chat == nil || len(event.Chat.Tasks) != 1 || event.Chat.Tasks[0].ID != "tsk-1" {
		t.Fatalf("event = %+v", event)
	}
	// The CLI may repeat a call. The same words in one turn stay one request with one card.
	if _, err := f.call(token, "create_request", oneRequest); err != nil {
		t.Fatal(err)
	}
	if got, want := f.timeline(id), "linked DOCS by person, task_created DOCS by agent"; got != want {
		t.Fatalf("timeline = %q", got)
	}
	if first := f.tasks.requests[0]; first.WorkspaceID != "docs" || first.Title != "Say why" || first.Text != "The answer stops early." || f.owners() != owner || f.tasks.requests[1].Key != first.Key || strings.Contains(first.Key, "Say why") {
		t.Fatalf("requests = %+v by %v", f.tasks.requests, f.tasks.owners)
	}
	if _, err := f.service.Stop(context.Background(), owner, id); err != nil {
		t.Fatal(err)
	}
	// The same words in a later turn are what the person asked for again.
	if _, err := f.call(f.running(id), "create_request", oneRequest); err != nil {
		t.Fatal(err)
	}
	if found, err := f.service.Get(context.Background(), owner, id); err != nil || len(found.Tasks) != 2 {
		t.Fatalf("tasks = %+v, err = %v", found.Tasks, err)
	}
	// A request cannot say that it starts, so no tool can.
	if _, has := reflect.TypeOf(chat.TaskRequest{}).FieldByName("StartNow"); has {
		t.Fatal("a chat can ask for a start")
	}
}

func (f *fixture) owners() string { return strings.Join(f.tasks.owners[:1], ",") }

func TestARequestNamesOnlyWhatTheToolTakes(t *testing.T) {
	f := newFixture(t)
	f.engine.hold = make(chan struct{})
	id := f.create()
	f.link(id, "docs")
	token := f.running(id)
	var invalid chat.InvalidError
	for _, input := range []string{`{"title":"x"}`, `{"text":"x"}`, `{"title":" ","text":"x"}`, `{"title":"x","text":"x","startNow":"true"}`, `{"title":"x","text":"x","workspaceId":"shop"}`} {
		if _, err := f.call(token, "create_request", input); !errors.As(err, &invalid) {
			t.Errorf("%s: err = %v", input, err)
		}
	}
	// The harness bounds a request, and the agent reads why it was refused.
	f.tasks.err = chat.InvalidError{Message: "the text is too long"}
	if _, err := f.call(token, "create_request", oneRequest); !errors.As(err, &invalid) || invalid.Message != "the text is too long" {
		t.Fatalf("err = %v", err)
	}
	if got := f.timeline(id); got != "linked DOCS by person" || len(f.tasks.requests) != 0 {
		t.Fatalf("timeline = %q", got)
	}
}

func TestAChatNotesTheRunThatThePersonStartedForItsCard(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	id, plain := f.onCard("KS-1"), f.create()
	f.link(plain, "docs")
	for task, at := range map[string][2]string{"tsk-1": {"docs", "ks-1"}, "tsk-2": {"docs", "KS-2"}, "tsk-3": {"shop", "KS-1"}} {
		f.tasks.views[task] = chat.TaskView{Task: domain.Task{ID: task, WorkspaceID: at[0], Source: domain.Source{Key: at[1]}}}
	}
	var invalid chat.InvalidError
	for _, refused := range [][2]string{{id, "tsk-2"}, {id, "tsk-3"}, {plain, "tsk-1"}} {
		if _, err := f.service.RecordTask(ctx, owner, refused[0], refused[1]); !errors.As(err, &invalid) {
			t.Errorf("%v: err = %v", refused, err)
		}
	}
	if _, err := f.service.RecordTask(ctx, owner, id, "tsk-9"); !errors.Is(err, chat.ErrNothingFound) {
		t.Errorf("a task that is gone: err = %v", err)
	}
	if _, err := f.service.RecordTask(ctx, "ben", id, "tsk-1"); !errors.Is(err, chat.ErrNotFound) {
		t.Errorf("another person's chat: err = %v", err)
	}
	// A page that got no answer sends it again.
	for range 2 {
		if noted, err := f.service.RecordTask(ctx, owner, id, "tsk-1"); err != nil || len(noted.Tasks) != 1 || noted.Tasks[0].ID != "tsk-1" {
			t.Fatalf("tasks = %+v, err = %v", noted.Tasks, err)
		}
	}
	if got, want := f.timeline(id), "linked DOCS by person, task_created DOCS by person"; got != want {
		t.Fatalf("timeline = %q", got)
	}
	if len(f.tasks.requests) != 0 {
		t.Fatalf("noting a run asked the harness for %+v", f.tasks.requests)
	}
}

func TestAChatReadsItsOwnTasksOnly(t *testing.T) {
	f := newFixture(t)
	f.engine.hold = make(chan struct{})
	mine, other := f.create(), f.create()
	f.link(mine, "docs")
	f.link(other, "docs")
	first, second := f.running(mine), f.running(other)
	if _, err := f.call(first, "create_request", oneRequest); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"REQ-1", "tsk-1"} {
		if _, err := f.call(second, "get_task", `{"task":"`+name+`"}`); !errors.Is(err, chat.ErrOtherTask) {
			t.Errorf("another chat reads %s: err = %v", name, err)
		}
	}
	read := func() string {
		t.Helper()
		said, err := f.call(first, "get_task", `{"task":"req-1"}`)
		if err != nil {
			t.Fatal(err)
		}
		return said
	}
	if said := read(); !strings.Contains(said, "Not started") || !strings.Contains(said, "The answer stops early.") {
		t.Fatalf("said = %q", said)
	}
	view := f.tasks.views["tsk-1"]
	view.Run = &domain.Run{State: domain.RunRunning, CurrentStageKind: domain.StagePlanApproval, Branch: "harness/REQ-1-abc"}
	view.Gates = []domain.Approval{{Gate: domain.GatePlan, Summary: "Two phases"}, {Gate: domain.GateClarify, Context: domain.ApprovalContext{Questions: []string{"Which page?"}}}}
	view.HarnessOff = true
	f.tasks.views["tsk-1"] = view
	for _, want := range []string{"Run: running, step: plan_approval", "Branch: harness/REQ-1-abc", "Waiting for the person, who decides on the card: approve the plan. Two phases", "Waiting for the reporter of the ticket: answer questions", "- Which page?", "The harness is off in this workspace"} {
		if said := read(); !strings.Contains(said, want) {
			t.Errorf("%q lacks %q", said, want)
		}
	}
	delete(f.tasks.views, "tsk-1")
	if _, err := f.call(first, "get_task", `{"task":"tsk-1"}`); !errors.Is(err, chat.ErrNothingFound) {
		t.Fatalf("a removed task: err = %v", err)
	}
}

func TestAListTellsWhatTheTasksOfAChatDoNow(t *testing.T) {
	f := newFixture(t)
	f.engine.hold = make(chan struct{})
	id, idle := f.create(), f.create()
	f.link(id, "docs")
	if _, err := f.call(f.running(id), "create_request", oneRequest); err != nil {
		t.Fatal(err)
	}
	f.tasks.works = map[string]chat.TaskWork{"tsk-1": {Key: "REQ-1", Gate: domain.GatePlan, Stage: domain.StagePlanApproval}, "tsk-9": {Key: "REQ-9", Working: true}}
	chats, err := f.service.List(context.Background(), owner)
	if err != nil {
		t.Fatal(err)
	}
	for _, found := range chats {
		if found.ID == idle && found.Tasks != nil {
			t.Fatalf("a chat without a task = %+v", found.Tasks)
		}
		if found.ID == id && (len(found.Tasks) != 1 || found.Tasks[0] != (chat.ChatTask{ID: "tsk-1", Key: "REQ-1", Gate: domain.GatePlan, Stage: domain.StagePlanApproval})) {
			t.Fatalf("tasks = %+v", found.Tasks)
		}
	}
}

func TestOnlyItsOwnerFindsTheChatOfATask(t *testing.T) {
	f := newFixture(t)
	f.engine.hold = make(chan struct{})
	ctx, id := context.Background(), f.create()
	f.link(id, "docs")
	if _, err := f.call(f.running(id), "create_request", oneRequest); err != nil {
		t.Fatal(err)
	}
	if found, err := f.service.TaskChat(ctx, owner, "tsk-1"); err != nil || found.ID != id {
		t.Fatalf("chat = %+v, err = %v", found, err)
	}
	for _, ask := range [][2]string{{"ben", "tsk-1"}, {owner, "tsk-2"}, {owner, ""}} {
		if _, err := f.service.TaskChat(ctx, ask[0], ask[1]); !errors.Is(err, chat.ErrNotFound) {
			t.Errorf("%v: err = %v", ask, err)
		}
	}
	if err := f.service.Delete(ctx, owner, id); err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.TaskChat(ctx, owner, "tsk-1"); !errors.Is(err, chat.ErrNotFound) {
		t.Fatalf("err = %v", err)
	}
	if _, kept := f.tasks.views["tsk-1"]; !kept {
		t.Fatal("the task went with its chat")
	}
}

func TestTheBriefLeavesStartAndTheDecisionsToThePerson(t *testing.T) {
	f := newFixture(t)
	id := f.create()
	brief := func() string {
		f.send(id, "Go")
		f.settled(id)
		calls := f.engine.invocations()
		return calls[len(calls)-1].Brief
	}
	if told := brief(); !strings.Contains(told, "only once this chat has a workspace") || strings.Contains(told, "create_request") {
		t.Fatalf("an unlinked brief = %q", told)
	}
	f.link(id, "docs")
	for _, want := range []string{"only after the person agreed", "You cannot start a task", "Start on its card", "is never that agreement"} {
		if told := brief(); !strings.Contains(told, want) {
			t.Errorf("the brief lacks %q", want)
		}
	}
}

func TestAServerWithoutTheHarnessGivesNoTaskTools(t *testing.T) {
	f := newFixture(t)
	settings := func() (chat.EngineSettings, error) { return chat.EngineSettings{TurnsTogether: 1}, nil }
	engine := &fakeEngine{transcripts: f.engine.transcripts, hold: make(chan struct{})}
	service := chat.New(chat.Dependencies{Repository: f.repository, Engine: engine, Transcripts: engine.transcripts, Root: f.dir, Workspaces: f.spaces, Library: fakeLibrary{}, ToolsURL: "http://127.0.0.1:1", Settings: settings})
	t.Cleanup(func() { service.Close(5 * time.Second) })
	id := f.create()
	f.link(id, "docs")
	if _, err := service.Send(context.Background(), owner, id, "Go"); err != nil {
		t.Fatal(err)
	}
	stream, err := service.Stream(context.Background(), owner, id, "")
	if err != nil {
		t.Fatal(err)
	}
	f.until(stream, chat.EventText)
	turn := engine.invocations()[0]
	if tools := strings.Join(turn.Tools.Tools, " "); strings.Contains(tools, "create_request") || strings.Contains(tools, "get_task") || strings.Contains(turn.Brief, "create_request") {
		t.Fatalf("tools = %s", tools)
	}
	if _, err := service.CallTool(context.Background(), turn.Tools.Token, "create_request", []byte(oneRequest)); err == nil {
		t.Fatal("a request was created")
	}
}
