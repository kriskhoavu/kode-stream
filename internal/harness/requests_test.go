package harness

import (
	"context"
	"strings"
	"sync"
	"testing"

	"kode-stream/internal/harness/domain"
)

var requestActor = domain.Actor{ActorID: "webex:p1", DisplayName: "Anna"}

func TestCreateRequestStoresTheTextUnderTheNextKey(t *testing.T) {
	ctx := context.Background()
	service, repository := newQueueService(t)
	off := false
	first, created, err := service.CreateRequest(ctx, CreateRequestInput{WorkspaceID: " ws ", Text: "# Add a goodbye\n\nSay goodbye in greet.", AskQuestions: &off, IdempotencyKey: "msg-1"}, requestActor, domain.ChannelWebex)
	if err != nil || !created || first.Source.Kind != domain.SourceRequest || first.Source.Key != "REQ-1" || first.State != domain.TaskRanked || first.Title != "Add a goodbye" || first.Body != "" || first.StartRequested || first.Source.Reporter == nil || first.Source.Reporter.Name != "Anna" {
		t.Fatalf("first = %#v created=%v err=%v", first, created, err)
	}
	stored, err := repository.GetTask(ctx, first.ID)
	if err != nil || stored.Body != "# Add a goodbye\n\nSay goodbye in greet." || stored.AskQuestions == nil || *stored.AskQuestions || stored.RequestID == "" || strings.Contains(stored.RequestID, "msg-1") {
		t.Fatalf("stored = %#v err=%v", stored, err)
	}
	again, created, err := service.CreateRequest(ctx, CreateRequestInput{WorkspaceID: "ws", Text: "Another text", IdempotencyKey: "msg-1"}, requestActor, domain.ChannelWebex)
	if err != nil || created || again.ID != first.ID {
		t.Fatalf("repeat = %#v created=%v err=%v", again, created, err)
	}
	second, created, err := service.CreateRequest(ctx, CreateRequestInput{WorkspaceID: "ws", Title: " Named ", Text: "Body", StartNow: true, IdempotencyKey: "msg-2"}, requestActor, domain.ChannelWebex)
	if err != nil || !created || second.Source.Key != "REQ-2" || second.Title != "Named" || !second.StartRequested {
		t.Fatalf("second = %#v created=%v err=%v", second, created, err)
	}
	approvals, _ := service.Approvals(ctx, domain.ApprovalFilter{TaskID: second.ID, States: []domain.ApprovalState{domain.ApprovalApproved}})
	if len(approvals) != 1 || approvals[0].Gate != domain.GateStart || approvals[0].Channel != domain.ChannelWebex || approvals[0].DecidedBy == nil || approvals[0].DecidedBy.ActorID != "webex:p1" {
		t.Fatalf("approvals = %#v", approvals)
	}
	if repeat, created, err := service.CreateRequest(ctx, CreateRequestInput{WorkspaceID: "ws", Text: "Body", StartNow: true, IdempotencyKey: "msg-2"}, requestActor, domain.ChannelWebex); err != nil || created || repeat.ID != second.ID {
		t.Fatalf("started repeat = %#v created=%v err=%v", repeat, created, err)
	}
	events, _ := repository.EventsAfter(ctx, 0, 100)
	kinds := map[domain.EventKind]int{}
	for _, event := range events {
		kinds[event.Kind]++
	}
	if kinds[domain.EventTaskCreated] != 2 || kinds[domain.EventTaskDiscovered] != 2 {
		t.Fatalf("events = %#v", kinds)
	}
}

func TestARemovedRequestNeverGivesItsNumberBack(t *testing.T) {
	ctx := context.Background()
	service, _ := newQueueService(t)
	first, _, err := service.CreateRequest(ctx, CreateRequestInput{WorkspaceID: "ws", Text: "One", IdempotencyKey: "a"}, requestActor, domain.ChannelWebex)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := service.RemoveTask(ctx, first.ID, first.Revision, requestActor); err != nil {
		t.Fatal(err)
	}
	next, created, err := service.CreateRequest(ctx, CreateRequestInput{WorkspaceID: "ws", Text: "Two", IdempotencyKey: "b"}, requestActor, domain.ChannelWebex)
	if err != nil || !created || next.Source.Key != "REQ-2" {
		t.Fatalf("next = %#v created=%v err=%v", next, created, err)
	}
}

func TestCreateRequestRefusesWhatItCannotStore(t *testing.T) {
	ctx := context.Background()
	service, _ := newQueueService(t)
	cases := map[string]CreateRequestInput{
		"no workspace": {Text: "x", IdempotencyKey: "k"},
		"no text":      {WorkspaceID: "ws", Text: "  \n ", IdempotencyKey: "k"},
		"no key":       {WorkspaceID: "ws", Text: "x"},
		"long key":     {WorkspaceID: "ws", Text: "x", IdempotencyKey: strings.Repeat("k", 201)},
	}
	for name, input := range cases {
		if _, _, err := service.CreateRequest(ctx, input, requestActor, domain.ChannelWebex); !IsInvalid(err) {
			t.Fatalf("%s err = %v", name, err)
		}
	}
	if _, _, err := service.CreateRequest(ctx, CreateRequestInput{WorkspaceID: "other", Text: "x", IdempotencyKey: "k"}, requestActor, domain.ChannelWebex); !IsNotFound(err) {
		t.Fatalf("unknown workspace err = %v", err)
	}
	if _, _, err := service.CreateRequest(ctx, CreateRequestInput{WorkspaceID: "ws", Text: strings.Repeat("x", domain.MaxTaskBodyBytes+1), IdempotencyKey: "k"}, requestActor, domain.ChannelWebex); !IsTextTooLong(err) {
		t.Fatalf("long text err = %v", err)
	}
	if queue, err := service.Queue(ctx, "", 10); err != nil || len(queue) != 0 {
		t.Fatalf("queue = %#v err=%v", queue, err)
	}
	if fits, created, err := service.CreateRequest(ctx, CreateRequestInput{WorkspaceID: "ws", Text: strings.Repeat("x", domain.MaxTaskBodyBytes), IdempotencyKey: "k"}, requestActor, domain.ChannelWebex); err != nil || !created || len([]rune(fits.Title)) != maxRequestTitleFromText+1 {
		t.Fatalf("at the limit = %#v created=%v err=%v", fits, created, err)
	}
}

func TestRequestsThatRaceEachTakeTheirOwnKey(t *testing.T) {
	ctx := context.Background()
	service, _ := newQueueService(t)
	const posts = 8
	keys := make([]string, posts)
	var wait sync.WaitGroup
	for i := 0; i < posts; i++ {
		wait.Add(1)
		go func(i int) {
			defer wait.Done()
			// Two posts share each idempotency key, as a retry that races its first post does.
			task, _, err := service.CreateRequest(ctx, CreateRequestInput{WorkspaceID: "ws", Text: "Race", IdempotencyKey: string(rune('a' + i/2))}, requestActor, domain.ChannelWebex)
			if err != nil {
				t.Error(err)
				return
			}
			keys[i] = task.Source.Key
		}(i)
	}
	wait.Wait()
	seen := map[string]int{}
	for _, key := range keys {
		seen[key]++
	}
	if len(seen) != posts/2 {
		t.Fatalf("keys = %v", keys)
	}
	for key, count := range seen {
		if count != 2 {
			t.Fatalf("%s was given %d times: %v", key, count, keys)
		}
	}
}

func TestAPollLeavesAQueuedRequestAlone(t *testing.T) {
	ctx := context.Background()
	service, repository := newQueueService(t, jiraCandidate("PM-1", "Low"))
	request, _, err := service.CreateRequest(ctx, CreateRequestInput{WorkspaceID: "ws", Text: "Stay", IdempotencyKey: "stay"}, requestActor, domain.ChannelWebex)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 4; i++ {
		if _, err := service.PollNow(ctx, "ws"); err != nil {
			t.Fatal(err)
		}
	}
	kept, err := repository.GetTask(ctx, request.ID)
	if err != nil || kept.State != domain.TaskRanked || kept.MissedPolls != 0 {
		t.Fatalf("kept = %#v err=%v", kept, err)
	}
	if service.settingsNow(ctx).ReadyCheck(kept) {
		t.Fatal("a request takes no readiness check")
	}
}

func TestARequestFromAChatStartsOnlyWhenAPersonStartsIt(t *testing.T) {
	ctx := context.Background()
	service, repository := newQueueService(t)
	settings, err := service.Settings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	settings.AutoStart = true
	chat, _, err := service.CreateRequest(ctx, CreateRequestInput{WorkspaceID: "ws", Text: "From a chat", IdempotencyKey: "a"}, requestActor, domain.ChannelChat)
	if err != nil || chat.Channel != domain.ChannelChat || chat.StartRequested {
		t.Fatalf("chat = %#v err=%v", chat, err)
	}
	startable := func() string {
		t.Helper()
		task, found, err := service.nextStartable(ctx, settings, "ws")
		if err != nil {
			t.Fatal(err)
		}
		if !found {
			return ""
		}
		return task.Source.Key
	}
	if key := startable(); key != "" {
		t.Fatalf("%s starts on its own", key)
	}
	reset, err := service.ResetTask(ctx, chat.ID, chat.Revision, requestActor)
	if err != nil {
		t.Fatal(err)
	}
	if key := startable(); key != "" {
		t.Fatalf("%s starts on its own after a reset", key)
	}
	if _, err := service.StartTask(ctx, chat.ID, StartTaskInput{ExpectedRevision: reset.Revision, IdempotencyKey: "start"}, requestActor, ""); err != nil {
		t.Fatal(err)
	}
	if key := startable(); key != chat.Source.Key {
		t.Fatalf("startable = %q after a person started %s", key, chat.Source.Key)
	}
	// autoStart still starts a request that a person sent through another channel.
	started, _ := repository.GetTask(ctx, chat.ID)
	if _, err := service.RemoveTask(ctx, chat.ID, started.Revision, requestActor); err != nil {
		t.Fatal(err)
	}
	webex, _, err := service.CreateRequest(ctx, CreateRequestInput{WorkspaceID: "ws", Text: "From a room", IdempotencyKey: "b"}, requestActor, domain.ChannelWebex)
	if err != nil {
		t.Fatal(err)
	}
	if key := startable(); key != webex.Source.Key {
		t.Fatalf("startable = %q, want %s", key, webex.Source.Key)
	}
}
