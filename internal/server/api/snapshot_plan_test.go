package api

import (
	"bytes"
	"encoding/json"
	"kode-stream/internal/storage/storagetest"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"kode-stream/internal/common/models"
	fileaccess "kode-stream/internal/filesystem/content"
	gitadapter "kode-stream/internal/git"
	itemwriter "kode-stream/internal/item/writer"
	"kode-stream/internal/workspace/scanner"
)

// A plan on another branch comes with the checkout's load. It is read at its commit and nothing can change it.
func TestAPlanOnAnotherBranchIsReadAtItsCommitAndRefusesEveryChange(t *testing.T) {
	root := t.TempDir()
	snapshotPlanGit(t, root, "init", "-b", "main")
	snapshotPlanGit(t, root, "config", "user.name", "Kode Stream")
	snapshotPlanGit(t, root, "config", "user.email", "kode-stream@example.test")
	snapshotPlanWrite(t, root, "plans/.keep", "")
	snapshotPlanGit(t, root, "add", ".")
	snapshotPlanGit(t, root, "commit", "-m", "main")
	snapshotPlanGit(t, root, "switch", "-c", "feature/reviewed")
	snapshotPlanWrite(t, root, "plans/platform/PM-038/README.md", "# PM-038: Reviewed\n")
	snapshotPlanWrite(t, root, "plans/platform/PM-038/plan.yaml", "plan:\n  status: draft\n")
	snapshotPlanGit(t, root, "add", ".")
	snapshotPlanGit(t, root, "commit", "-m", "reviewed plan")
	snapshotPlanGit(t, root, "switch", "main")

	git := gitadapter.New()
	appState := storagetest.Open(t, git)
	reg := appState.Workspaces
	workspace, err := reg.Create(models.WorkspaceInput{Name: "Workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}
	idx := appState.Items
	scan := scanner.New(git)
	files := fileaccess.New()
	writer := itemwriter.New(files, scan, idx, reg)
	auditStore := appState.Audit
	handler := New(Dependencies{WorkspaceRepository: reg, ItemRepository: idx, Scanner: scan, FileAccess: files, ItemWriter: writer, Git: git, Audit: auditStore}).Routes()

	legacy := snapshotPlanRequest(t, handler, http.MethodPost, "/api/workspaces/"+workspace.ID+"/workstream/branch", `{"branch":"feature/reviewed"}`)
	if legacy.Code != http.StatusConflict || !bytes.Contains(legacy.Body.Bytes(), []byte(`"code":"not_checkout_branch"`)) {
		t.Fatalf("legacy status=%d body=%s", legacy.Code, legacy.Body.String())
	}
	checkout := snapshotPlanRequest(t, handler, http.MethodPost, "/api/workspaces/"+workspace.ID+"/workstream/checkout", `{}`)
	var result models.WorkstreamBranchLoadResult
	if err := json.Unmarshal(checkout.Body.Bytes(), &result); err != nil || checkout.Code != http.StatusOK || result.SourceMode != "working_tree" || len(result.Items) != 1 || result.Items[0].SourceMode != "snapshot" {
		t.Fatalf("checkout status=%d result=%+v err=%v", checkout.Code, result, err)
	}
	commit := result.Items[0].Commit
	snapshotDetail := snapshotPlanRequest(t, handler, http.MethodGet, "/api/items/"+result.Items[0].ID, "")
	var snapshotItem models.ItemDetail
	if snapshotDetail.Code != http.StatusOK || json.Unmarshal(snapshotDetail.Body.Bytes(), &snapshotItem) != nil || snapshotItem.Editable || snapshotItem.Branch != "feature/reviewed" || snapshotItem.MetadataRevision != "" {
		t.Fatalf("snapshot detail is not read only: status=%d body=%s", snapshotDetail.Code, snapshotDetail.Body.String())
	}
	snapshotDiff := snapshotPlanRequest(t, handler, http.MethodGet, "/api/items/"+result.Items[0].ID+"/diff", "")
	if snapshotDiff.Code != http.StatusConflict || !bytes.Contains(snapshotDiff.Body.Bytes(), []byte(`"code":"snapshot_unavailable"`)) {
		t.Fatalf("snapshot diff status=%d body=%s", snapshotDiff.Code, snapshotDiff.Body.String())
	}
	snapshotSearch := snapshotPlanRequest(t, handler, http.MethodGet, "/api/items/"+result.Items[0].ID+"/content-search?q=reviewed", "")
	if snapshotSearch.Code != http.StatusConflict || !bytes.Contains(snapshotSearch.Body.Bytes(), []byte(`"code":"snapshot_unavailable"`)) {
		t.Fatalf("snapshot content search status=%d body=%s", snapshotSearch.Code, snapshotSearch.Body.String())
	}
	snapshotRunbooks := snapshotPlanRequest(t, handler, http.MethodGet, "/api/items/"+result.Items[0].ID+"/e2e-runbooks", "")
	if snapshotRunbooks.Code != http.StatusConflict || !bytes.Contains(snapshotRunbooks.Body.Bytes(), []byte(`"code":"snapshot_unavailable"`)) {
		t.Fatalf("snapshot E2E runbooks status=%d body=%s", snapshotRunbooks.Code, snapshotRunbooks.Body.String())
	}
	itemFilesPath := "/api/items/" + result.Items[0].ID + "/files"
	missingCommit := snapshotPlanRequest(t, handler, http.MethodGet, itemFilesPath, "")
	if missingCommit.Code != http.StatusOK || !bytes.Contains(missingCommit.Body.Bytes(), []byte(`"path":"README.md"`)) {
		t.Fatalf("a read without a commit reads the indexed commit: status=%d body=%s", missingCommit.Code, missingCommit.Body.String())
	}
	wrongCommit := snapshotPlanRequest(t, handler, http.MethodGet, itemFilesPath+"?expectedCommit=wrong", "")
	if wrongCommit.Code != http.StatusConflict || !bytes.Contains(wrongCommit.Body.Bytes(), []byte(`"code":"snapshot_commit_moved"`)) {
		t.Fatalf("wrong file commit status=%d body=%s", wrongCommit.Code, wrongCommit.Body.String())
	}
	matchingFiles := snapshotPlanRequest(t, handler, http.MethodGet, itemFilesPath+"?expectedCommit="+commit, "")
	var reviewFiles []models.FileNode
	if err := json.Unmarshal(matchingFiles.Body.Bytes(), &reviewFiles); err != nil || matchingFiles.Code != http.StatusOK || len(reviewFiles) == 0 {
		t.Fatalf("matching files status=%d files=%+v err=%v body=%s", matchingFiles.Code, reviewFiles, err, matchingFiles.Body.String())
	}
	matchingContent := snapshotPlanRequest(t, handler, http.MethodGet, itemFilesPath+"/"+reviewFiles[0].ID+"?expectedCommit="+commit, "")
	if matchingContent.Code != http.StatusOK {
		t.Fatalf("matching content status=%d body=%s", matchingContent.Code, matchingContent.Body.String())
	}
	wrongContent := snapshotPlanRequest(t, handler, http.MethodGet, itemFilesPath+"/"+reviewFiles[0].ID+"?expectedCommit=wrong", "")
	if wrongContent.Code != http.StatusConflict || !bytes.Contains(wrongContent.Body.Bytes(), []byte(`"code":"snapshot_commit_moved"`)) {
		t.Fatalf("wrong content commit status=%d body=%s", wrongContent.Code, wrongContent.Body.String())
	}
	mutations := []struct {
		method string
		path   string
		body   string
	}{
		{http.MethodPost, "/api/items/" + result.Items[0].ID + "/files/README_md", `{"content":"blocked","materializeConfirmed":true}`},
		{http.MethodPatch, "/api/items/" + result.Items[0].ID + "/metadata", `{"status":"review","materializeConfirmed":true}`},
		{http.MethodPatch, "/api/items/" + result.Items[0].ID + "/status", `{"status":"review","materializeConfirmed":true}`},
	}
	for _, request := range mutations {
		mutation := snapshotPlanRequest(t, handler, request.method, request.path, request.body)
		if mutation.Code != http.StatusBadRequest || !bytes.Contains(mutation.Body.Bytes(), []byte(`"invalid JSON body"`)) {
			t.Fatalf("mutation %s status=%d body=%s", request.path, mutation.Code, mutation.Body.String())
		}
	}
	auditEvents, err := auditStore.Recent(len(mutations))
	if err != nil {
		t.Fatal(err)
	}
	for _, event := range auditEvents {
		if event.WorkspaceID == workspace.ID && event.ItemID == result.Items[0].ID && event.Status == models.AuditStatusSuccess {
			t.Fatalf("rejected legacy payload produced a success audit event: %#v", event)
		}
	}
}

func snapshotPlanRequest(t *testing.T, handler http.Handler, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(method, path, bytes.NewBufferString(body)))
	return response
}

func snapshotPlanWrite(t *testing.T, root, relative, content string) {
	t.Helper()
	path := filepath.Join(root, filepath.FromSlash(relative))
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func snapshotPlanGit(t *testing.T, root string, args ...string) {
	t.Helper()
	command := exec.Command("git", append([]string{"-C", root}, args...)...)
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v: %s", args, err, output)
	}
}
