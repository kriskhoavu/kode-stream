package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kode-stream/internal/common/models"
	"kode-stream/internal/workspace/hosted"
)

// servedRemote serves a bare repository with one plans folder over Git's dumb HTTP transport, at /team/sandbox.git.
func servedRemote(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	remote := filepath.Join(dir, "team", "sandbox.git")
	seed := filepath.Join(dir, "seed")
	git := func(in string, args ...string) {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = in
		cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=Test", "GIT_AUTHOR_EMAIL=test@example.com", "GIT_COMMITTER_NAME=Test", "GIT_COMMITTER_EMAIL=test@example.com")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, output)
		}
	}
	if err := os.MkdirAll(filepath.Join(seed, "plans"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(seed, "plans", "README.md"), []byte("plans"), 0o644); err != nil {
		t.Fatal(err)
	}
	git(dir, "init", "-q", "--bare", "-b", "main", remote)
	git(seed, "init", "-q", "-b", "main")
	git(seed, "add", ".")
	git(seed, "commit", "-q", "-m", "plans")
	git(seed, "push", "-q", remote, "main")
	git(remote, "update-server-info")
	server := httptest.NewServer(http.FileServer(http.Dir(dir)))
	t.Cleanup(server.Close)
	return server.URL
}

func TestAnAdminAddsAndRemovesAHostedWorkspaceFromAnAllowedRemote(t *testing.T) {
	apiHandler, registered, _, _ := reliabilityTestAPI(t)
	origin := servedRemote(t)
	allowed, err := hosted.ParseAllowed([]string{origin + "/team"})
	if err != nil {
		t.Fatal(err)
	}
	store := apiHandler.auth.workspaces.(hosted.Store)
	root := t.TempDir()
	apiHandler.hosted.manager = &hosted.Manager{Syncer: hosted.Syncer{Root: root, Registry: store}, Allowed: allowed, Store: store}
	handler := withTestRuntime(apiHandler, testSignInRuntimeConfig()).Routes()
	call := func(role models.Role, method, path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.RemoteAddr = "192.0.2.10:1234"
		request.Header.Set("X-Forwarded-User", string(role))
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, signAsProxy(request))
		return response
	}
	list := func() hostedWorkspaces {
		t.Helper()
		response := call(models.RoleAdmin, http.MethodGet, "/api/hosted-workspaces", "")
		var listed hostedWorkspaces
		if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &listed) != nil {
			t.Fatalf("list status = %d body = %s", response.Code, response.Body.String())
		}
		return listed
	}

	for _, role := range []models.Role{models.RoleViewer, models.RoleEditor} {
		if response := call(role, http.MethodGet, "/api/hosted-workspaces", ""); response.Code != http.StatusForbidden {
			t.Fatalf("%s reads the allowed remotes: status = %d", role, response.Code)
		}
		if response := call(role, http.MethodPost, "/api/hosted-workspaces", `{"remoteUrl":"`+origin+`/team/sandbox.git"}`); response.Code != http.StatusForbidden {
			t.Fatalf("%s adds a workspace: status = %d", role, response.Code)
		}
	}
	if listed := list(); len(listed.AllowedRemotes) != 1 || len(listed.Workspaces) != 0 || listed.JiraIntegrations == nil || len(listed.JiraIntegrations) != 0 {
		t.Fatalf("listed = %#v", listed)
	}
	// A body brings no Jira host and no token variable: the server takes both from its workspaces file alone.
	for _, body := range []string{
		`{"remoteUrl":"` + origin + `/team/sandbox.git","jira":{"deploymentType":"server","baseUrl":"https://jira.example.org","projectKey":"OPS","tokenEnvVar":"KS_PROXY_SIGNATURE_KEY"}}`,
		`{"remoteUrl":"` + origin + `/team/sandbox.git","jiraIntegration":"main","jiraProjectKey":"OPS","tokenEnvVar":"KS_PROXY_SIGNATURE_KEY"}`,
		`{"remoteUrl":"` + origin + `/team/sandbox.git","jiraIntegration":"main","jiraProjectKey":"OPS"}`,
	} {
		if response := call(models.RoleAdmin, http.MethodPost, "/api/hosted-workspaces", body); response.Code != http.StatusBadRequest {
			t.Fatalf("add with %s: status = %d body = %s", body, response.Code, response.Body.String())
		}
	}
	if listed := list(); len(listed.Workspaces) != 0 {
		t.Fatalf("a refused add left a workspace: %#v", listed.Workspaces)
	}
	response := call(models.RoleAdmin, http.MethodPost, "/api/hosted-workspaces", `{"remoteUrl":"`+origin+`/other/sandbox.git"}`)
	if response.Code != http.StatusForbidden || !strings.Contains(response.Body.String(), "remote_not_allowed") {
		t.Fatalf("a remote outside the list: status = %d body = %s", response.Code, response.Body.String())
	}
	response = call(models.RoleAdmin, http.MethodPost, "/api/hosted-workspaces", `{"remoteUrl":"`+origin+`/team/sandbox.git","name":"Sandbox"}`)
	if response.Code != http.StatusAccepted || !strings.Contains(response.Body.String(), `"state":"cloning"`) {
		t.Fatalf("add status = %d body = %s", response.Code, response.Body.String())
	}
	deadline := time.Now().Add(20 * time.Second)
	for {
		listed := list()
		if len(listed.Workspaces) == 1 && listed.Workspaces[0].State == hosted.StateReady {
			break
		}
		if time.Now().After(deadline) || (len(listed.Workspaces) == 1 && listed.Workspaces[0].State == hosted.StateFailed) {
			t.Fatalf("the workspace did not become ready: %#v", listed.Workspaces)
		}
		time.Sleep(20 * time.Millisecond)
	}
	added, found, err := store.Get("sandbox")
	if err != nil || !found || added.AccessMode != models.WorkspaceAccessModeHosted || added.Name != "Sandbox" {
		t.Fatalf("registered = %#v found=%v err=%v", added, found, err)
	}
	// The added workspace is hosted: it takes no write, like one the workspaces file declares.
	if response := call(models.RoleAdmin, http.MethodPut, "/api/workspaces/sandbox", `{}`); response.Code != http.StatusForbidden {
		t.Fatalf("a write in the added workspace: status = %d", response.Code)
	}
	if response := call(models.RoleAdmin, http.MethodDelete, "/api/hosted-workspaces/"+registered.ID, ""); response.Code != http.StatusNotFound {
		t.Fatalf("removing a workspace that is not hosted: status = %d", response.Code)
	}
	if response := call(models.RoleEditor, http.MethodDelete, "/api/hosted-workspaces/sandbox", ""); response.Code != http.StatusForbidden {
		t.Fatalf("an editor removes a workspace: status = %d", response.Code)
	}
	if response := call(models.RoleAdmin, http.MethodDelete, "/api/hosted-workspaces/sandbox", ""); response.Code != http.StatusOK {
		t.Fatalf("remove status = %d body = %s", response.Code, response.Body.String())
	}
	if _, found, _ := store.Get("sandbox"); found {
		t.Fatal("the removed workspace is still registered")
	}
	if _, err := os.Stat(filepath.Join(root, "sandbox")); !os.IsNotExist(err) {
		t.Fatalf("the checkout must be gone: %v", err)
	}
	if _, found, _ := store.Get(registered.ID); !found {
		t.Fatal("the registered workspace must stay")
	}
}

// A server that lists no remote adds nothing, with sign-in and without.
func TestAServerWithNoAllowedRemoteAddsNoHostedWorkspace(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	handler := apiHandler.Routes()
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/hosted-workspaces", strings.NewReader(`{"remoteUrl":"https://git.example.com/team/app.git"}`)))
	if response.Code != http.StatusForbidden {
		t.Fatalf("status = %d body = %s", response.Code, response.Body.String())
	}
}
