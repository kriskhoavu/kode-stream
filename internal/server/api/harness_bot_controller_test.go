package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kode-stream/internal/common/models"
	"kode-stream/internal/harness"
	"kode-stream/internal/harness/domain"
	"kode-stream/internal/harness/ports"
	"kode-stream/internal/storage"
)

func serveBot(handler http.Handler, method, path, token, body string) *httptest.ResponseRecorder {
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	handler.ServeHTTP(recorder, request)
	return recorder
}

func newBotHandler(t *testing.T, token string) (http.Handler, *harness.Service) {
	t.Helper()
	repository, closeStore, err := storage.OpenSQLiteHarness(filepath.Join(t.TempDir(), "harness.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = closeStore() })
	seedWaitingPlanApproval(t, repository)
	service := harness.New(harness.Dependencies{Repository: repository, Workspaces: harnessTestWorkspaces{"ws": {ID: "ws"}}, Config: harness.Config{LocalMode: true, BotToken: token}})
	return New(Dependencies{Harness: service}).Routes(), service
}

const botDecision = `{"decision":"approve","reason":"ok","requestId":"msg-1","idempotencyKey":"bot-1","actor":{"personId":"p-1","email":"anna@example.com","displayName":"Anna"}}`

func TestHarnessBotRoutesAuthenticateWithTheBotToken(t *testing.T) {
	unconfigured, _ := newBotHandler(t, "")
	if response := serveBot(unconfigured, http.MethodGet, "/api/harness/bot/status", "anything", ""); response.Code != http.StatusServiceUnavailable || !strings.Contains(response.Body.String(), harness.EnvBotToken) {
		t.Fatalf("no token = %d %s", response.Code, response.Body.String())
	}
	handler, _ := newBotHandler(t, "s3cret")
	for _, token := range []string{"", "wrong", "s3cret-not"} {
		if response := serveBot(handler, http.MethodGet, "/api/harness/bot/status", token, ""); response.Code != http.StatusUnauthorized {
			t.Fatalf("token %q = %d %s", token, response.Code, response.Body.String())
		}
	}
	for _, path := range []string{"/api/harness/bot/status", "/api/harness/bot/queue?limit=5", "/api/harness/bot/approvals", "/api/harness/bot/runs/run-9"} {
		if response := serveBot(handler, http.MethodGet, path, "s3cret", ""); response.Code != http.StatusOK {
			t.Fatalf("%s = %d %s", path, response.Code, response.Body.String())
		}
	}
	unsupported := New(Dependencies{Harness: harness.New(harness.Dependencies{Config: harness.Config{LocalMode: true, BotToken: "s3cret"}})}).Routes()
	if response := serveBot(unsupported, http.MethodGet, "/api/harness/bot/status", "s3cret", ""); response.Code != http.StatusServiceUnavailable {
		t.Fatalf("unsupported = %d %s", response.Code, response.Body.String())
	}
}

func TestHarnessBotDecisionsReplayConflictAndRecordWebex(t *testing.T) {
	handler, _ := newBotHandler(t, "s3cret")
	stale := serveBot(handler, http.MethodPost, "/api/harness/bot/approvals/apr-9/decide", "s3cret", strings.Replace(botDecision, `"idempotencyKey":"bot-1"`, `"idempotencyKey":"bot-0","expectedRevision":4`, 1))
	if stale.Code != http.StatusConflict || !strings.Contains(stale.Body.String(), `"code":"conflict"`) {
		t.Fatalf("stale = %d %s", stale.Code, stale.Body.String())
	}
	noActor := serveBot(handler, http.MethodPost, "/api/harness/bot/runs/run-9/decision", "s3cret", `{"decision":"approve","idempotencyKey":"bot-x"}`)
	if noActor.Code != http.StatusBadRequest {
		t.Fatalf("no actor = %d %s", noActor.Code, noActor.Body.String())
	}
	first := serveBot(handler, http.MethodPost, "/api/harness/bot/runs/run-9/decision", "s3cret", botDecision)
	if first.Code != http.StatusOK || !strings.Contains(first.Body.String(), `"channel":"webex"`) || !strings.Contains(first.Body.String(), `"actorId":"webex:p-1"`) || !strings.Contains(first.Body.String(), `"displayName":"Anna"`) {
		t.Fatalf("first = %d %s", first.Code, first.Body.String())
	}
	replay := serveBot(handler, http.MethodPost, "/api/harness/bot/runs/run-9/decision", "s3cret", botDecision)
	if replay.Code != http.StatusOK || replay.Body.String() != first.Body.String() {
		t.Fatalf("replay = %d %s", replay.Code, replay.Body.String())
	}
	replayByApproval := serveBot(handler, http.MethodPost, "/api/harness/bot/approvals/apr-9/decide", "s3cret", botDecision)
	if replayByApproval.Code != http.StatusOK {
		t.Fatalf("replay by approval = %d %s", replayByApproval.Code, replayByApproval.Body.String())
	}
	other := serveBot(handler, http.MethodPost, "/api/harness/bot/approvals/apr-9/decide", "s3cret", strings.Replace(botDecision, "bot-1", "bot-2", 1))
	if other.Code != http.StatusConflict || !strings.Contains(other.Body.String(), `"code":"already_decided"`) {
		t.Fatalf("other key = %d %s", other.Code, other.Body.String())
	}
	nothing := serveBot(handler, http.MethodPost, "/api/harness/bot/runs/run-9/decision", "s3cret", strings.Replace(botDecision, "bot-1", "bot-3", 1))
	if nothing.Code != http.StatusNotFound {
		t.Fatalf("no waiting approval = %d %s", nothing.Code, nothing.Body.String())
	}
	missing := serveBot(handler, http.MethodPost, "/api/harness/bot/runs/run-404/decision", "s3cret", strings.Replace(botDecision, "bot-1", "bot-4", 1))
	if missing.Code != http.StatusNotFound {
		t.Fatalf("missing run = %d %s", missing.Code, missing.Body.String())
	}
}

type recordingNotifier struct{}

func (recordingNotifier) Deliver(context.Context, ports.Delivery) error { return nil }

type botKeyScout struct{ reads int }

func (s *botKeyScout) Kind() domain.SourceKind { return domain.SourceJira }
func (s *botKeyScout) Enabled(models.WorkspaceConfig, domain.WorkspaceSettings) bool {
	return true
}
func (s *botKeyScout) Poll(context.Context, models.WorkspaceConfig, domain.WorkspaceSettings) ([]domain.Candidate, error) {
	return nil, nil
}
func (s *botKeyScout) ReadKey(_ context.Context, workspace models.WorkspaceConfig, _ domain.WorkspaceSettings, key string) (domain.Candidate, error) {
	s.reads++
	if key != "PM-9" {
		return domain.Candidate{}, errors.New("Jira has no issue " + key)
	}
	return domain.Candidate{WorkspaceID: workspace.ID, Source: domain.Source{Kind: domain.SourceJira, Key: key, URL: "https://jira.example.com/browse/PM-9"}, Title: "Export the queue", Body: "Ticket text the harness read itself."}, nil
}

func TestHarnessBotCreatesATaskByKey(t *testing.T) {
	repository, closeStore, err := storage.OpenSQLiteHarness(filepath.Join(t.TempDir(), "harness.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = closeStore() })
	scout := &botKeyScout{}
	service := harness.New(harness.Dependencies{Repository: repository, Workspaces: harnessTestWorkspaces{"ws": {ID: "ws"}}, Scouts: []ports.Scout{scout}, Notifier: &recordingNotifier{}, Config: harness.Config{LocalMode: true, BotToken: "s3cret"}})
	settings := domain.DefaultSettings()
	settings.Workspaces = []domain.WorkspaceSettings{{WorkspaceID: "ws"}}
	if _, err := service.SaveSettings(context.Background(), settings, 0, domain.Actor{}); err != nil {
		t.Fatal(err)
	}
	handler := New(Dependencies{Harness: service}).Routes()
	const body = `{"workspaceId":"ws","key":"PM-9","startNow":false,"idempotencyKey":"msg-1","person":{"personId":"p-1","email":"anna@example.com","displayName":"Anna"}}`

	created := serveBot(handler, http.MethodPost, "/api/harness/bot/tasks", "s3cret", body)
	if created.Code != http.StatusCreated {
		t.Fatalf("create = %d %s", created.Code, created.Body.String())
	}
	var task domain.Task
	_ = json.Unmarshal(created.Body.Bytes(), &task)
	if task.Title != "Export the queue" || task.Source.Key != "PM-9" || task.Body != "" {
		t.Fatalf("task = %#v", task)
	}
	stored, _ := repository.GetTask(context.Background(), task.ID)
	if stored.Body != "Ticket text the harness read itself." {
		t.Fatalf("stored body = %q", stored.Body)
	}
	events, _ := repository.EventsAfter(context.Background(), 0, 100)
	createdEvents := 0
	for _, event := range events {
		if event.Kind == domain.EventTaskCreated {
			createdEvents++
			if event.Actor == nil || event.Actor.ActorID != "webex:p-1" {
				t.Fatalf("task.created actor = %#v", event.Actor)
			}
		}
	}
	if createdEvents != 1 {
		t.Fatalf("task.created events = %d", createdEvents)
	}
	if due, _ := repository.DueNotifications(context.Background(), time.Now().Add(time.Hour), 10); len(due) != 1 {
		t.Fatalf("outbox = %d, want task.created queued for the webhook", len(due))
	}

	replay := serveBot(handler, http.MethodPost, "/api/harness/bot/tasks", "s3cret", body)
	var again domain.Task
	_ = json.Unmarshal(replay.Body.Bytes(), &again)
	if replay.Code != http.StatusOK || again.ID != task.ID || scout.reads != 1 {
		t.Fatalf("replay = %d %s reads = %d", replay.Code, replay.Body.String(), scout.reads)
	}

	cases := []struct {
		name, token, body string
		code              int
	}{
		{"unknown workspace", "s3cret", `{"workspaceId":"nope","key":"PM-9","idempotencyKey":"msg-2","person":{"personId":"p-1"}}`, http.StatusNotFound},
		{"unreadable key", "s3cret", `{"workspaceId":"ws","key":"PM-404","idempotencyKey":"msg-3","person":{"personId":"p-1"}}`, http.StatusUnprocessableEntity},
		{"missing person", "s3cret", `{"workspaceId":"ws","key":"PM-9","idempotencyKey":"msg-4","person":{}}`, http.StatusBadRequest},
		{"wrong token", "wrong", body, http.StatusUnauthorized},
	}
	for _, tc := range cases {
		if response := serveBot(handler, http.MethodPost, "/api/harness/bot/tasks", tc.token, tc.body); response.Code != tc.code {
			t.Fatalf("%s = %d %s", tc.name, response.Code, response.Body.String())
		}
	}
}

func TestHarnessBotCreatesARequestFromText(t *testing.T) {
	repository, closeStore, err := storage.OpenSQLiteHarness(filepath.Join(t.TempDir(), "harness.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = closeStore() })
	service := harness.New(harness.Dependencies{Repository: repository, Workspaces: harnessTestWorkspaces{"ws": {ID: "ws"}}, Notifier: &recordingNotifier{}, Config: harness.Config{LocalMode: true, BotToken: "s3cret"}})
	settings := domain.DefaultSettings()
	settings.Workspaces = []domain.WorkspaceSettings{{WorkspaceID: "ws"}}
	if _, err := service.SaveSettings(context.Background(), settings, 0, domain.Actor{}); err != nil {
		t.Fatal(err)
	}
	handler := New(Dependencies{Harness: service}).Routes()
	const path = "/api/harness/bot/requests"
	const body = `{"workspaceId":"ws","text":"Add a goodbye to greet.\nKeep hello as it is.","askQuestions":false,"idempotencyKey":"msg-1","person":{"personId":"p-1","displayName":"Anna"}}`

	created := serveBot(handler, http.MethodPost, path, "s3cret", body)
	if created.Code != http.StatusCreated {
		t.Fatalf("create = %d %s", created.Code, created.Body.String())
	}
	var task domain.Task
	_ = json.Unmarshal(created.Body.Bytes(), &task)
	if task.Source.Kind != domain.SourceRequest || task.Source.Key != "REQ-1" || task.Title != "Add a goodbye to greet." || task.Body != "" || task.AskQuestions == nil || *task.AskQuestions {
		t.Fatalf("task = %#v", task)
	}
	stored, _ := repository.GetTask(context.Background(), task.ID)
	if stored.Body != "Add a goodbye to greet.\nKeep hello as it is." {
		t.Fatalf("stored body = %q", stored.Body)
	}
	events, _ := repository.EventsAfter(context.Background(), 0, 100)
	createdEvents := 0
	for _, event := range events {
		if event.Kind == domain.EventTaskCreated {
			createdEvents++
			if event.Actor == nil || event.Actor.ActorID != "webex:p-1" {
				t.Fatalf("task.created actor = %#v", event.Actor)
			}
		}
	}
	if createdEvents != 1 {
		t.Fatalf("task.created events = %d", createdEvents)
	}
	if due, _ := repository.DueNotifications(context.Background(), time.Now().Add(time.Hour), 10); len(due) != 1 {
		t.Fatalf("outbox = %d, want task.created queued for the webhook", len(due))
	}

	replay := serveBot(handler, http.MethodPost, path, "s3cret", body)
	var again domain.Task
	_ = json.Unmarshal(replay.Body.Bytes(), &again)
	if replay.Code != http.StatusOK || again.ID != task.ID {
		t.Fatalf("replay = %d %s", replay.Code, replay.Body.String())
	}

	started := serveBot(handler, http.MethodPost, path, "s3cret", `{"workspaceId":"ws","title":"Named","text":"Body","startNow":true,"idempotencyKey":"msg-2","person":{"personId":"p-1"}}`)
	var second domain.Task
	_ = json.Unmarshal(started.Body.Bytes(), &second)
	if started.Code != http.StatusCreated || second.Source.Key != "REQ-2" || second.Title != "Named" || !second.StartRequested {
		t.Fatalf("started = %d %s", started.Code, started.Body.String())
	}

	long := `{"workspaceId":"ws","text":"` + strings.Repeat("x", domain.MaxTaskBodyBytes+1) + `","idempotencyKey":"msg-3","person":{"personId":"p-1"}}`
	cases := []struct {
		name, token, body string
		code              int
		errorCode         string
	}{
		{"unknown workspace", "s3cret", `{"workspaceId":"nope","text":"x","idempotencyKey":"msg-4","person":{"personId":"p-1"}}`, http.StatusNotFound, "not_found"},
		{"text too long", "s3cret", long, http.StatusUnprocessableEntity, "text_too_long"},
		{"missing text", "s3cret", `{"workspaceId":"ws","idempotencyKey":"msg-5","person":{"personId":"p-1"}}`, http.StatusBadRequest, "invalid_request"},
		{"missing workspace", "s3cret", `{"text":"x","idempotencyKey":"msg-6","person":{"personId":"p-1"}}`, http.StatusBadRequest, "invalid_request"},
		{"missing person", "s3cret", `{"workspaceId":"ws","text":"x","idempotencyKey":"msg-7","person":{}}`, http.StatusBadRequest, "invalid_request"},
		{"missing key", "s3cret", `{"workspaceId":"ws","text":"x","person":{"personId":"p-1"}}`, http.StatusBadRequest, "invalid_request"},
		{"a key the route does not take", "s3cret", `{"workspaceId":"ws","text":"x","key":"PM-1","idempotencyKey":"msg-8","person":{"personId":"p-1"}}`, http.StatusBadRequest, ""},
		{"wrong token", "wrong", body, http.StatusUnauthorized, "unauthorized"},
		{"no token", "", body, http.StatusUnauthorized, "unauthorized"},
	}
	for _, tc := range cases {
		response := serveBot(handler, http.MethodPost, path, tc.token, tc.body)
		var answer struct {
			Code string `json:"code"`
		}
		_ = json.Unmarshal(response.Body.Bytes(), &answer)
		if response.Code != tc.code || (tc.errorCode != "" && answer.Code != tc.errorCode) {
			t.Fatalf("%s = %d %s", tc.name, response.Code, response.Body.String())
		}
	}
	if queue, _ := service.Queue(context.Background(), "", 10); len(queue) != 2 {
		t.Fatalf("queue = %d tasks, want the two requests", len(queue))
	}
}
