package git

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kode-stream/internal/common/models"
)

func TestSwitchBranchSafelyCarriesOrStashesLocalChanges(t *testing.T) {
	root := newGitRepo(t)
	writeGitFile(t, root, "shared.md", "main\n")
	gitCommit(t, root, "main")
	gitRun(t, root, "branch", "safe")
	gitRun(t, root, "switch", "-c", "overlap")
	writeGitFile(t, root, "shared.md", "overlap\n")
	gitCommit(t, root, "overlap")
	gitRun(t, root, "switch", "main")
	writeGitFile(t, root, "local.md", "local\n")
	adapter := New()
	if _, err := adapter.SwitchBranchSafely(root, "safe", "carry", ""); err != nil {
		t.Fatalf("carry safe changes: %v", err)
	}
	if current, _ := adapter.CurrentBranch(root); current != "safe" {
		t.Fatalf("branch = %q", current)
	}
	if _, err := os.Stat(filepath.Join(root, "local.md")); err != nil {
		t.Fatalf("local file was not carried: %v", err)
	}
	gitRun(t, root, "switch", "main")
	writeGitFile(t, root, "shared.md", "local main\n")
	if _, err := adapter.SwitchBranchSafely(root, "overlap", "carry", ""); !errors.Is(err, ErrCarryChangesUnsafe) {
		t.Fatalf("unsafe carry error = %v", err)
	}
	ref, err := adapter.SwitchBranchSafely(root, "overlap", "stash", "Kode Stream: stash main before switching to overlap")
	if err != nil {
		t.Fatalf("stash switch: %v", err)
	}
	if ref == "" {
		t.Fatal("expected stash ref")
	}
}

func TestParseBranchLine(t *testing.T) {
	status := models.GitStatus{}
	parseBranchLine(&status, "feature/PM-002...origin/feature/PM-002 [ahead 2, behind 1]")

	if status.Branch != "feature/PM-002" {
		t.Fatalf("branch = %q", status.Branch)
	}
	if status.Upstream != "origin/feature/PM-002" {
		t.Fatalf("upstream = %q", status.Upstream)
	}
	if status.Ahead != 2 || status.Behind != 1 {
		t.Fatalf("ahead/behind = %d/%d", status.Ahead, status.Behind)
	}
}

func TestPathStatesNormalizesWorkspaceChanges(t *testing.T) {
	root := t.TempDir()
	if output, err := exec.Command("git", "init", "-b", "main", root).CombinedOutput(); err != nil {
		t.Fatalf("git init: %v: %s", err, output)
	}
	if err := os.WriteFile(filepath.Join(root, "new.md"), []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	states, err := New().PathStates("ws", root)
	if err != nil {
		t.Fatal(err)
	}
	if len(states) != 1 || states[0].Path != "new.md" || states[0].Status != models.GitChangeUntracked {
		t.Fatalf("states = %#v", states)
	}
}

func TestTreeReadsBranchSnapshotWithoutCheckout(t *testing.T) {
	root := newGitRepo(t)
	writeGitFile(t, root, "plans/main/README.md", "# Main\n")
	gitCommit(t, root, "main item")
	gitRun(t, root, "switch", "-c", "snapshot")
	writeGitFile(t, root, "plans/snapshot/README.md", "# Snapshot\n")
	writeGitFile(t, root, "plans/snapshot/design/backend.md", "# Backend\n")
	gitCommit(t, root, "snapshot item")
	gitRun(t, root, "switch", "main")

	adapter := New()
	ref, commit, err := adapter.ResolveBranch(root, "snapshot")
	if err != nil {
		t.Fatal(err)
	}
	if ref != "refs/heads/snapshot" || commit == "" {
		t.Fatalf("resolved branch = %q %q", ref, commit)
	}

	data, err := adapter.TreeReadFile(root, ref, "plans/snapshot/README.md")
	if err != nil {
		t.Fatal(err)
	}
	if string(data) != "# Snapshot\n" {
		t.Fatalf("snapshot README = %q", data)
	}
	entries, err := adapter.TreeReadDir(root, ref, "plans/snapshot")
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 2 || entries[0].Name != "README.md" || entries[1].Name != "design" || !entries[1].Type.IsDir() {
		t.Fatalf("entries = %#v", entries)
	}
	walked, err := adapter.TreeWalk(root, ref, "plans/snapshot")
	if err != nil {
		t.Fatal(err)
	}
	paths := make([]string, 0, len(walked))
	filePaths := make([]string, 0, len(walked))
	for _, entry := range walked {
		paths = append(paths, entry.Path)
		if !entry.Type.IsDir() {
			filePaths = append(filePaths, entry.Path)
		}
	}
	if strings.Join(paths, ",") != "plans/snapshot/README.md,plans/snapshot/design,plans/snapshot/design/backend.md" {
		t.Fatalf("walked paths = %#v", paths)
	}
	if strings.Join(filePaths, ",") != "plans/snapshot/README.md,plans/snapshot/design/backend.md" {
		t.Fatalf("walked files = %#v", filePaths)
	}
	if author := adapter.LastAuthorAtRef(root, ref, "plans/snapshot/README.md"); author != "Kode Stream" {
		t.Fatalf("author = %q", author)
	}
	if updated := adapter.LastUpdateAtRef(root, ref, "plans/snapshot/README.md"); updated.IsZero() {
		t.Fatal("expected update time at ref")
	}
	current, err := adapter.CurrentBranch(root)
	if err != nil {
		t.Fatal(err)
	}
	if current != "main" {
		t.Fatalf("tree reads changed branch to %q", current)
	}
}

func TestBoundedTreeAndBlobReadsHonorLimitsAndContext(t *testing.T) {
	root := newGitRepo(t)
	writeGitFile(t, root, "plans/review/README.md", strings.Repeat("x", 2048))
	writeGitFile(t, root, "plans/review/deep/a/b/c.md", "deep")
	gitCommit(t, root, "review fixture")
	adapter := New()
	_, commit, err := adapter.ResolveBranch(root, "main")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := adapter.TreeWalkBounded(context.Background(), root, commit, "plans/review", 100, 1); !errors.Is(err, ErrTreeLimit) {
		t.Fatalf("depth limit error = %v", err)
	}
	if _, _, _, err := adapter.TreeReadFileBounded(context.Background(), root, commit, "plans/review/README.md", 32); !errors.Is(err, ErrBlobLimit) {
		t.Fatalf("blob limit error = %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := adapter.TreeWalkBounded(ctx, root, commit, "plans/review", 100, 64); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled tree error = %v", err)
	}
}

func TestCloneClonesRepositoryIntoDestination(t *testing.T) {
	remote := newGitRepo(t)
	writeGitFile(t, remote, "plans/platform/PM-201/README.md", "# PM-201\n")
	gitCommit(t, remote, "seed")

	cloneRoot := t.TempDir()
	destination := filepath.Join(cloneRoot, "remote-clone")
	if err := New().Clone("file://"+remote, destination); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(destination, ".git")); err != nil {
		t.Fatalf("expected .git folder in cloned repository: %v", err)
	}
	if _, err := os.Stat(filepath.Join(destination, "plans", "platform", "PM-201", "README.md")); err != nil {
		t.Fatalf("expected seeded README in clone: %v", err)
	}
}

func TestParseChangeLine(t *testing.T) {
	change := parseChangeLine(" M plans/platform/PM-002/README.md")
	if change.Path != "plans/platform/PM-002/README.md" {
		t.Fatalf("path = %q", change.Path)
	}
	if change.Status != models.GitChangeModified || change.Staged {
		t.Fatalf("change = %#v", change)
	}

	renamed := parseChangeLine("R  literal -> path.md")
	renamed.OldPath = "old\tname.md"
	if renamed.Status != models.GitChangeRenamed || renamed.OldPath != "old\tname.md" || renamed.Path != "literal -> path.md" || !renamed.Staged {
		t.Fatalf("renamed = %#v", renamed)
	}

	conflicted := parseChangeLine("UU plans/platform/PM-002/README.md")
	if conflicted.Status != models.GitChangeConflicted || !conflicted.Conflict {
		t.Fatalf("conflicted = %#v", conflicted)
	}
}

func TestNULDelimitedGitParsersPreserveAdversarialPathBytes(t *testing.T) {
	path := " leading\tname -> literal\n"
	status := models.GitStatus{Changes: []models.GitChange{parseChangeLine(" M " + path)}}
	if status.Changes[0].Path != path {
		t.Fatalf("status path=%q", status.Changes[0].Path)
	}
	commit := strings.Repeat("a", 40)
	out := "\x00" + commit + "\x002026-01-02T03:04:05Z\x00A U Thor\x00message\x00R100\x00old\tname\x00" + path + "\x00"
	entries, err := parseActivityNUL(out, 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || len(entries[0].Paths) != 1 || entries[0].Paths[0].OldPath != "old\tname" || entries[0].Paths[0].Path != path {
		t.Fatalf("entries=%#v", entries)
	}
}

func TestStatusContextPreservesAdversarialGitPaths(t *testing.T) {
	root := newGitRepo(t)
	path := " plans/leading\tname -> literal\n.md "
	writeGitFile(t, root, path, "content")
	status, err := New().StatusContext(context.Background(), "ws", root)
	if err != nil {
		t.Fatal(err)
	}
	if len(status.Changes) != 1 || status.Changes[0].Path != path {
		t.Fatalf("changes=%#v", status.Changes)
	}
}

func TestContextCommandsFailClosedBeforeStarting(t *testing.T) {
	root := newGitRepo(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := New().StatusContext(ctx, "ws", root); !errors.Is(err, context.Canceled) {
		t.Fatalf("status cancellation error = %v", err)
	}
	if err := New().FetchContext(ctx, root); !errors.Is(err, context.Canceled) {
		t.Fatalf("fetch cancellation error = %v", err)
	}
}

func TestWorkspaceMutationLockHonorsCancellation(t *testing.T) {
	root := newGitRepo(t)
	adapter := New()
	entered := make(chan struct{})
	release := make(chan struct{})
	go func() {
		_ = adapter.WithWorkspaceMutation(root, func() error { close(entered); <-release; return nil })
	}()
	<-entered
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if err := adapter.WithWorkspaceMutationContext(ctx, root, func() error { t.Fatal("cancelled action ran"); return nil }); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("lock cancellation error = %v", err)
	}
	close(release)
}

func TestLimitedBufferRejectsOversizedOutput(t *testing.T) {
	buffer := &limitedBuffer{limit: 3}
	if _, err := buffer.Write([]byte("abcd")); !errors.Is(err, ErrOutputLimit) {
		t.Fatalf("write error = %v", err)
	}
	if got := buffer.String(); got != "" {
		t.Fatalf("bounded output = %q", got)
	}
}

func TestActivityReturnsRecentCommitsForPath(t *testing.T) {
	root := newGitRepo(t)
	writeGitFile(t, root, "docs/guide.md", "first\n")
	gitCommit(t, root, "add guide")
	writeGitFile(t, root, "docs/guide.md", "second\n")
	gitCommit(t, root, "update guide")
	writeGitFile(t, root, "README.md", "workspace\n")
	gitCommit(t, root, "update readme")

	entries, err := New().Activity(root, "docs/guide.md", 5)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 2 {
		t.Fatalf("entries = %#v", entries)
	}
	if entries[0].Message != "update guide" {
		t.Fatalf("latest message = %q", entries[0].Message)
	}
	if len(entries[0].Paths) != 1 || entries[0].Paths[0].Path != "docs/guide.md" {
		t.Fatalf("paths = %#v", entries[0].Paths)
	}
}

func TestActivityPreservesRealGitRenamePathBytes(t *testing.T) {
	root := newGitRepo(t)
	oldPath := " plans/old\tname -> literal\n.md "
	newPath := " plans/new\tname -> literal\n.md "
	writeGitFile(t, root, oldPath, "first")
	gitCommit(t, root, "add")
	if err := os.Rename(filepath.Join(root, oldPath), filepath.Join(root, newPath)); err != nil {
		t.Fatal(err)
	}
	gitRun(t, root, "add", "-A")
	gitCommit(t, root, "rename")
	entries, err := New().Activity(root, "", 5)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) == 0 || len(entries[0].Paths) != 1 || entries[0].Paths[0].OldPath != oldPath || entries[0].Paths[0].Path != newPath {
		t.Fatalf("activity=%#v", entries)
	}
}

func TestParseActivityNULFailsClosedOnMalformedRecord(t *testing.T) {
	if _, err := parseActivityNUL("\x00"+strings.Repeat("a", 40)+"\x002026-01-02T03:04:05Z\x00author\x00message\x00R100\x00old\x00", 1); err == nil {
		t.Fatal("malformed rename was accepted")
	}
}

func TestActivityReturnsEmptyForMissingPath(t *testing.T) {
	root := newGitRepo(t)
	writeGitFile(t, root, "README.md", "seed\n")
	gitCommit(t, root, "seed")

	entries, err := New().Activity(root, "docs/missing.md", 5)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("entries = %#v", entries)
	}
}

func newGitRepo(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	if output, err := exec.Command("git", "init", "-b", "main", root).CombinedOutput(); err != nil {
		t.Fatalf("git init: %v: %s", err, output)
	}
	gitRun(t, root, "config", "user.name", "Kode Stream")
	gitRun(t, root, "config", "user.email", "kode-stream@example.test")
	return root
}

func writeGitFile(t *testing.T, root, rel, content string) {
	t.Helper()
	path := filepath.Join(root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func gitCommit(t *testing.T, root, message string) {
	t.Helper()
	gitRun(t, root, "add", ".")
	gitRun(t, root, "commit", "-m", message)
}

func gitRun(t *testing.T, root string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", root}, args...)...)
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git %s: %v: %s", strings.Join(args, " "), err, output)
	}
}

func TestStatusReportsWhenTheRemoteRefWasLastFetched(t *testing.T) {
	remote := newGitRepo(t)
	writeGitFile(t, remote, "README.md", "seed\n")
	gitCommit(t, remote, "seed")

	cloneRoot := t.TempDir()
	local := filepath.Join(cloneRoot, "clone")
	if err := New().Clone("file://"+remote, local); err != nil {
		t.Fatal(err)
	}
	gitRun(t, local, "config", "user.name", "Kode Stream")
	gitRun(t, local, "config", "user.email", "kode-stream@example.test")

	adapter := New()
	fresh, err := adapter.Status("ws", local)
	if err != nil {
		t.Fatal(err)
	}
	if !fresh.FetchedAt.IsZero() {
		t.Fatalf("a clone has not fetched since, FetchedAt = %v", fresh.FetchedAt)
	}

	before := time.Now().Add(-time.Second)
	gitRun(t, local, "fetch", "origin")
	fetched, err := adapter.Status("ws", local)
	if err != nil {
		t.Fatal(err)
	}
	if fetched.FetchedAt.Before(before) {
		t.Fatalf("FetchedAt = %v, expected at or after %v", fetched.FetchedAt, before)
	}
}

// A worktree keeps .git as a file, so FETCH_HEAD must be located through git.
func TestStatusReportsFetchTimeFromAWorktree(t *testing.T) {
	remote := newGitRepo(t)
	writeGitFile(t, remote, "README.md", "seed\n")
	gitCommit(t, remote, "seed")

	cloneRoot := t.TempDir()
	local := filepath.Join(cloneRoot, "clone")
	if err := New().Clone("file://"+remote, local); err != nil {
		t.Fatal(err)
	}
	gitRun(t, local, "config", "user.name", "Kode Stream")
	gitRun(t, local, "config", "user.email", "kode-stream@example.test")
	gitRun(t, local, "fetch", "origin")

	linked := filepath.Join(cloneRoot, "linked")
	gitRun(t, local, "worktree", "add", "-b", "linked", linked, "origin/main")

	status, err := New().Status("ws", linked)
	if err != nil {
		t.Fatal(err)
	}
	if status.FetchedAt.IsZero() {
		t.Fatal("worktree did not report the shared FETCH_HEAD time")
	}
}

// omitempty does not drop a zero time.Time. Without omitzero the API ships year 1.
func TestGitStatusOmitsAnUnknownFetchTimeFromItsJSON(t *testing.T) {
	encoded, err := json.Marshal(models.GitStatus{WorkspaceID: "ws", Branch: "main", Upstream: "origin/main"})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), "fetchedAt") {
		t.Fatalf("zero fetch time was serialized: %s", encoded)
	}
	stamped, err := json.Marshal(models.GitStatus{WorkspaceID: "ws", Branch: "main", Upstream: "origin/main", FetchedAt: time.Unix(1700000000, 0).UTC()})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(stamped), "fetchedAt") {
		t.Fatalf("a known fetch time was dropped: %s", stamped)
	}
}

// --path-format=absolute needs Git 2.31, and a common dir may be relative.
func TestStatusReportsFetchTimeWhenTheCommonDirIsRelative(t *testing.T) {
	remote := newGitRepo(t)
	writeGitFile(t, remote, "README.md", "seed\n")
	gitCommit(t, remote, "seed")

	cloneRoot := t.TempDir()
	local := filepath.Join(cloneRoot, "clone")
	if err := New().Clone("file://"+remote, local); err != nil {
		t.Fatal(err)
	}
	gitRun(t, local, "config", "user.name", "Kode Stream")
	gitRun(t, local, "config", "user.email", "kode-stream@example.test")
	gitRun(t, local, "fetch", "origin")

	for name, commonDir := range map[string]string{"relative": ".git", "absolute": filepath.Join(local, ".git")} {
		resolved := New().resolveFetchHead(local, commonDir)
		if _, err := os.Stat(resolved); err != nil {
			t.Fatalf("%s common dir resolved to %q, which does not exist: %v", name, resolved, err)
		}
	}
	if resolved := New().resolveFetchHead(local, ""); resolved != "" {
		t.Fatalf("an empty common dir resolved to %q", resolved)
	}
}

func TestStatusContextStopsProbingFetchTimeWhenCancelled(t *testing.T) {
	remote := newGitRepo(t)
	writeGitFile(t, remote, "README.md", "seed\n")
	gitCommit(t, remote, "seed")
	cloneRoot := t.TempDir()
	local := filepath.Join(cloneRoot, "clone")
	if err := New().Clone("file://"+remote, local); err != nil {
		t.Fatal(err)
	}
	gitRun(t, local, "fetch", "origin")

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if got := New().lastFetchedAtContext(ctx, local); !got.IsZero() {
		t.Fatalf("cancelled context still probed the fetch time: %v", got)
	}
}

func gitOutput(t *testing.T, root string, args ...string) string {
	t.Helper()
	output, err := exec.Command("git", append([]string{"-C", root}, args...)...).Output()
	if err != nil {
		t.Fatalf("git %s: %v", strings.Join(args, " "), err)
	}
	return strings.TrimSpace(string(output))
}

func TestCommitTakesOnlyThePathsItWasGiven(t *testing.T) {
	root := newGitRepo(t)
	writeGitFile(t, root, "plans/PM-1/README.md", "seed\n")
	writeGitFile(t, root, "plans/PM-1/old.md", "a file long enough for git to see its rename\n")
	writeGitFile(t, root, "src/app.go", "package app\n")
	gitCommit(t, root, "seed")
	adapter := New()

	writeGitFile(t, root, "plans/PM-1/README.md", "ready\n")
	writeGitFile(t, root, "plans/PM-1/new/design.md", "design\n")
	writeGitFile(t, root, "src/app.go", "package app // staged\n")
	gitRun(t, root, "add", "src/app.go")
	if err := adapter.Commit(root, "PM-1: Plan", []string{"plans/PM-1"}); err != nil {
		t.Fatal(err)
	}
	if got := gitOutput(t, root, "show", "--name-only", "--format=%s", "HEAD"); got != "PM-1: Plan\n\nplans/PM-1/README.md\nplans/PM-1/new/design.md" {
		t.Fatalf("commit = %q", got)
	}
	if got := gitOutput(t, root, "diff", "--cached", "--name-only"); got != "src/app.go" {
		t.Fatalf("staged after the commit = %q", got)
	}

	// Both halves of a staged rename land together, though the caller names the new path only.
	gitRun(t, root, "mv", "plans/PM-1/old.md", "plans/PM-1/renamed.md")
	if err := adapter.Commit(root, "rename", []string{"plans/PM-1/renamed.md"}); err != nil {
		t.Fatal(err)
	}
	if got := gitOutput(t, root, "diff", "--cached", "--name-only"); got != "src/app.go" {
		t.Fatalf("staged after the rename = %q", got)
	}
}

func TestCommitFinishesAMergeAndRefusesAnotherStagedFile(t *testing.T) {
	root := newGitRepo(t)
	writeGitFile(t, root, "plans/a.md", "seed\n")
	gitCommit(t, root, "seed")
	gitRun(t, root, "checkout", "-q", "-b", "other")
	writeGitFile(t, root, "plans/a.md", "theirs\n")
	gitCommit(t, root, "theirs")
	gitRun(t, root, "checkout", "-q", "main")
	writeGitFile(t, root, "plans/a.md", "ours\n")
	gitCommit(t, root, "ours")
	if err := exec.Command("git", "-C", root, "merge", "other").Run(); err == nil {
		t.Fatal("the merge has no conflict")
	}
	writeGitFile(t, root, "plans/a.md", "both\n")
	writeGitFile(t, root, "src/app.go", "package app\n")
	gitRun(t, root, "add", "src/app.go")
	head := gitOutput(t, root, "rev-parse", "HEAD")
	if err := New().Commit(root, "merge", []string{"plans/a.md"}); err == nil || !strings.Contains(err.Error(), "src/app.go") || gitOutput(t, root, "rev-parse", "HEAD") != head {
		t.Fatalf("a merge took a file it was not given: %v", err)
	}
	gitRun(t, root, "rm", "-q", "--cached", "src/app.go")
	if err := New().Commit(root, "merge", []string{"plans/a.md"}); err != nil {
		t.Fatal(err)
	}
	if parents := strings.Fields(gitOutput(t, root, "rev-list", "--parents", "-n", "1", "HEAD")); len(parents) != 3 {
		t.Fatalf("parents = %v", parents)
	}
}
