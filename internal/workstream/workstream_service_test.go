package workstream

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kode-stream/internal/common/models"
	gitadapter "kode-stream/internal/git"
	itemindex "kode-stream/internal/item/index"
	"kode-stream/internal/storage"
	"kode-stream/internal/system"
	"kode-stream/internal/workspace/registry"
	"kode-stream/internal/workspace/scanner"
)

func TestCheckoutLoadWaitsForWorkspaceMutation(t *testing.T) {
	root := newWorkstreamGitRepo(t)
	writeWorkstreamGitFile(t, root, "plans/platform/PM-001/README.md", "# PM-001\n")
	workstreamGitCommit(t, root, "main plan")
	dir := t.TempDir()
	git := gitadapter.New()
	reg := registry.New(filepath.Join(dir, "workspaces.yaml"), git)
	workspace, err := reg.Create(models.WorkspaceInput{Name: "Workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}
	service := New(reg, itemindex.New(filepath.Join(dir, "items.yaml")), scanner.New(git), git)
	locked := make(chan struct{})
	release := make(chan struct{})
	go func() {
		_ = git.WithWorkspaceMutation(root, func() error {
			close(locked)
			<-release
			return nil
		})
	}()
	<-locked

	type loadResult struct {
		result models.WorkstreamBranchLoadResult
		err    error
	}
	done := make(chan loadResult, 1)
	go func() {
		result, loadErr := service.LoadCheckout(workspace.ID, true)
		done <- loadResult{result: result, err: loadErr}
	}()
	select {
	case outcome := <-done:
		t.Fatalf("checkout load completed while workspace mutation was locked: %v", outcome.err)
	case <-time.After(50 * time.Millisecond):
	}
	close(release)
	outcome := <-done
	if outcome.err != nil || outcome.result.ItemCount != 1 {
		t.Fatalf("checkout load result=%+v err=%v", outcome.result, outcome.err)
	}
}

func TestLoadBranchRejectsNonCheckoutOperationalContext(t *testing.T) {
	root := newWorkstreamGitRepo(t)
	writeWorkstreamGitFile(t, root, "plans/platform/PM-001/README.md", "# PM-001\n")
	workstreamGitCommit(t, root, "main plan")
	workstreamGitRun(t, root, "branch", "feature")
	dir := t.TempDir()
	git := gitadapter.New()
	reg := registry.New(filepath.Join(dir, "workspaces.yaml"), git)
	workspace, err := reg.Create(models.WorkspaceInput{Name: "Workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}
	service := New(reg, itemindex.New(filepath.Join(dir, "items.yaml")), scanner.New(git), git)
	if _, err := service.LoadBranch(workspace.ID, models.WorkstreamBranchLoadInput{Branch: "feature"}); !errors.Is(err, ErrBranchReviewRequired) {
		t.Fatalf("expected review requirement, got %v", err)
	}
	checkout, err := service.LoadCheckout(workspace.ID, true)
	if err != nil || checkout.Branch != "main" || checkout.SourceMode != "working_tree" {
		t.Fatalf("checkout result=%+v err=%v", checkout, err)
	}
}

func TestReviewBranchScansSnapshotWithoutCheckout(t *testing.T) {
	root := newWorkstreamGitRepo(t)
	writeWorkstreamGitFile(t, root, "plans/platform/PM-001/README.md", "# PM-001: Main\n")
	workstreamGitCommit(t, root, "main plan")
	workstreamGitRun(t, root, "switch", "-c", "feature")
	writeWorkstreamGitFile(t, root, "plans/platform/PM-013/README.md", "# PM-013: Snapshot\n")
	writeWorkstreamGitFile(t, root, "plans/platform/PM-013/plan.yaml", "plan:\n  status: review\n")
	workstreamGitCommit(t, root, "snapshot plan")
	workstreamGitRun(t, root, "switch", "main")

	dir := t.TempDir()
	git := gitadapter.New()
	reg := registry.New(filepath.Join(dir, "workspaces.yaml"), git)
	workspace, err := reg.Create(models.WorkspaceInput{Name: "Workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}
	idx := itemindex.New(filepath.Join(dir, "items.yaml"))
	service := New(reg, idx, scanner.New(git), git)

	result, err := service.ReviewBranch(workspace.ID, models.WorkstreamBranchLoadInput{Branch: "feature", Force: true})
	if err != nil {
		t.Fatal(err)
	}
	if result.SourceMode != "snapshot" || result.CurrentCheckoutBranch != "main" || result.Branch != "feature" || result.ItemCount != 2 {
		t.Fatalf("branch result = %+v", result)
	}
	current, err := git.CurrentBranch(root)
	if err != nil {
		t.Fatal(err)
	}
	if current != "main" {
		t.Fatalf("branch load checked out %q", current)
	}
	if result.Items[0].SourceMode != "snapshot" || result.Items[0].Editable {
		t.Fatalf("snapshot item metadata = %+v", result.Items[0])
	}
}

func TestReviewBranchWaitsForSwitchAndDoesNotOverwriteCheckoutIndex(t *testing.T) {
	root := newWorkstreamGitRepo(t)
	writeWorkstreamGitFile(t, root, "plans/.keep", "")
	workstreamGitCommit(t, root, "main")
	workstreamGitRun(t, root, "switch", "-c", "feature")
	writeWorkstreamGitFile(t, root, "plans/platform/PM-038/README.md", "# PM-038\n")
	workstreamGitCommit(t, root, "feature plan")
	workstreamGitRun(t, root, "switch", "main")

	dir := t.TempDir()
	git := gitadapter.New()
	reg := registry.New(filepath.Join(dir, "workspaces.yaml"), git)
	workspace, err := reg.Create(models.WorkspaceInput{Name: "Workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}
	idx := itemindex.New(filepath.Join(dir, "items.yaml"))
	operational := models.ItemDetail{ItemSummary: models.ItemSummary{ID: "operational-feature", WorkspaceID: workspace.ID, Branch: "feature", SourceMode: "working_tree", Editable: true, ItemPath: "plans/platform/PM-038"}}
	if err := idx.ReplaceWorkspaceBranch(workspace.ID, "feature", []models.ItemDetail{operational}, models.BranchScanMetadata{SourceMode: "working_tree", Editable: true, ScannedAt: time.Now().UTC()}); err != nil {
		t.Fatal(err)
	}
	service := New(reg, idx, scanner.New(git), git)
	locked := make(chan struct{})
	release := make(chan struct{})
	go func() {
		_ = git.WithWorkspaceMutation(root, func() error {
			close(locked)
			<-release
			return nil
		})
	}()
	<-locked
	done := make(chan error, 1)
	go func() {
		_, reviewErr := service.ReviewBranch(workspace.ID, models.WorkstreamBranchLoadInput{Branch: "feature", Force: true})
		done <- reviewErr
	}()
	select {
	case reviewErr := <-done:
		t.Fatalf("review completed while switch mutation was locked: %v", reviewErr)
	case <-time.After(50 * time.Millisecond):
	}
	workstreamGitRun(t, root, "switch", "feature")
	close(release)
	if reviewErr := <-done; !errors.Is(reviewErr, ErrReviewMatchesCheckout) {
		t.Fatalf("review after switch error=%v", reviewErr)
	}
	metadata, ok, err := idx.BranchScan(workspace.ID, "feature")
	if err != nil || !ok || metadata.SourceMode != "working_tree" || !metadata.Editable {
		t.Fatalf("feature metadata=%+v ok=%v err=%v", metadata, ok, err)
	}
	items, err := idx.BranchItems(workspace.ID, "feature")
	if err != nil || len(items) != 1 || items[0].ID != operational.ID || !items[0].Editable {
		t.Fatalf("feature items=%+v err=%v", items, err)
	}
}

func TestLoadBranchRescansWorkingTreeWhenItemDirectoryIsDeleted(t *testing.T) {
	root := newWorkstreamGitRepo(t)
	itemPath := "plans/platform/PM-001"
	writeWorkstreamGitFile(t, root, itemPath+"/README.md", "# PM-001\n")
	workstreamGitCommit(t, root, "add plan")

	dir := t.TempDir()
	git := gitadapter.New()
	reg := registry.New(filepath.Join(dir, "workspaces.yaml"), git)
	workspace, err := reg.Create(models.WorkspaceInput{Name: "Workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}
	service := New(reg, itemindex.New(filepath.Join(dir, "items.yaml")), scanner.New(git), git)

	first, err := service.LoadBranch(workspace.ID, models.WorkstreamBranchLoadInput{Branch: "main"})
	if err != nil {
		t.Fatal(err)
	}
	if first.ItemCount != 1 {
		t.Fatalf("initial item count = %d, want 1", first.ItemCount)
	}
	if err := os.RemoveAll(filepath.Join(root, filepath.FromSlash(itemPath))); err != nil {
		t.Fatal(err)
	}

	refreshed, err := service.LoadBranch(workspace.ID, models.WorkstreamBranchLoadInput{Branch: "main"})
	if err != nil {
		t.Fatal(err)
	}
	if refreshed.ItemCount != 0 || len(refreshed.Items) != 0 {
		t.Fatalf("items after directory deletion = %#v, want none", refreshed.Items)
	}
}

func TestLoadBranchReusesUnchangedWorkingTreeScan(t *testing.T) {
	root := newWorkstreamGitRepo(t)
	writeWorkstreamGitFile(t, root, "plans/platform/PM-001/README.md", "# PM-001\n")
	workstreamGitCommit(t, root, "add plan")

	dir := t.TempDir()
	git := gitadapter.New()
	reg := registry.New(filepath.Join(dir, "workspaces.yaml"), git)
	workspace, err := reg.Create(models.WorkspaceInput{Name: "Workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}
	service := New(reg, itemindex.New(filepath.Join(dir, "items.yaml")), scanner.New(git), git)

	first, err := service.LoadBranch(workspace.ID, models.WorkstreamBranchLoadInput{Branch: "main"})
	if err != nil {
		t.Fatal(err)
	}
	second, err := service.LoadBranch(workspace.ID, models.WorkstreamBranchLoadInput{Branch: "main"})
	if err != nil {
		t.Fatal(err)
	}
	if !second.ScannedAt.Equal(first.ScannedAt) {
		t.Fatalf("unchanged working tree was rescanned: first=%s second=%s", first.ScannedAt, second.ScannedAt)
	}
	if second.ItemCount != first.ItemCount {
		t.Fatalf("cached item count = %d, want %d", second.ItemCount, first.ItemCount)
	}
}

func TestLoadBranchKeepsSameIdentifierContentSeparateInSQLite(t *testing.T) {
	root := newWorkstreamGitRepo(t)
	writeWorkstreamGitFile(t, root, "plans/platform/PM-001/README.md", "# PM-001: Main\n")
	workstreamGitCommit(t, root, "main plan")
	workstreamGitRun(t, root, "switch", "-c", "feature")
	writeWorkstreamGitFile(t, root, "plans/platform/PM-001/README.md", "# PM-001: Feature\n")
	workstreamGitCommit(t, root, "feature plan")
	workstreamGitRun(t, root, "switch", "main")

	dir := t.TempDir()
	git := gitadapter.New()
	paths := workstreamStoragePaths(dir)
	state, err := storage.OpenAppOwnedState(paths, system.RuntimeConfig{AuthMode: system.AuthModeNone}, git, func(string) string { return "" })
	if err != nil {
		t.Fatal(err)
	}
	defer state.SQLStore.Close()
	workspace, err := state.Workspaces.Create(models.WorkspaceInput{Name: "Workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}
	service := New(state.Workspaces, state.Items, scanner.New(git), git)

	mainResult, err := service.LoadBranch(workspace.ID, models.WorkstreamBranchLoadInput{Branch: "main", Force: true})
	if err != nil {
		t.Fatal(err)
	}
	featureResult, err := service.ReviewBranch(workspace.ID, models.WorkstreamBranchLoadInput{Branch: "feature", Force: true})
	if err != nil {
		t.Fatal(err)
	}
	if len(mainResult.Items) != 1 || len(featureResult.Items) != 1 {
		t.Fatalf("main=%#v feature=%#v", mainResult.Items, featureResult.Items)
	}
	if mainResult.Items[0].Identifier != featureResult.Items[0].Identifier {
		t.Fatalf("identifiers differ: main=%q feature=%q", mainResult.Items[0].Identifier, featureResult.Items[0].Identifier)
	}
	if mainResult.Items[0].Title == featureResult.Items[0].Title {
		t.Fatalf("branch-specific titles were collapsed: main=%q feature=%q", mainResult.Items[0].Title, featureResult.Items[0].Title)
	}
	mainItems, err := state.Items.BranchItems(workspace.ID, "main")
	if err != nil {
		t.Fatal(err)
	}
	featureItems, err := state.Items.BranchItems(workspace.ID, "feature")
	if err != nil {
		t.Fatal(err)
	}
	if mainItems[0].Title != mainResult.Items[0].Title || featureItems[0].Title != featureResult.Items[0].Title {
		t.Fatalf("stored branch items mismatch: main=%#v feature=%#v", mainItems, featureItems)
	}
}

func workstreamStoragePaths(dir string) system.Paths {
	return system.Paths{
		Dir:                dir,
		RegistryFile:       filepath.Join(dir, "workspaces.yaml"),
		PlanIndexFile:      filepath.Join(dir, "item-index.yaml"),
		SQLiteDatabaseFile: filepath.Join(dir, "kode-stream.db"),
		KnowledgeIndexFile: filepath.Join(dir, "knowledge-index.yaml"),
		AuditLogFile:       filepath.Join(dir, "audit-log.jsonl"),
		SavedFiltersFile:   filepath.Join(dir, "saved-filters.yaml"),
		RecentItemsFile:    filepath.Join(dir, "recent-items.yaml"),
		AISettingsFile:     filepath.Join(dir, "ai-settings.yaml"),
	}
}

func newWorkstreamGitRepo(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	if output, err := exec.Command("git", "init", "-b", "main", root).CombinedOutput(); err != nil {
		t.Fatalf("git init: %v: %s", err, output)
	}
	workstreamGitRun(t, root, "config", "user.name", "Kode Stream")
	workstreamGitRun(t, root, "config", "user.email", "kode-stream@example.test")
	return root
}

func writeWorkstreamGitFile(t *testing.T, root, rel, content string) {
	t.Helper()
	path := filepath.Join(root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func workstreamGitCommit(t *testing.T, root, message string) {
	t.Helper()
	workstreamGitRun(t, root, "add", ".")
	workstreamGitRun(t, root, "commit", "-m", message)
}

func workstreamGitRun(t *testing.T, root string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", root}, args...)...)
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git %s: %v: %s", strings.Join(args, " "), err, output)
	}
}

// newWorkstreamClone makes origin with one plan and returns origin, a clone of it, and a second clone that pushes.
func newWorkstreamClone(t *testing.T) (origin, clone, pusher string) {
	t.Helper()
	seed := newWorkstreamGitRepo(t)
	writeWorkstreamGitFile(t, seed, "plans/platform/PM-001/README.md", "# PM-001\n")
	workstreamGitCommit(t, seed, "first plan")
	origin = filepath.Join(t.TempDir(), "origin.git")
	workstreamGitRun(t, seed, "clone", "--bare", seed, origin)
	clone, pusher = filepath.Join(t.TempDir(), "clone"), filepath.Join(t.TempDir(), "pusher")
	for _, dir := range []string{clone, pusher} {
		workstreamGitRun(t, seed, "clone", origin, dir)
		workstreamGitRun(t, dir, "config", "user.name", "Kode Stream")
		workstreamGitRun(t, dir, "config", "user.email", "kode-stream@example.test")
	}
	return origin, clone, pusher
}

func pushWorkstreamPlan(t *testing.T, pusher, key string) {
	t.Helper()
	writeWorkstreamGitFile(t, pusher, "plans/platform/"+key+"/README.md", "# "+key+"\n")
	workstreamGitCommit(t, pusher, "plan "+key)
	workstreamGitRun(t, pusher, "push", "origin", "main")
}

func TestRefreshPullsTheCurrentBranchBeforeScanning(t *testing.T) {
	_, clone, pusher := newWorkstreamClone(t)
	dir := t.TempDir()
	git := gitadapter.New()
	reg := registry.New(filepath.Join(dir, "workspaces.yaml"), git)
	workspace, err := reg.Create(models.WorkspaceInput{Name: "Workspace", Path: clone, BaselineBranch: "main", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}
	service := New(reg, itemindex.New(filepath.Join(dir, "items.yaml")), scanner.New(git), git)
	pushWorkstreamPlan(t, pusher, "PM-002")

	if opened, err := service.LoadCheckout(workspace.ID, false); err != nil || opened.ItemCount != 1 {
		t.Fatalf("open without refresh = %d items, err %v; want the one on disk", opened.ItemCount, err)
	}
	refreshed, err := service.LoadCheckout(workspace.ID, true)
	if err != nil || refreshed.ItemCount != 2 || len(refreshed.Warnings) != 0 {
		t.Fatalf("refresh = %d items, warnings %v, err %v; want 2 and none", refreshed.ItemCount, refreshed.Warnings, err)
	}
}

func TestRefreshWarnsWhenThePullFailsAndStillScans(t *testing.T) {
	_, clone, pusher := newWorkstreamClone(t)
	pushWorkstreamPlan(t, pusher, "PM-002")
	writeWorkstreamGitFile(t, clone, "plans/platform/PM-003/README.md", "# PM-003\n")
	workstreamGitCommit(t, clone, "a local plan, so the branches diverge")
	dir := t.TempDir()
	git := gitadapter.New()
	reg := registry.New(filepath.Join(dir, "workspaces.yaml"), git)
	workspace, err := reg.Create(models.WorkspaceInput{Name: "Workspace", Path: clone, BaselineBranch: "main", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}
	service := New(reg, itemindex.New(filepath.Join(dir, "items.yaml")), scanner.New(git), git)

	refreshed, err := service.LoadCheckout(workspace.ID, true)
	if err != nil || refreshed.ItemCount != 2 {
		t.Fatalf("refresh = %d items, err %v; want the 2 on disk", refreshed.ItemCount, err)
	}
	if len(refreshed.Warnings) != 1 || !strings.HasPrefix(refreshed.Warnings[0].Message, "Could not pull the current branch") {
		t.Fatalf("warnings = %#v", refreshed.Warnings)
	}
}

func TestRefreshMovesAHostedWorkspaceToItsRemote(t *testing.T) {
	_, clone, pusher := newWorkstreamClone(t)
	pushWorkstreamPlan(t, pusher, "PM-002")
	writeWorkstreamGitFile(t, clone, "plans/platform/PM-003/README.md", "# PM-003\n")
	workstreamGitCommit(t, clone, "a stray local commit")
	writeWorkstreamGitFile(t, clone, "plans/platform/PM-001/README.md", "# edited\n")
	service := New(nil, nil, nil, gitadapter.New())

	if warning := service.syncCheckout(t.Context(), models.WorkspaceConfig{Path: clone, BaselineBranch: "main", AccessMode: models.WorkspaceAccessModeHosted}); warning != nil {
		t.Fatalf("warning = %+v", warning)
	}
	head, err := exec.Command("git", "-C", clone, "rev-parse", "HEAD", "origin/main").Output()
	if err != nil {
		t.Fatal(err)
	}
	if lines := strings.Fields(string(head)); lines[0] != lines[1] {
		t.Fatalf("HEAD %s, origin/main %s", lines[0], lines[1])
	}
	if _, err := os.Stat(filepath.Join(clone, "plans/platform/PM-003")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("the stray commit's plan is still on disk: %v", err)
	}
	if content, _ := os.ReadFile(filepath.Join(clone, "plans/platform/PM-001/README.md")); string(content) != "# PM-001\n" {
		t.Fatalf("PM-001 README = %q", content)
	}
}

func TestRefreshFinishesItsPullWhenTheCallerLeaves(t *testing.T) {
	_, clone, pusher := newWorkstreamClone(t)
	dir := t.TempDir()
	git := gitadapter.New()
	reg := registry.New(filepath.Join(dir, "workspaces.yaml"), git)
	workspace, err := reg.Create(models.WorkspaceInput{Name: "Workspace", Path: clone, BaselineBranch: "main", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}
	service := New(reg, itemindex.New(filepath.Join(dir, "items.yaml")), scanner.New(git), git)
	pushWorkstreamPlan(t, pusher, "PM-002")

	gone, cancel := context.WithCancel(t.Context())
	cancel()
	_, _ = service.LoadCheckoutContext(gone, workspace.ID, true)
	if _, err := os.Stat(filepath.Join(clone, "plans/platform/PM-002/README.md")); err != nil {
		t.Fatalf("the pull did not finish after the caller left: %v", err)
	}
}
