package harness

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"kode-stream/internal/harness/domain"
	"kode-stream/internal/harness/ports"
	"kode-stream/internal/harness/profiles"
)

func envOf(values map[string]string) func(string) string {
	return func(name string) string { return values[name] }
}

// withProfiles gives a service the embedded catalog and a providers file of made-up values.
func withProfiles(t *testing.T, service *Service, providers string) *profiles.Set {
	t.Helper()
	catalog, err := profiles.Load([]string{"claudecode", "codex", "opencode"})
	if err != nil {
		t.Fatal(err)
	}
	values, err := profiles.ParseProviders([]byte(providers), catalog)
	if err != nil {
		t.Fatal(err)
	}
	service.profiles = profiles.NewSet(catalog, values, t.TempDir())
	return service.profiles
}

func TestAHeadlessEngineNeedsOneConfiguredProfile(t *testing.T) {
	cases := []struct {
		name      string
		providers string
		problem   string
	}{
		{"none", "", "Engine claudecode has no configured profile. Give one of claude-api, claude-subscription in the providers file."},
		{"one", "claude-subscription: {token: made-up-oauth}\n", ""},
		{"two", "claude-subscription: {token: made-up-oauth}\nclaude-api: {apiKey: made-up-api}\n", "Engine claudecode: 2 configured profiles: claude-api, claude-subscription. Name one as the role's profile."},
		{"one not configured", "claude-api: {}\n", "Engine claudecode has no configured profile."},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			fixture := newPipeline(t, happyScript)
			fixture.service.config = Config{Headless: true}
			withProfiles(t, fixture.service, tc.providers)
			status, err := fixture.service.Status(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			engine := status.Engines[0]
			if !strings.HasPrefix(engine.Problem, tc.problem) || (tc.problem == "") != (engine.Problem == "") {
				t.Fatalf("problem = %q, want %q", engine.Problem, tc.problem)
			}
			if data, _ := json.Marshal(status); strings.Contains(string(data), "made-up") {
				t.Fatalf("the status shows a value: %s", data)
			}
			if blocked := fixture.service.blockedEngines(); (len(blocked) == 0) != (tc.problem == "") {
				t.Fatalf("blocked = %v", blocked)
			}
		})
	}
	local := newPipeline(t, happyScript)
	if problem := local.service.engineProblem("claudecode"); problem != "" {
		t.Fatalf("local mode without a providers file runs on the CLI's own sign-in, problem = %q", problem)
	}
}

func TestTheCostBasisFollowsTheProfile(t *testing.T) {
	service := New(Dependencies{Config: Config{Headless: true}})
	withProfiles(t, service, "")
	for profile, want := range map[string]domain.CostBasis{
		"claude-subscription": domain.CostEstimated,
		"claude-api":          domain.CostBilled,
		"codex-api":           domain.CostBilled,
		"":                    domain.CostEstimated,
	} {
		if got := service.costBasis(profile); got != want {
			t.Fatalf("%s: basis = %s, want %s", profile, got, want)
		}
	}
}

func TestAChildOfARunHoldsItsProfileAndNoOtherCredential(t *testing.T) {
	ctx := context.Background()
	fixture := newPipeline(t, happyScript)
	fixture.service.config = Config{Headless: true}
	withProfiles(t, fixture.service, "claude-api: {apiKey: made-up-claude}\ncodex-api: {apiKey: made-up-codex}\n")
	if err := fixture.service.dispatchCycle(ctx); err != nil {
		t.Fatal(err)
	}
	if err := fixture.service.roleCycle(ctx, domain.RoleKeyPlanner); err != nil {
		t.Fatal(err)
	}
	done := waitAgentRun(t, fixture, domain.AgentSucceeded)
	if done.CostBasis != domain.CostBilled {
		t.Fatalf("cost basis = %q", done.CostBasis)
	}
	fixture.engine.mu.Lock()
	envs := fixture.engine.envs[domain.RolePlanner]
	fixture.engine.mu.Unlock()
	if len(envs) != 1 || len(envs[0]) != 1 || envs[0]["ANTHROPIC_API_KEY"] != "made-up-claude" {
		t.Fatalf("the planner received %v", envs)
	}
}

func authFailureScript(role domain.Role, call int, invocation ports.Invocation) (map[string]any, ports.Result) {
	return nil, ports.Result{IsError: true, StopReason: "success", ExitCode: 1, FinalText: "Invalid API key · Please run /login"}
}

func TestAnAuthFailureStopsTheProfileUntilRestart(t *testing.T) {
	ctx := context.Background()
	fixture := newPipeline(t, authFailureScript)
	notifier := &fakeNotifier{}
	fixture.service.notifier = notifier
	fixture.service.config = Config{Headless: true}
	withProfiles(t, fixture.service, "claude-subscription: {token: made-up}\n")
	if err := fixture.service.dispatchCycle(ctx); err != nil {
		t.Fatal(err)
	}
	if err := fixture.service.roleCycle(ctx, domain.RoleKeyPlanner); err != nil {
		t.Fatal(err)
	}
	failed := waitAgentRun(t, fixture, domain.AgentFailed)
	if failed.CostBasis != domain.CostEstimated {
		t.Fatalf("cost basis = %q", failed.CostBasis)
	}
	events, _ := fixture.repository.EventsAfter(ctx, 0, 1000)
	unavailable := 0
	for _, event := range events {
		if event.Kind == domain.EventEngineUnavailable {
			unavailable++
			if text := string(event.Payload); !strings.Contains(text, `"profile":"claude-subscription"`) || !strings.Contains(text, `"fields":["token"]`) || strings.Contains(text, "made-up") {
				t.Fatalf("payload = %s", text)
			}
		}
	}
	if unavailable != 1 {
		t.Fatalf("engine.unavailable events = %d", unavailable)
	}
	due, _ := fixture.repository.DueNotifications(ctx, time.Now().Add(time.Hour), 100)
	if len(due) == 0 {
		t.Fatal("engine.unavailable reached no outbox")
	}
	status, _ := fixture.service.Status(ctx)
	if !strings.Contains(status.Engines[0].Problem, "Profile claude-subscription failed authentication with token") {
		t.Fatalf("problem = %q", status.Engines[0].Problem)
	}

	queued := domain.AgentRun{ID: "agt-next", RunID: failed.RunID, StageID: failed.StageID, Role: domain.RolePlanner, Engine: "claudecode", State: domain.AgentQueued, QueuedAt: time.Now().UTC()}
	if err := fixture.repository.InsertAgentRun(ctx, queued); err != nil {
		t.Fatal(err)
	}
	calls := fixture.engine.calls[domain.RolePlanner]
	if err := fixture.service.roleCycle(ctx, domain.RoleKeyPlanner); err != nil {
		t.Fatal(err)
	}
	if again, _ := fixture.repository.GetAgentRun(ctx, queued.ID); again.State != domain.AgentQueued || fixture.engine.calls[domain.RolePlanner] != calls {
		t.Fatalf("the harness started a run on an unavailable engine: %s", again.State)
	}
}

func TestTheDailyBudgetStopsNewAgentRuns(t *testing.T) {
	ctx := context.Background()
	fixture := newPipeline(t, happyScript)
	fixture.service.config.DailyBudgetUSD = 5
	now := time.Now().UTC()
	spent := func(id string, cost float64, basis domain.CostBasis) {
		run := domain.AgentRun{ID: id, RunID: "run-old", StageID: "stg-old", Role: domain.RolePlanner, Engine: "claudecode", State: domain.AgentSucceeded, CostUSD: cost, CostBasis: basis, QueuedAt: now, FinishedAt: &now}
		if err := fixture.repository.InsertAgentRun(ctx, run); err != nil {
			t.Fatal(err)
		}
	}
	spent("agt-estimated", 50, domain.CostEstimated)
	status, err := fixture.service.Status(ctx)
	if err != nil || status.Budget == nil || status.Budget.Reached || status.Budget.BilledTodayUSD != 0 {
		t.Fatalf("budget = %#v err=%v", status.Budget, err)
	}
	spent("agt-billed", 5, domain.CostBilled)
	status, _ = fixture.service.Status(ctx)
	if !status.Budget.Reached || status.Budget.BilledTodayUSD != 5 {
		t.Fatalf("budget = %#v", status.Budget)
	}
	if err := fixture.service.dispatchCycle(ctx); err != nil {
		t.Fatal(err)
	}
	if err := fixture.service.roleCycle(ctx, domain.RoleKeyPlanner); err != nil {
		t.Fatal(err)
	}
	running, _ := fixture.repository.ListAgentRuns(ctx, domain.AgentRunFilter{States: []domain.AgentRunState{domain.AgentRunning}})
	queued, _ := fixture.repository.ListAgentRuns(ctx, domain.AgentRunFilter{States: []domain.AgentRunState{domain.AgentQueued}})
	if len(running) != 0 || len(queued) != 1 {
		t.Fatalf("running = %d queued = %d after the budget was reached", len(running), len(queued))
	}
}

func TestDailyBudgetReadsAPositiveNumber(t *testing.T) {
	if budget, err := DailyBudget(envOf(map[string]string{})); budget != 0 || err != nil {
		t.Fatalf("unset = %v %v", budget, err)
	}
	if budget, err := DailyBudget(envOf(map[string]string{EnvDailyBudget: "12.5"})); budget != 12.5 || err != nil {
		t.Fatalf("12.5 = %v %v", budget, err)
	}
	for _, bad := range []string{"-1", "0", "ten"} {
		if _, err := DailyBudget(envOf(map[string]string{EnvDailyBudget: bad})); err == nil {
			t.Fatalf("%q was accepted", bad)
		}
	}
}

func waitAgentRun(t *testing.T, fixture *pipelineFixture, state domain.AgentRunState) domain.AgentRun {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		runs, _ := fixture.repository.ListAgentRuns(context.Background(), domain.AgentRunFilter{States: []domain.AgentRunState{state}})
		fixture.service.mu.Lock()
		busy := fixture.service.busy[domain.RoleKeyPlanner]
		fixture.service.mu.Unlock()
		if len(runs) > 0 && busy == 0 {
			return runs[0]
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("no agent run reached %s", state)
	return domain.AgentRun{}
}
