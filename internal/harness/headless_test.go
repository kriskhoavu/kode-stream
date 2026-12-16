package harness

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"kode-stream/internal/harness/domain"
	"kode-stream/internal/harness/ports"
)

func TestASharedServerTakesATaskFromCreateToHandOff(t *testing.T) {
	ctx := context.Background()
	fixture := newPipeline(t, happyScript, func(settings *domain.Settings) { settings.RequireReview = true })
	origin := withOrigin(t, fixture)
	fixture.service.config = Config{SharedServer: true}
	withProfiles(t, fixture.service, "claude-subscription: {token: made-up}\n")
	pulls := &fakePulls{}
	fixture.service.pulls = []ports.PullRequests{pulls}
	person := domain.Actor{ActorID: "user-7", DisplayName: "Pat", Email: "pat@example.com"}
	if _, err := fixture.service.DismissTask(ctx, fixture.task.ID, "not this one", fixture.task.Revision, person); err != nil {
		t.Fatal(err)
	}

	// Someone moves main at the remote after the server cloned it. The run must start from the remote's tip.
	upstream := filepath.Join(t.TempDir(), "upstream")
	runGit(t, filepath.Dir(upstream), "clone", "-q", origin, upstream)
	writeIn(t, upstream, "UPSTREAM.md", "moved on\n")
	runGit(t, upstream, "add", ".")
	runGit(t, upstream, "-c", "user.name=Other", "-c", "user.email=other@example.com", "commit", "-q", "-m", "upstream moved")
	runGit(t, upstream, "push", "-q", "origin", "main")
	tip := strings.TrimSpace(gitOutput(t, upstream, "rev-parse", "HEAD"))

	task, err := fixture.service.CreateTask(ctx, CreateTaskInput{WorkspaceID: "ws", Key: "PM-9", Title: "Headless export", StartNow: true, IdempotencyKey: "create-1"}, person, domain.ChannelDashboard)
	if err != nil || !task.StartRequested {
		t.Fatalf("create = %#v err=%v", task, err)
	}
	fixture.task = task
	fixture.settle(t)
	if run := fixture.run(t); run.BaseCommit != tip {
		t.Fatalf("the run started from %s, want the remote's tip %s", run.BaseCommit, tip)
	}
	plan := fixture.waiting(t)
	decided, err := fixture.service.Decide(ctx, plan.ID, DecideInput{Decision: DecisionApprove, IdempotencyKey: "plan", Actor: person, Channel: domain.ChannelDashboard})
	if err != nil || decided.DecidedBy == nil || decided.DecidedBy.ActorID != "user-7" || decided.Channel != domain.ChannelDashboard {
		t.Fatalf("plan decision = %#v err=%v", decided, err)
	}
	fixture.settle(t)
	review := fixture.waiting(t)
	if review.Gate != domain.GateReview {
		t.Fatalf("waiting gate = %s", review.Gate)
	}
	if _, err := fixture.service.Decide(ctx, review.ID, DecideInput{Decision: DecisionApprove, IdempotencyKey: "review", Actor: person, Channel: domain.ChannelDashboard}); err != nil {
		t.Fatal(err)
	}
	fixture.settle(t)
	view := fixture.run(t)
	if view.State != domain.RunPassed || len(pulls.requests) != 1 {
		t.Fatalf("run = %s requests = %d", view.State, len(pulls.requests))
	}
	pushed := gitOutput(t, origin, "log", "--format=%s", "feature/"+strings.TrimPrefix(view.Branch, "harness/"))
	if !strings.Contains(pushed, "upstream moved") {
		t.Fatalf("the handed-off branch lacks the remote's tip:\n%s", pushed)
	}
}

// The harness runs on every server that has a store, with sign-in and without.
func TestTheHarnessRunsOnEveryServerWithAStore(t *testing.T) {
	for _, shared := range []bool{false, true} {
		service := New(Dependencies{Repository: newTestRepository(t), Workspaces: fakeWorkspaces{"ws": {ID: "ws"}}, Config: Config{SharedServer: shared}})
		if _, err := service.CreateTask(context.Background(), CreateTaskInput{WorkspaceID: "ws", Key: "PM-1"}, domain.Actor{}, domain.ChannelDashboard); err != nil {
			t.Fatalf("shared server %v: create err = %v", shared, err)
		}
		status, err := service.Status(context.Background())
		if err != nil || !status.StorageSupported {
			t.Fatalf("shared server %v: status = %#v err=%v", shared, status, err)
		}
	}
}
