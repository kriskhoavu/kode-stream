package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"kode-stream/internal/common/models"
	"kode-stream/internal/harness"
	"kode-stream/internal/storage"
	"kode-stream/internal/system"
)

func signInRequest(method, path string, role models.Role) *http.Request {
	request := httptest.NewRequest(method, path, strings.NewReader(`{}`))
	request.RemoteAddr = "192.0.2.10:1234"
	request.Header.Set("X-Forwarded-User", string(role))
	return signAsProxy(request)
}

func routePath(route routeSpec) string {
	return "/api" + strings.ReplaceAll(strings.ReplaceAll(route.path, ":id", "w1"), ":", "x")
}

// Every protected route answers 403 when its capability is off, with sign-in and without. Read is never off.
func TestEveryRouteAnswers403WhenItsCapabilityIsOff(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	checked := map[models.Capability]int{}
	for _, route := range routeManifest(apiHandler) {
		if route.access != protectedRoute {
			continue
		}
		policy, _ := policyForRoute(route)
		if policy.capability == models.CapabilityRead {
			continue
		}
		checked[policy.capability]++
		disableable := slices.Contains(system.Disableable, policy.capability)
		if disableable {
			local := system.RuntimeConfig{AuthMode: system.AuthModeNone, Disabled: []models.Capability{policy.capability}}
			response := httptest.NewRecorder()
			withTestRuntime(apiHandler, local).Routes().ServeHTTP(response, httptest.NewRequest(route.method, routePath(route), strings.NewReader(`{}`)))
			if response.Code != http.StatusForbidden {
				t.Errorf("without sign-in, %s off: %s %s status = %d, want 403", policy.capability, route.method, route.path, response.Code)
			}
		}
		shared := testSignInRuntimeConfig()
		role := models.RoleAdmin
		if disableable {
			shared.Disabled = []models.Capability{policy.capability}
		} else {
			role = models.RoleEditor // system is the admin's alone
		}
		response := httptest.NewRecorder()
		withTestRuntime(apiHandler, shared).Routes().ServeHTTP(response, signInRequest(route.method, routePath(route), role))
		if response.Code != http.StatusForbidden {
			t.Errorf("with sign-in, %s off: %s %s status = %d, want 403", policy.capability, route.method, route.path, response.Code)
		}
	}
	for _, capability := range system.AllCapabilities {
		if capability != models.CapabilityRead && checked[capability] == 0 {
			t.Errorf("no route declares capability %s", capability)
		}
	}
}

// A server with sign-in takes no change on the server's machine or in a hosted checkout: no file, Git, AI session,
// verification or host action. Every changing route answers 403 to an admin, except these, which change only
// the harness or a person's own board, or remove a hosted workspace an admin added. Adding one answers 403 until
// KS_ALLOWED_REMOTES lists a remote.
var signInChanges = map[string]bool{
	"DELETE /hosted-workspaces/:id":             true,
	"POST /saved-filters":                       true,
	"DELETE /saved-filters/:id":                 true,
	"POST /recent-items":                        true,
	"POST /workspaces/:id/workstream/branch":    true,
	"POST /workspaces/:id/workstream/checkout":  true,
	"POST /workspaces/:id/reviews/branch":       true,
	"POST /workspaces/:id/settings-file/export": true,
	"POST /workspaces/:id/settings-file/import": true,
}

func TestAServerWithSignInRefusesEveryOtherChangeForAnAdmin(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	handler := withTestRuntime(apiHandler, testSignInRuntimeConfig()).Routes()
	for _, route := range routeManifest(apiHandler) {
		if route.access != protectedRoute || !isMutatingMethod(route.method) {
			continue
		}
		key := route.method + " " + route.path
		harnessChange := strings.HasPrefix(route.path, "/harness/") && !strings.HasSuffix(route.path, "/review-session")
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, signInRequest(route.method, routePath(route), models.RoleAdmin))
		refused := response.Code == http.StatusForbidden
		if allowed := signInChanges[key] || harnessChange; allowed == refused {
			t.Errorf("%s status = %d, allowed = %v", key, response.Code, allowed)
		}
	}
}

// The host routes act on the machine the server runs on. They declare host, which a server with sign-in holds off.
func TestAServerWithSignInRefusesTheHostRoutesToAnAdmin(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	handler := withTestRuntime(apiHandler, testSignInRuntimeConfig()).Routes()
	for key := range hostRoutes {
		method, path, _ := strings.Cut(key, " ")
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, signInRequest(method, "/api"+path, models.RoleAdmin))
		if response.Code != http.StatusForbidden {
			t.Errorf("%s status = %d, want 403", key, response.Code)
		}
	}
}

func TestStateReportsThePersonAndCapabilitiesAndNoMode(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	handler := withTestRuntime(apiHandler, testSignInRuntimeConfig()).Routes()
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, signInRequest(http.MethodGet, "/api/state", models.RoleEditor))
	if response.Code != http.StatusOK {
		t.Fatalf("state status = %d body = %s", response.Code, response.Body.String())
	}
	var payload map[string]json.RawMessage
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if _, ok := payload["mode"]; ok {
		t.Fatalf("state names a mode: %s", response.Body.String())
	}
	var capabilities map[models.Capability]bool
	_ = json.Unmarshal(payload["capabilities"], &capabilities)
	if !capabilities[models.CapabilityHarness] || capabilities[models.CapabilityTerminal] || capabilities[models.CapabilityWrite] || capabilities[models.CapabilitySystem] {
		t.Fatalf("capabilities = %#v", capabilities)
	}
	if _, ok := payload["user"]; !ok {
		t.Fatalf("state names no person: %s", response.Body.String())
	}

	local := httptest.NewRecorder()
	withTestRuntime(apiHandler, system.RuntimeConfig{AuthMode: system.AuthModeNone, Disabled: []models.Capability{models.CapabilityTerminal}}).Routes().ServeHTTP(local, httptest.NewRequest(http.MethodGet, "/api/state", nil))
	var localPayload struct {
		User         *models.User               `json:"user"`
		Role         models.Role                `json:"role"`
		Capabilities map[models.Capability]bool `json:"capabilities"`
	}
	if err := json.Unmarshal(local.Body.Bytes(), &localPayload); err != nil {
		t.Fatal(err)
	}
	if localPayload.User != nil || localPayload.Role != models.RoleAdmin || localPayload.Capabilities[models.CapabilityTerminal] || !localPayload.Capabilities[models.CapabilityGit] {
		t.Fatalf("state without sign-in = %s", local.Body.String())
	}
}

// The owner's example: a server nobody signs in to, with KS_DISABLE=terminal, serves no terminal route.
func TestDisableTerminalWithoutSignInServesNoTerminalRoute(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	config, err := system.ResolveRuntimeConfigFromEnv(func(key string) string {
		return map[string]string{system.EnvDisable: "terminal"}[key]
	})
	if err != nil {
		t.Fatal(err)
	}
	handler := withTestRuntime(apiHandler, config).Routes()
	terminalRoutes := 0
	for _, route := range routeManifest(apiHandler) {
		if route.access != protectedRoute {
			continue
		}
		if policy, _ := policyForRoute(route); policy.capability != models.CapabilityTerminal {
			continue
		}
		terminalRoutes++
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(route.method, routePath(route), strings.NewReader(`{"provider":"claude","columns":80,"rows":24}`)))
		if response.Code != http.StatusForbidden {
			t.Errorf("%s %s status = %d, want 403", route.method, route.path, response.Code)
		}
	}
	if terminalRoutes == 0 {
		t.Fatal("no route declares the terminal capability")
	}
}

func TestAServerWithSignInTakesHarnessChangesButNoReviewSession(t *testing.T) {
	repository, closeStore, err := storage.OpenSQLiteHarness(filepath.Join(t.TempDir(), "harness.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = closeStore() })
	service := harness.New(harness.Dependencies{Repository: repository, Workspaces: harnessTestWorkspaces{"ws": {ID: "ws"}}, Config: harness.Config{SignIn: true}})
	signedIn := New(Dependencies{Harness: service, RuntimeConfig: testSignInRuntimeConfig()}).Routes()

	created := httptest.NewRecorder()
	signedIn.ServeHTTP(created, signInRequestWithBody(http.MethodPost, "/api/harness/tasks", models.RoleEditor, `{"workspaceId":"ws","key":"PM-9","startNow":false}`))
	if created.Code != http.StatusCreated {
		t.Fatalf("create = %d body = %s", created.Code, created.Body.String())
	}
	session := httptest.NewRecorder()
	signedIn.ServeHTTP(session, signInRequestWithBody(http.MethodPost, "/api/harness/runs/run-1/review-session", models.RoleAdmin, `{"provider":"claude","columns":80,"rows":24}`))
	if session.Code != http.StatusForbidden {
		t.Fatalf("review session = %d body = %s", session.Code, session.Body.String())
	}

}

func TestAServerWithSignInViewerLoadsTheBoardsPlans(t *testing.T) {
	apiHandler, workspace, _, _ := reliabilityTestAPI(t)
	handler := withTestRuntime(apiHandler, testSignInRuntimeConfig()).Routes()
	for _, path := range []string{"/workstream/checkout", "/workstream/branch"} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, signInRequestWithBody(http.MethodPost, "/api/workspaces/"+workspace.ID+path, models.RoleViewer, `{}`))
		if response.Code == http.StatusForbidden || response.Code == http.StatusUnauthorized {
			t.Fatalf("%s status = %d body = %s", path, response.Code, response.Body.String())
		}
	}
}

func signInRequestWithBody(method, path string, role models.Role, body string) *http.Request {
	request := signInRequest(method, path, role)
	request.Body = io.NopCloser(strings.NewReader(body))
	request.ContentLength = int64(len(body))
	request.Header.Set("Content-Type", "application/json")
	return signAsProxy(request)
}

func TestAServerWithSignInListsTheHostedWorkspacesToEveryone(t *testing.T) {
	apiHandler, workspace, _, _ := reliabilityTestAPI(t)
	handler := withTestRuntime(apiHandler, testSignInRuntimeConfig()).Routes()
	for _, person := range []models.Role{models.RoleViewer, models.RoleEditor} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, signInRequest(http.MethodGet, "/api/workspaces", person))
		if response.Code != http.StatusOK {
			t.Fatalf("%s status = %d body = %s", person, response.Code, response.Body.String())
		}
		var listed []models.WorkspaceConfig
		if err := json.Unmarshal(response.Body.Bytes(), &listed); err != nil {
			t.Fatal(err)
		}
		if len(listed) != 1 || listed[0].ID != workspace.ID {
			t.Fatalf("%s listed = %#v", person, listed)
		}
	}
}

// Where nobody signs in, a hosted workspace keeps its action limits beside workspaces registered in the browser.
func TestAHostedWorkspaceKeepsItsLimitsWithoutSignIn(t *testing.T) {
	apiHandler, registered, idx, _ := reliabilityTestAPI(t)
	reg := apiHandler.auth.workspaces.(interface {
		Declare(models.WorkspaceConfig) (models.WorkspaceConfig, error)
	})
	hosted := registered
	// The hosted checkout sits in a Git folder of its own, so a registration around it or inside it is a Git workspace.
	around := t.TempDir()
	hosted.ID, hosted.Name, hosted.Path, hosted.AccessMode = "hosted-one", "Hosted", filepath.Join(around, "checkout"), models.WorkspaceAccessModeHosted
	inside := filepath.Join(hosted.Path, "nested")
	for _, folder := range []string{filepath.Join(inside, "plans"), filepath.Join(around, "plans")} {
		if err := os.MkdirAll(folder, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for _, folder := range []string{around, hosted.Path, inside} {
		if output, err := exec.Command("git", "init", "-q", "-b", "main", folder).CombinedOutput(); err != nil {
			t.Fatalf("git init %s: %v\n%s", folder, err, output)
		}
		if output, err := exec.Command("git", "-C", folder, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "start").CombinedOutput(); err != nil {
			t.Fatalf("git commit %s: %v\n%s", folder, err, output)
		}
	}
	if _, err := reg.Declare(hosted); err != nil {
		t.Fatal(err)
	}
	if err := idx.ReplaceWorkspace(hosted.ID, []models.ItemDetail{{ItemSummary: models.ItemSummary{ID: "hosted-item", WorkspaceID: hosted.ID, Title: "Hosted"}}}, nil, time.Now()); err != nil {
		t.Fatal(err)
	}
	handler := withTestRuntime(apiHandler, system.RuntimeConfig{AuthMode: system.AuthModeNone}).Routes()
	serveBody := func(method, path, body string) (int, string) {
		response := httptest.NewRecorder()
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		handler.ServeHTTP(response, request)
		return response.Code, response.Body.String()
	}
	serve := func(method, path string) int {
		code, _ := serveBody(method, path, `{}`)
		return code
	}
	for _, request := range []struct{ method, path string }{
		{http.MethodPost, "/api/workspaces/hosted-one/git/push"},
		{http.MethodGet, "/api/workspaces/hosted-one/git/status"},
		{http.MethodPut, "/api/workspaces/hosted-one/files"},
		{http.MethodPost, "/api/workspaces/hosted-one/ai-sessions/embedded"},
		{http.MethodPost, "/api/workspaces/hosted-one/verification-jobs"},
		{http.MethodDelete, "/api/workspaces/hosted-one"},
		{http.MethodPatch, "/api/items/hosted-item/status"},
		{http.MethodPost, "/api/knowledge/workspaces/hosted-one/sync"},
	} {
		if code := serve(request.method, request.path); code != http.StatusForbidden {
			t.Errorf("hosted %s %s status = %d, want 403", request.method, request.path, code)
		}
	}
	// These routes name their workspace in the body, so the service that resolves it refuses the hosted one.
	// Git's own background maintenance writes under .git, so only the checkout's files count.
	files := func() int {
		count := 0
		_ = filepath.WalkDir(hosted.Path, func(_ string, entry os.DirEntry, _ error) error {
			if entry != nil && entry.IsDir() && entry.Name() == ".git" {
				return filepath.SkipDir
			}
			count++
			return nil
		})
		return count
	}
	before := files()
	for _, request := range []struct{ method, path, body string }{
		{http.MethodPost, "/api/items", `{"workspaceId":"hosted-one","source":"plans","title":"Into the checkout"}`},
		{http.MethodPost, "/api/workspaces", `{"name":"Inside","path":` + strconv.Quote(inside) + `,"baselineBranch":"main","sources":["plans"]}`},
		{http.MethodPost, "/api/workspaces", `{"name":"Around","path":` + strconv.Quote(around) + `,"baselineBranch":"main","sources":["plans"]}`},
		{http.MethodPut, "/api/workspaces/" + registered.ID, `{"name":"Moved","path":` + strconv.Quote(inside) + `,"baselineBranch":"main","sources":["plans"]}`},
	} {
		if code, body := serveBody(request.method, request.path, request.body); code != http.StatusForbidden || !strings.Contains(body, "hosted workspace") {
			t.Errorf("%s %s status = %d (%s), want 403", request.method, request.path, code, body)
		}
	}
	if after := files(); after != before {
		t.Fatalf("the hosted checkout went from %d to %d entries", before, after)
	}
	for _, request := range []struct{ method, path string }{
		{http.MethodGet, "/api/workspaces/hosted-one/source-structure"},
		{http.MethodGet, "/api/workspaces/" + registered.ID + "/git/status"},
		{http.MethodPost, "/api/workspaces/" + registered.ID + "/git/fetch"},
	} {
		if code := serve(request.method, request.path); code == http.StatusForbidden || code == http.StatusUnauthorized {
			t.Errorf("%s %s status = %d, want it reached", request.method, request.path, code)
		}
	}
}
