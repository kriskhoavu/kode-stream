package harness

import (
	"context"
	"errors"
	"strings"
	"testing"

	appgit "kode-stream/internal/git"
	"kode-stream/internal/harness/domain"
	"kode-stream/internal/harness/ports"
)

const readyPlan = "plans/platform/PM-7"

// checkedPlan is a plan check that also reports what the plan's own Planner would have.
func checkedPlan(verdict string) map[string]any {
	report := map[string]any{"status": "done", "summary": "Adds the export in two phases.", "difficulty": "low", "verdict": verdict}
	if verdict == "changes_requested" {
		report["findings"] = []map[string]any{{"severity": "blocking", "title": "Phase 2 has no verification"}}
	}
	return report
}

// holdReadyPlan gives the fixture's task the plan on feature/PM-7, as a start from the dialog does.
func (p *pipelineFixture) holdReadyPlan(t *testing.T) string {
	t.Helper()
	commit := commitPlanBranch(t, p.workspace.Path)
	p.service.plans = fakePlans{plan: ports.PlanOnBranch{Branch: "feature/PM-7", Path: readyPlan}}
	task, err := p.service.StartTask(context.Background(), p.task.ID, StartTaskInput{ExpectedRevision: p.task.Revision, IdempotencyKey: "ready", Plan: &domain.TaskPlan{Path: readyPlan + "/", Commit: commit[:10]}}, domain.LocalActor, "")
	if err != nil {
		t.Fatal(err)
	}
	if task.Plan == nil || *task.Plan != (domain.TaskPlan{Path: readyPlan, Commit: commit, Branch: "feature/PM-7"}) {
		t.Fatalf("held plan = %+v", task.Plan)
	}
	return commit
}

func (p *pipelineFixture) roles(t *testing.T) []string {
	t.Helper()
	agentRuns, err := p.repository.ListAgentRuns(context.Background(), domain.AgentRunFilter{RunID: p.run(t).ID, Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, agentRun := range agentRuns {
		out = append(out, string(agentRun.Role))
	}
	return out
}

func TestAReadyPlanReachesTheBuildWithNoPlannerAndNoApproval(t *testing.T) {
	fixture := newPipeline(t, func(role domain.Role, call int, invocation ports.Invocation) (map[string]any, ports.Result) {
		if role == domain.RolePlanReviewer {
			return checkedPlan("approve"), ports.Result{Turns: 1, CostUSD: 0.1}
		}
		return planReport(role), ports.Result{Turns: 1, CostUSD: 0.1}
	})
	commit := fixture.holdReadyPlan(t)
	fixture.settle(t)

	view := fixture.run(t)
	if !view.AdoptedPlan || view.PlanPath != readyPlan || view.ContinuedPlan != readyPlan || view.BaseCommit != commit || view.StartBranch != "feature/PM-7" || view.Difficulty != "low" {
		t.Fatalf("run = %#v", view.Run)
	}
	if roles := strings.Join(fixture.roles(t), ","); !strings.HasPrefix(roles, "plan_reviewer,coder,code_reviewer") || strings.Contains(roles, "planner") {
		t.Fatalf("agents = %s", roles)
	}
	plan, approval, build := view.Stages[0], view.Stages[1], view.Stages[2]
	if plan.State != domain.StagePassed || approval.Kind != domain.StagePlanApproval || approval.State != domain.StageSkipped || approval.FinishedAt == nil || build.Kind != domain.StageImplement || build.State != domain.StagePassed {
		t.Fatalf("stages = %s %s %s", plan.State, approval.State, build.State)
	}
	if plan.Ordinal >= approval.Ordinal || approval.Ordinal >= build.Ordinal {
		t.Fatalf("ordinals = %d %d %d", plan.Ordinal, approval.Ordinal, build.Ordinal)
	}
	gates, err := fixture.service.Approvals(context.Background(), domain.ApprovalFilter{TaskID: fixture.task.ID})
	if err != nil {
		t.Fatal(err)
	}
	for _, gate := range gates {
		if gate.Gate == domain.GatePlan {
			t.Fatalf("the plan waited for an approval: %#v", gate)
		}
	}
	check := fixture.engine.brief(domain.RolePlanReviewer, 0)
	for _, want := range []string{"Review the plan in `" + readyPlan + "`", "`difficulty`", "what the plan does", "the build starts from it with no other approval", "round 1 of 3"} {
		if !strings.Contains(check, want) {
			t.Fatalf("plan check brief lacks %q:\n%s", want, check)
		}
	}
}

func TestAReadyPlanTheCheckSendsBackGoesToThePlannerThenWaitsAtTheApproval(t *testing.T) {
	fixture := newPipeline(t, func(role domain.Role, call int, invocation ports.Invocation) (map[string]any, ports.Result) {
		switch {
		case role == domain.RolePlanReviewer && call == 1:
			return checkedPlan("changes_requested"), ports.Result{Turns: 1}
		case role == domain.RolePlanner:
			report := planReport(role)
			delete(report, "summary")
			return report, ports.Result{Turns: 1}
		}
		return planReport(role), ports.Result{Turns: 1}
	})
	fixture.holdReadyPlan(t)
	fixture.settle(t)

	if roles := strings.Join(fixture.roles(t), ","); roles != "plan_reviewer,planner,plan_reviewer" {
		t.Fatalf("agents = %s", roles)
	}
	view := fixture.run(t)
	gate := fixture.waiting(t)
	if len(view.Stages) != 2 || view.Stages[1].State != domain.StageAwaitingApproval || gate.Gate != domain.GatePlan || view.Difficulty != "high" {
		t.Fatalf("stages = %#v gate = %s difficulty = %s", view.Stages, gate.Gate, view.Difficulty)
	}
	planner := fixture.engine.brief(domain.RolePlanner, 0)
	for _, want := range []string{"already exists in `" + readyPlan + "`", "[blocking] Phase 2 has no verification"} {
		if !strings.Contains(planner, want) {
			t.Fatalf("planner brief lacks %q:\n%s", want, planner)
		}
	}
	if second := fixture.engine.brief(domain.RolePlanReviewer, 1); strings.Contains(second, "no other approval") || strings.Contains(second, "`difficulty`") {
		t.Fatalf("the second check still reads the plan as untouched:\n%s", second)
	}
}

func TestAFailedCheckOfAReadyPlanResumesAtTheCheck(t *testing.T) {
	fixture := newPipeline(t, func(role domain.Role, call int, invocation ports.Invocation) (map[string]any, ports.Result) {
		if role == domain.RolePlanReviewer && call <= domain.MaxStageAttempts {
			return nil, ports.Result{IsError: true, StopReason: "error_max_turns"}
		}
		return planReport(role), ports.Result{Turns: 1}
	})
	fixture.holdReadyPlan(t)
	fixture.settle(t)
	resume := fixture.waiting(t)
	if resume.Gate != domain.GateResume {
		t.Fatalf("gate = %s", resume.Gate)
	}
	if _, err := fixture.service.Decide(context.Background(), resume.ID, DecideInput{Decision: DecisionApprove, Reason: "Try again", IdempotencyKey: "resume"}); err != nil {
		t.Fatal(err)
	}
	fixture.settle(t)
	if roles := strings.Join(fixture.roles(t), ","); strings.Contains(roles, "planner") || !strings.Contains(roles, "coder") {
		t.Fatalf("agents = %s", roles)
	}
}

func TestAReadyPlanSentBackFromReviewGoesToThePlanner(t *testing.T) {
	fixture := newPipeline(t, happyScript, func(settings *domain.Settings) { settings.RequireReview = true })
	fixture.holdReadyPlan(t)
	fixture.settle(t)
	review := fixture.waiting(t)
	if review.Gate != domain.GateReview {
		t.Fatalf("gate = %s", review.Gate)
	}
	if _, err := fixture.service.Decide(context.Background(), review.ID, DecideInput{Decision: DecisionReplan, Reason: "Export CSV too", IdempotencyKey: "replan"}); err != nil {
		t.Fatal(err)
	}
	fixture.settle(t)
	if gate := fixture.waiting(t); gate.Gate != domain.GatePlan {
		t.Fatalf("the changed plan did not wait for its approval: %s", gate.Gate)
	}
	if roles := strings.Join(fixture.roles(t), ","); !strings.HasSuffix(roles, "planner,plan_reviewer") {
		t.Fatalf("agents = %s", roles)
	}
}

func TestAStartRefusesAPlanItCannotStartFrom(t *testing.T) {
	ctx := context.Background()
	fixture := newPipeline(t, happyScript)
	commit := commitPlanBranch(t, fixture.workspace.Path)
	main, err := appgit.New().RevParseContext(ctx, fixture.workspace.Path, "main")
	if err != nil {
		t.Fatal(err)
	}
	fixture.service.plans = fakePlans{plan: ports.PlanOnBranch{Branch: "feature/PM-7", Path: readyPlan}}
	for name, test := range map[string]struct {
		plan domain.TaskPlan
		want error
	}{
		"a commit without the plan":  {domain.TaskPlan{Path: readyPlan, Commit: main}, domain.ErrPlanNotCommitted},
		"an unknown commit":          {domain.TaskPlan{Path: readyPlan, Commit: strings.Repeat("a", 40)}, domain.ErrPlanNotCommitted},
		"a name that is no commit":   {domain.TaskPlan{Path: readyPlan, Commit: "feature/PM-7"}, domain.ErrPlanNotCommitted},
		"no commit":                  {domain.TaskPlan{Path: readyPlan}, domain.ErrPlanNotCommitted},
		"a folder of another key":    {domain.TaskPlan{Path: "plans/platform/PM-8", Commit: commit}, domain.ErrPlanNotFound},
		"a folder outside the plans": {domain.TaskPlan{Path: "../" + readyPlan, Commit: commit}, domain.ErrPlanNotFound},
		"no folder":                  {domain.TaskPlan{Commit: commit}, domain.ErrPlanNotFound},
	} {
		if _, err := fixture.service.StartTask(ctx, fixture.task.ID, StartTaskInput{ExpectedRevision: fixture.task.Revision, Plan: &test.plan}, domain.LocalActor, ""); !errors.Is(err, test.want) {
			t.Fatalf("%s: start err = %v, want %v", name, err, test.want)
		}
		if _, err := fixture.service.CreateTask(ctx, CreateTaskInput{WorkspaceID: "ws", Key: "PM-70", StartNow: true, Plan: &test.plan}, domain.LocalActor, domain.ChannelDashboard); !errors.Is(err, test.want) {
			t.Fatalf("%s: create err = %v, want %v", name, err, test.want)
		}
	}
	if task, _ := fixture.repository.GetTask(ctx, fixture.task.ID); task.Plan != nil || task.Revision != fixture.task.Revision {
		t.Fatalf("a refused start changed the task: %+v", task)
	}
	if _, found, _ := fixture.repository.FindTaskBySource(ctx, "", domain.SourceJira, "PM-70"); found {
		t.Fatal("a refused start left a task in the queue")
	}
	fixture.service.plans = nil
	if _, err := fixture.service.StartTask(ctx, fixture.task.ID, StartTaskInput{ExpectedRevision: fixture.task.Revision, Plan: &domain.TaskPlan{Path: readyPlan, Commit: commit}}, domain.LocalActor, ""); !errors.Is(err, domain.ErrPlanNotFound) {
		t.Fatalf("no locator: err = %v", err)
	}
}

func TestAQueuedTaskKeepsItsPlanUntilItRuns(t *testing.T) {
	ctx := context.Background()
	fixture := newPipeline(t, happyScript)
	commit := commitPlanBranch(t, fixture.workspace.Path)
	fixture.service.plans = fakePlans{plan: ports.PlanOnBranch{Branch: "feature/PM-7", Path: readyPlan}}
	plan := &domain.TaskPlan{Path: readyPlan, Commit: commit}
	queued, err := fixture.service.CreateTask(ctx, CreateTaskInput{WorkspaceID: "ws", Key: "PM-9", Plan: plan}, domain.LocalActor, domain.ChannelDashboard)
	if err != nil || queued.StartRequested || queued.Plan == nil || queued.Plan.Commit != commit {
		t.Fatalf("queued = %+v err = %v", queued, err)
	}
	bare, err := fixture.service.CreateTask(ctx, CreateTaskInput{WorkspaceID: "ws", Key: "PM-10"}, domain.LocalActor, domain.ChannelDashboard)
	if err != nil || bare.Plan != nil {
		t.Fatalf("bare = %+v err = %v", bare, err)
	}
	if bare, err = fixture.service.CreateTask(ctx, CreateTaskInput{WorkspaceID: "ws", Key: "PM-10", Plan: plan}, domain.LocalActor, domain.ChannelDashboard); err != nil || bare.Plan == nil || bare.StartRequested {
		t.Fatalf("a plan handed to a queued task = %+v err = %v", bare, err)
	}
	started, err := fixture.service.StartTask(ctx, queued.ID, StartTaskInput{ExpectedRevision: queued.Revision}, domain.LocalActor, "")
	if err != nil || !started.StartRequested || started.Plan == nil || started.Plan.Commit != commit {
		t.Fatalf("a start without a plan dropped the held one: %+v err = %v", started, err)
	}
	reset, err := fixture.service.ResetTask(ctx, started.ID, started.Revision, domain.LocalActor)
	if err != nil || reset.Plan == nil {
		t.Fatalf("reset = %+v err = %v", reset, err)
	}
}
