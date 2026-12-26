package workstream

import (
	"context"
	"errors"
	"kode-stream/internal/storage/storagetest"
	"os"
	"os/exec"
	"testing"

	"kode-stream/internal/common/models"
	fileaccess "kode-stream/internal/filesystem/content"
	gitadapter "kode-stream/internal/git"
	appitem "kode-stream/internal/item"
	itemindex "kode-stream/internal/item/index"
	itemwriter "kode-stream/internal/item/writer"
	"kode-stream/internal/workspace/registry"
	"kode-stream/internal/workspace/scanner"
)

type planBranchFixture struct {
	clone     string
	pusher    string
	service   *Service
	index     itemindex.Repository
	registry  registry.Repository
	git       *gitadapter.GitAdapter
	workspace models.WorkspaceConfig
}

func newPlanBranchFixture(t *testing.T) planBranchFixture {
	t.Helper()
	_, clone, pusher := newWorkstreamClone(t)
	git := gitadapter.New()
	appState := storagetest.Open(t, git)
	reg := appState.Workspaces
	workspace, err := reg.Create(models.WorkspaceInput{Name: "Workspace", Path: clone, BaselineBranch: "main", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}
	idx := appState.Items
	return planBranchFixture{clone: clone, pusher: pusher, service: New(reg, idx, scanner.New(git), git), index: idx, registry: reg, git: git, workspace: workspace}
}

// commitPlanOnBranch commits a plan on a new branch at a fixed time and returns to main.
func commitPlanOnBranch(t *testing.T, repo, branch, key, title, date string) {
	t.Helper()
	workstreamGitRun(t, repo, "checkout", "-q", "-B", branch, "main")
	writeWorkstreamGitFile(t, repo, "plans/platform/"+key+"/README.md", "# "+title+"\n")
	workstreamGitRun(t, repo, "add", ".")
	cmd := exec.Command("git", "-C", repo, "commit", "-q", "-m", "plan "+key)
	cmd.Env = append(os.Environ(), "GIT_COMMITTER_DATE="+date, "GIT_AUTHOR_DATE="+date)
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("commit: %v: %s", err, output)
	}
	workstreamGitRun(t, repo, "checkout", "-q", "main")
}

func planByKey(items []models.ItemSummary, key string) (models.ItemSummary, bool) {
	for _, item := range items {
		if item.Identifier == key {
			return item, true
		}
	}
	return models.ItemSummary{}, false
}

func TestCheckoutShowsPlansOnLocalAndOriginBranches(t *testing.T) {
	f := newPlanBranchFixture(t)
	commitPlanOnBranch(t, f.clone, "harness/PM-010-x", "PM-010", "Harness plan", "2026-01-01T00:00:00Z")
	commitPlanOnBranch(t, f.pusher, "feature/PM-011-y", "PM-011", "Feature plan", "2026-01-02T00:00:00Z")
	commitPlanOnBranch(t, f.pusher, "spike/PM-012", "PM-012", "Unmatched plan", "2026-01-03T00:00:00Z")
	workstreamGitRun(t, f.pusher, "push", "-q", "origin", "feature/PM-011-y", "spike/PM-012")

	result, err := f.service.LoadCheckout(f.workspace.ID, true)
	if err != nil {
		t.Fatal(err)
	}
	if result.ItemCount != 3 || len(result.Warnings) != 0 {
		t.Fatalf("items %d, warnings %v; want PM-001, PM-010 and PM-011", result.ItemCount, result.Warnings)
	}
	checkout, _ := planByKey(result.Items, "PM-001")
	if checkout.Branch != "main" || !checkout.Editable {
		t.Fatalf("checkout plan = branch %q, editable %v", checkout.Branch, checkout.Editable)
	}
	harness, ok := planByKey(result.Items, "PM-010")
	if !ok || harness.Branch != "harness/PM-010-x" || harness.Editable || harness.SourceMode != "snapshot" {
		t.Fatalf("harness plan = %+v", harness)
	}
	feature, ok := planByKey(result.Items, "PM-011")
	if !ok || feature.Branch != "origin/feature/PM-011-y" || feature.BranchRef != "refs/remotes/origin/feature/PM-011-y" || feature.Editable {
		t.Fatalf("feature plan = %+v", feature)
	}
	if _, ok := planByKey(result.Items, "PM-012"); ok {
		t.Fatal("a plan on a branch no pattern names shows")
	}
}

func TestCheckoutPlanWinsOverABranchAndTheNewestBranchWinsBetweenBranches(t *testing.T) {
	f := newPlanBranchFixture(t)
	commitPlanOnBranch(t, f.clone, "feature/PM-001-again", "PM-001", "Branch copy", "2030-01-01T00:00:00Z")
	commitPlanOnBranch(t, f.clone, "harness/PM-020-old", "PM-020", "Older", "2026-01-01T00:00:00Z")
	commitPlanOnBranch(t, f.clone, "feature/PM-020-new", "PM-020", "Newer", "2026-02-01T00:00:00Z")

	result, err := f.service.LoadCheckout(f.workspace.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	if result.ItemCount != 2 {
		t.Fatalf("items = %d, want one per key", result.ItemCount)
	}
	if plan, _ := planByKey(result.Items, "PM-001"); plan.Branch != "main" || plan.Title != "PM-001" {
		t.Fatalf("PM-001 = %q on %q, want the checkout's", plan.Title, plan.Branch)
	}
	if plan, _ := planByKey(result.Items, "PM-020"); plan.Branch != "feature/PM-020-new" || plan.Title != "Newer" {
		t.Fatalf("PM-020 = %q on %q, want the newest branch's", plan.Title, plan.Branch)
	}
}

func TestPlanBranchIsReadAgainOnlyAfterANewCommit(t *testing.T) {
	f := newPlanBranchFixture(t)
	commitPlanOnBranch(t, f.clone, "harness/PM-030", "PM-030", "First", "2026-01-01T00:00:00Z")
	if _, err := f.service.LoadCheckout(f.workspace.ID, true); err != nil {
		t.Fatal(err)
	}
	first, ok, err := f.index.BranchScan(f.workspace.ID, "harness/PM-030")
	if err != nil || !ok {
		t.Fatalf("no scan recorded: %v", err)
	}
	if _, err := f.service.LoadCheckout(f.workspace.ID, true); err != nil {
		t.Fatal(err)
	}
	again, _, _ := f.index.BranchScan(f.workspace.ID, "harness/PM-030")
	if !again.ScannedAt.Equal(first.ScannedAt) {
		t.Fatalf("an unchanged branch was read again: %v then %v", first.ScannedAt, again.ScannedAt)
	}

	workstreamGitRun(t, f.clone, "checkout", "-q", "harness/PM-030")
	writeWorkstreamGitFile(t, f.clone, "plans/platform/PM-030/README.md", "# Second\n")
	workstreamGitCommit(t, f.clone, "edit")
	workstreamGitRun(t, f.clone, "checkout", "-q", "main")
	result, err := f.service.LoadCheckout(f.workspace.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	if plan, _ := planByKey(result.Items, "PM-030"); plan.Title != "Second" {
		t.Fatalf("PM-030 title = %q after a new commit", plan.Title)
	}
}

func TestAnUnmergedBranchShowsOnlyThePlansItChanged(t *testing.T) {
	f := newPlanBranchFixture(t)
	commitPlanOnBranch(t, f.clone, "feature/PM-040", "PM-040", "Branch plan", "2026-01-01T00:00:00Z")
	// The checkout moves on: it retires PM-001, which the branch still holds from before it forked.
	workstreamGitRun(t, f.clone, "rm", "-q", "-r", "plans/platform/PM-001")
	writeWorkstreamGitFile(t, f.clone, "plans/platform/PM-002/README.md", "# Keeps the folder\n")
	workstreamGitCommit(t, f.clone, "retire PM-001 on main")

	result, err := f.service.LoadCheckout(f.workspace.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	if plan, ok := planByKey(result.Items, "PM-040"); !ok || plan.Branch != "feature/PM-040" {
		t.Fatalf("PM-040 on %q (found %v), want the unmerged branch's plan although the branch is behind", plan.Branch, ok)
	}
	if plan, ok := planByKey(result.Items, "PM-001"); ok {
		t.Fatalf("PM-001 shows from %q, though the checkout retired it and the branch never changed it", plan.Branch)
	}
}

func TestAMergedBranchShowsNoPlanTheCheckoutRetired(t *testing.T) {
	f := newPlanBranchFixture(t)
	commitPlanOnBranch(t, f.clone, "feature/PM-060", "PM-060", "Merged plan", "2026-01-01T00:00:00Z")
	workstreamGitRun(t, f.clone, "merge", "-q", "--no-ff", "-m", "merge PM-060", "feature/PM-060")
	workstreamGitRun(t, f.clone, "rm", "-q", "-r", "plans/platform/PM-060")
	workstreamGitCommit(t, f.clone, "retire PM-060 after enriching the wiki")

	result, err := f.service.LoadCheckout(f.workspace.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	if plan, ok := planByKey(result.Items, "PM-060"); ok {
		t.Fatalf("PM-060 shows from %q after it merged and the checkout retired it", plan.Branch)
	}
}

func TestASquashMergedBranchShowsNoPlanTheCheckoutRetired(t *testing.T) {
	f := newPlanBranchFixture(t)
	commitPlanOnBranch(t, f.clone, "feature/PM-070", "PM-070", "Squashed plan", "2026-01-01T00:00:00Z")
	workstreamGitRun(t, f.clone, "checkout", "-q", "main")
	workstreamGitRun(t, f.clone, "merge", "-q", "--squash", "feature/PM-070")
	workstreamGitCommit(t, f.clone, "PM-070: land the plan as one commit")
	workstreamGitRun(t, f.clone, "rm", "-q", "-r", "plans/platform/PM-070")
	workstreamGitCommit(t, f.clone, "retire PM-070 after enriching the wiki")

	result, err := f.service.LoadCheckout(f.workspace.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	if plan, ok := planByKey(result.Items, "PM-070"); ok {
		t.Fatalf("PM-070 shows from %q after it landed by squash and the checkout retired it", plan.Branch)
	}
}

func TestABranchThatEditedAPlanTheCheckoutRetiredDoesNotShowIt(t *testing.T) {
	f := newPlanBranchFixture(t)
	commitPlanOnBranch(t, f.clone, "main", "PM-080", "Plan on main", "2026-01-01T00:00:00Z")
	commitPlanOnBranch(t, f.clone, "feature/PM-081", "PM-080", "Edited on a branch", "2026-01-02T00:00:00Z")
	workstreamGitRun(t, f.clone, "rm", "-q", "-r", "plans/platform/PM-080")
	workstreamGitCommit(t, f.clone, "retire PM-080 after enriching the wiki")
	commitPlanOnBranch(t, f.clone, "feature/PM-082", "PM-082", "New plan", "2026-01-03T00:00:00Z")

	result, err := f.service.LoadCheckout(f.workspace.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	if plan, ok := planByKey(result.Items, "PM-080"); ok {
		t.Fatalf("PM-080 shows from %q although the checkout retired it", plan.Branch)
	}
	if _, ok := planByKey(result.Items, "PM-082"); !ok {
		t.Fatal("PM-082, a new plan on an unmerged branch, is missing")
	}
}

func TestAnOriginBranchAtTheLocalCommitIsNotReadAgain(t *testing.T) {
	f := newPlanBranchFixture(t)
	commitPlanOnBranch(t, f.clone, "feature/PM-050", "PM-050", "Pushed plan", "2026-01-01T00:00:00Z")
	workstreamGitRun(t, f.clone, "push", "-q", "origin", "feature/PM-050")
	workstreamGitRun(t, f.clone, "fetch", "-q", "origin")
	result, err := f.service.LoadCheckout(f.workspace.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	if plan, _ := planByKey(result.Items, "PM-050"); plan.Branch != "feature/PM-050" {
		t.Fatalf("PM-050 on %q, want the local branch", plan.Branch)
	}
	if _, ok, _ := f.index.BranchScan(f.workspace.ID, "origin/feature/PM-050"); ok {
		t.Fatal("origin/feature/PM-050 was read although it is at the local branch's commit")
	}
}

func TestAPlanOffTheCheckoutIsReadOnly(t *testing.T) {
	f := newPlanBranchFixture(t)
	commitPlanOnBranch(t, f.clone, "feature/PM-040", "PM-040", "Branch plan", "2026-01-01T00:00:00Z")
	result, err := f.service.LoadCheckout(f.workspace.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	plan, ok := planByKey(result.Items, "PM-040")
	if !ok {
		t.Fatal("PM-040 is missing")
	}
	files := fileaccess.New()
	items := appitem.New(f.registry, f.index, files, itemwriter.New(files, scanner.New(f.git), f.index, f.registry), f.git)
	detail, err := items.Detail(plan.ID)
	if err != nil || detail.Editable || detail.Branch != "feature/PM-040" {
		t.Fatalf("detail = editable %v on %q, err %v", detail.Editable, detail.Branch, err)
	}
	if _, err := items.UpdateStatus(plan.ID, models.ItemStatusUpdateInput{Status: models.StatusDone, ExpectedRevision: "any"}); !errors.Is(err, appitem.ErrSnapshotReadOnly) {
		t.Fatalf("status write off the checkout = %v, want refused", err)
	}
}

func TestBranchPatternMatchesNestedNames(t *testing.T) {
	cases := []struct {
		pattern, branch string
		want            bool
	}{
		{"feature/*", "feature/KS-4", true},
		{"feature/*", "feature/KS-4/sub", true},
		{"feature/*", "feature", false},
		{"harness/*", "my-harness/x", false},
		{"main", "main", true},
		{"release-1.*", "release-1x2", false},
	}
	for _, c := range cases {
		if got := branchPatternMatches(c.pattern, c.branch); got != c.want {
			t.Errorf("%q ~ %q = %v, want %v", c.pattern, c.branch, got, c.want)
		}
	}
}

func TestPlanOnBranchFindsAKeysPlanOffTheCheckoutOnly(t *testing.T) {
	f := newPlanBranchFixture(t)
	commitPlanOnBranch(t, f.clone, "feature/PM-050-x", "PM-050", "Branch plan", "2026-01-01T00:00:00Z")
	commitPlanOnBranch(t, f.clone, "feature/PM-001-again", "PM-001", "Branch copy", "2030-01-01T00:00:00Z")
	head, err := f.git.RevParseContext(context.Background(), f.clone, "feature/PM-050-x")
	if err != nil {
		t.Fatal(err)
	}

	plan, found, err := f.service.PlanOnBranch(context.Background(), f.workspace.ID, "pm-050")
	if err != nil || !found {
		t.Fatalf("PM-050 found %v, err %v", found, err)
	}
	if plan.Branch != "feature/PM-050-x" || plan.Commit != head || plan.Path != "plans/platform/PM-050" {
		t.Fatalf("plan = %+v, want feature/PM-050-x at %s", plan, head)
	}
	if _, found, err := f.service.PlanOnBranch(context.Background(), f.workspace.ID, "PM-001"); err != nil || found {
		t.Fatalf("a plan on the checkout was found off it: %v, %v", found, err)
	}
	if _, found, err := f.service.PlanOnBranch(context.Background(), f.workspace.ID, "PM-999"); err != nil || found {
		t.Fatalf("a key with no plan was found: %v, %v", found, err)
	}
}

func TestPlanAtTakesOnlyAPlanFolderOfTheKey(t *testing.T) {
	f := newPlanBranchFixture(t)
	commitPlanOnBranch(t, f.clone, "feature/PM-050-x", "PM-050", "Branch plan", "2026-01-01T00:00:00Z")
	for _, test := range []struct {
		key, path, branch string
		found             bool
	}{
		{"pm-001", "plans/platform/PM-001", "main", true},
		{"PM-050", "plans/platform/PM-050", "feature/PM-050-x", true},
		{"PM-050", "plans/platform/PM-001", "", false},
		{"PM-001", "plans/platform", "", false},
		{"", "plans/platform/PM-001", "", false},
	} {
		branch, found, err := f.service.PlanAt(context.Background(), f.workspace.ID, test.key, test.path)
		if err != nil || found != test.found || branch != test.branch {
			t.Fatalf("PlanAt(%q, %q) = %q, %v, %v", test.key, test.path, branch, found, err)
		}
	}
}

func TestPlanOnBranchSeesAPlanPushedSinceTheLastRefresh(t *testing.T) {
	f := newPlanBranchFixture(t)
	if _, err := f.service.LoadCheckout(f.workspace.ID, false); err != nil {
		t.Fatal(err)
	}
	commitPlanOnBranch(t, f.pusher, "feature/PM-060", "PM-060", "Pushed plan", "2026-01-01T00:00:00Z")
	workstreamGitRun(t, f.pusher, "push", "-q", "origin", "feature/PM-060")

	plan, found, err := f.service.PlanOnBranch(context.Background(), f.workspace.ID, "PM-060")
	if err != nil || !found || plan.Branch != "origin/feature/PM-060" {
		t.Fatalf("plan = %+v, found %v, err %v", plan, found, err)
	}
}
