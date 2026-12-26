package api

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	appgit "kode-stream/internal/git"
	"kode-stream/internal/harness"
	"kode-stream/internal/harness/adapters/worktree/gitworktree"
	"kode-stream/internal/harness/domain"
	"kode-stream/internal/harness/ports"
	"kode-stream/internal/storage"
)

type onePlan struct{ key, path, branch string }

func (p onePlan) PlanOnBranch(context.Context, string, string) (ports.PlanOnBranch, bool, error) {
	return ports.PlanOnBranch{}, false, nil
}

func (p onePlan) PlanAt(_ context.Context, _, key, path string) (string, bool, error) {
	return p.branch, key == p.key && path == p.path, nil
}

func TestHarnessStartRoutesTakeAPlanAndRefuseOneThatIsNotReady(t *testing.T) {
	repo := t.TempDir()
	git := func(args ...string) string {
		t.Helper()
		cmd := exec.Command("git", append([]string{"-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com"}, args...)...)
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
		return strings.TrimSpace(string(out))
	}
	write := func(path string) {
		t.Helper()
		full := filepath.Join(repo, path)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte("x\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		git("add", ".")
		git("commit", "-q", "-m", path)
	}
	git("init", "-q", "-b", "main")
	write("README.md")
	before := git("rev-parse", "HEAD")
	write("plans/platform/PM-7/README.md")
	commit := git("rev-parse", "HEAD")

	repository, closeStore, err := storage.OpenSQLiteHarness(filepath.Join(t.TempDir(), "harness.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = closeStore() })
	service := harness.New(harness.Dependencies{
		Repository: repository, Workspaces: harnessTestWorkspaces{"ws": {ID: "ws", Path: repo}},
		Worktrees: gitworktree.New(t.TempDir(), appgit.New()), Plans: onePlan{key: "PM-7", path: "plans/platform/PM-7", branch: "main"},
	})
	handler := New(Dependencies{Harness: service}).Routes()
	plan := func(path, commit string) string { return `"plan":{"path":"` + path + `","commit":"` + commit + `"}` }
	create := func(plan string) (int, string) {
		response := serveHarness(handler, http.MethodPost, "/api/harness/tasks", `{"workspaceId":"ws","key":"PM-7","title":"Export","startNow":false,`+plan+`}`)
		return response.Code, response.Body.String()
	}

	if code, body := create(plan("plans/platform/PM-7", before)); code != http.StatusConflict || !strings.Contains(body, `"code":"plan_not_committed"`) {
		t.Fatalf("uncommitted plan = %d %s", code, body)
	}
	if code, body := create(plan("plans/platform/PM-8", commit)); code != http.StatusNotFound || !strings.Contains(body, `"code":"plan_not_found"`) {
		t.Fatalf("unknown plan = %d %s", code, body)
	}
	if code, body := create(`"plan":{"path":"plans/platform/PM-7","commit":"` + commit + `","branch":"mine"}`); code != http.StatusBadRequest {
		t.Fatalf("a branch from the caller = %d %s", code, body)
	}
	code, body := create(plan("plans/platform/PM-7", commit))
	var task domain.Task
	if code != http.StatusCreated || json.Unmarshal([]byte(body), &task) != nil || task.Plan == nil || *task.Plan != (domain.TaskPlan{Path: "plans/platform/PM-7", Commit: commit, Branch: "main"}) || task.StartRequested {
		t.Fatalf("queued = %d %s", code, body)
	}

	start := func(plan string) (int, string) {
		response := serveHarness(handler, http.MethodPost, "/api/harness/tasks/"+task.ID+"/start", `{"expectedRevision":`+jsonNumber(task.Revision)+`,"idempotencyKey":"start-1","askQuestions":false,`+plan+`}`)
		return response.Code, response.Body.String()
	}
	if code, body := start(plan("plans/platform/PM-7", before)); code != http.StatusConflict || !strings.Contains(body, `"code":"plan_not_committed"`) {
		t.Fatalf("start with an uncommitted plan = %d %s", code, body)
	}
	if code, body := start(plan("plans/platform/PM-8", commit)); code != http.StatusNotFound || !strings.Contains(body, `"code":"plan_not_found"`) {
		t.Fatalf("start with an unknown plan = %d %s", code, body)
	}
	if code, body := start(plan("plans/platform/PM-7", commit)); code != http.StatusOK || !strings.Contains(body, `"startRequested":true`) || !strings.Contains(body, `"askQuestions":false`) || !strings.Contains(body, commit) {
		t.Fatalf("start = %d %s", code, body)
	}
}

func jsonNumber(value int64) string {
	out, _ := json.Marshal(value)
	return string(out)
}
