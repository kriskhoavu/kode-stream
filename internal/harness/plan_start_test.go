package harness

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	appgit "kode-stream/internal/git"
	"kode-stream/internal/harness/domain"
	"kode-stream/internal/harness/ports"
)

type fakePlans struct {
	plan  ports.PlanOnBranch
	found bool
}

func (f fakePlans) PlanOnBranch(context.Context, string, string) (ports.PlanOnBranch, bool, error) {
	return f.plan, f.found, nil
}

// PlanAt shows the plan at its own folder.
func (f fakePlans) PlanAt(_ context.Context, _, _, path string) (string, bool, error) {
	return f.plan.Branch, f.plan.Path != "" && f.plan.Path == path, nil
}

// commitPlanBranch commits a plan for PM-7 on feature/PM-7 and returns to main.
func commitPlanBranch(t *testing.T, repo string) string {
	t.Helper()
	runGit(t, repo, "checkout", "-q", "-b", "feature/PM-7")
	if err := os.MkdirAll(filepath.Join(repo, "plans", "platform", "PM-7"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repo, "plans", "platform", "PM-7", "README.md"), []byte("# Export\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	runGit(t, repo, "add", ".")
	runGit(t, repo, "commit", "-q", "-m", "plan")
	commit, err := appgit.New().RevParseContext(context.Background(), repo, "HEAD")
	if err != nil {
		t.Fatal(err)
	}
	runGit(t, repo, "checkout", "-q", "main")
	return commit
}

func TestARunContinuesAPlanFromTheBranchThatHoldsIt(t *testing.T) {
	fixture := newPipeline(t, happyScript)
	commit := commitPlanBranch(t, fixture.workspace.Path)
	fixture.service.plans = fakePlans{plan: ports.PlanOnBranch{Branch: "feature/PM-7", Commit: commit, Path: "plans/platform/PM-7"}, found: true}
	fixture.settle(t)

	view := fixture.run(t)
	if view.BaseCommit != commit || view.StartBranch != "feature/PM-7" || view.ContinuedPlan != "plans/platform/PM-7" || !strings.HasPrefix(view.Branch, "harness/PM-7-") {
		t.Fatalf("run = base %s, start %q, plan %q, branch %q", view.BaseCommit, view.StartBranch, view.ContinuedPlan, view.Branch)
	}
	if _, err := os.Stat(filepath.Join(view.WorktreePath, "plans", "platform", "PM-7", "README.md")); err != nil {
		t.Fatalf("the worktree does not hold the plan: %v", err)
	}
	brief := fixture.engine.brief(domain.RolePlanner, 0)
	for _, want := range []string{"already exists in `plans/platform/PM-7`", "Continue that plan in place", "cut from `feature/PM-7`"} {
		if !strings.Contains(brief, want) {
			t.Fatalf("planner brief lacks %q:\n%s", want, brief)
		}
	}
}

func TestARunWithoutAPlanOnABranchStartsFromTheBaseline(t *testing.T) {
	for name, plans := range map[string]ports.Plans{"no locator": nil, "no plan off the checkout": fakePlans{}} {
		t.Run(name, func(t *testing.T) {
			fixture := newPipeline(t, happyScript)
			commitPlanBranch(t, fixture.workspace.Path)
			fixture.service.plans = plans
			main, err := appgit.New().RevParseContext(context.Background(), fixture.workspace.Path, "main")
			if err != nil {
				t.Fatal(err)
			}
			fixture.settle(t)

			view := fixture.run(t)
			if view.BaseCommit != main || view.StartBranch != "" || view.ContinuedPlan != "" {
				t.Fatalf("run = base %s, start %q, plan %q; want main", view.BaseCommit, view.StartBranch, view.ContinuedPlan)
			}
			brief := fixture.engine.brief(domain.RolePlanner, 0)
			if !strings.Contains(brief, "Write an implementation plan") || !strings.Contains(brief, "cut from `main`") {
				t.Fatalf("planner brief:\n%s", brief)
			}
		})
	}
}
