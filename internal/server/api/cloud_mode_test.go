package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"kode-stream/internal/common/models"
	"kode-stream/internal/harness"
	"kode-stream/internal/storage"
)

var cloudDeniedCapabilities = []models.Capability{
	models.CapabilityTerminal,
	models.CapabilityAI,
	models.CapabilityGit,
	models.CapabilityWrite,
	models.CapabilityRuntime,
	models.CapabilityVerification,
	models.CapabilityWorkspaceRegistration,
}

func cloudRequest(method, path string, role models.CloudRole) *http.Request {
	request := httptest.NewRequest(method, path, strings.NewReader(`{}`))
	request.RemoteAddr = "192.0.2.10:1234"
	request.Header.Set("X-Forwarded-User", string(role))
	signAsProxy(request)
	if isMutatingMethod(method) {
		request.Header.Set(csrfHeader, stableCloudUserID(string(role)+":csrf"))
	}
	return request
}

func TestCloudModeGrantsOnlyReadHarnessAndSystem(t *testing.T) {
	cases := map[models.CloudRole][]models.Capability{
		models.CloudRoleViewer: {models.CapabilityRead},
		models.CloudRoleEditor: {models.CapabilityRead, models.CapabilityHarness},
		models.CloudRoleAdmin:  {models.CapabilityRead, models.CapabilityHarness, models.CapabilitySystem},
	}
	for role, granted := range cases {
		capabilities := roleCapabilities(role)
		want := map[models.Capability]bool{}
		for _, capability := range granted {
			want[capability] = true
		}
		for _, capability := range append(cloudDeniedCapabilities, models.CapabilityRead, models.CapabilityHarness, models.CapabilitySystem) {
			if capabilities[capability] != want[capability] {
				t.Errorf("role %s capability %s = %v, want %v", role, capability, capabilities[capability], want[capability])
			}
		}
	}
}

func TestCloudModeRefusesEveryDeniedRouteForAnAdmin(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	cloud := withTestRuntime(apiHandler, testCloudRuntimeConfig()).Routes()
	denied := map[models.Capability]bool{}
	for _, capability := range cloudDeniedCapabilities {
		denied[capability] = true
	}
	checked := map[models.Capability]int{}
	for _, route := range routeManifest(apiHandler) {
		if route.access != protectedRoute {
			continue
		}
		policy, _ := policyForRoute(route)
		if !denied[policy.capability] {
			continue
		}
		checked[policy.capability]++
		path := "/api" + strings.ReplaceAll(strings.ReplaceAll(route.path, ":id", "w1"), ":", "x")
		response := httptest.NewRecorder()
		cloud.ServeHTTP(response, cloudRequest(route.method, path, models.CloudRoleAdmin))
		if response.Code != http.StatusForbidden {
			t.Errorf("Cloud admin %s %s status = %d, want 403", route.method, route.path, response.Code)
		}
	}
	// Runtime and workspace registration have no route of their own: their routes take Write.
	for _, capability := range []models.Capability{models.CapabilityTerminal, models.CapabilityAI, models.CapabilityGit, models.CapabilityWrite, models.CapabilityVerification} {
		if checked[capability] == 0 {
			t.Errorf("no route checked for capability %s", capability)
		}
	}
}

func TestCloudStateReportsModeAndCapabilities(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	handler := withTestRuntime(apiHandler, testCloudRuntimeConfig()).Routes()
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, cloudRequest(http.MethodGet, "/api/state", models.CloudRoleEditor))
	if response.Code != http.StatusOK {
		t.Fatalf("state status = %d body = %s", response.Code, response.Body.String())
	}
	var payload struct {
		Mode         models.RuntimeMode         `json:"mode"`
		Capabilities map[models.Capability]bool `json:"capabilities"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Mode != models.RuntimeModeCloud || !payload.Capabilities[models.CapabilityHarness] || payload.Capabilities[models.CapabilityTerminal] || payload.Capabilities[models.CapabilityWrite] {
		t.Fatalf("payload = %#v", payload)
	}
}

func TestCloudServerTakesHarnessChangesButNoReviewSession(t *testing.T) {
	repository, closeStore, err := storage.OpenSQLiteHarness(filepath.Join(t.TempDir(), "harness.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = closeStore() })
	service := harness.New(harness.Dependencies{Repository: repository, Workspaces: harnessTestWorkspaces{"ws": {ID: "ws"}}, Config: harness.Config{Headless: true}})
	cloud := New(Dependencies{Harness: service, RuntimeConfig: testCloudRuntimeConfig()}).Routes()

	created := httptest.NewRecorder()
	cloud.ServeHTTP(created, cloudRequestWithBody(http.MethodPost, "/api/harness/tasks", models.CloudRoleEditor, `{"workspaceId":"ws","key":"PM-9","startNow":false}`))
	if created.Code != http.StatusCreated {
		t.Fatalf("create = %d body = %s", created.Code, created.Body.String())
	}
	session := httptest.NewRecorder()
	cloud.ServeHTTP(session, cloudRequestWithBody(http.MethodPost, "/api/harness/runs/run-1/review-session", models.CloudRoleAdmin, `{"provider":"claude","columns":80,"rows":24}`))
	if session.Code != http.StatusForbidden {
		t.Fatalf("review session = %d body = %s", session.Code, session.Body.String())
	}

}

func TestCloudViewerLoadsTheBoardsPlans(t *testing.T) {
	apiHandler, workspace, _, _ := reliabilityTestAPI(t)
	handler := withTestRuntime(apiHandler, testCloudRuntimeConfig()).Routes()
	for _, path := range []string{"/workstream/checkout", "/workstream/branch"} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, cloudRequestWithBody(http.MethodPost, "/api/workspaces/"+workspace.ID+path, models.CloudRoleViewer, `{}`))
		if response.Code == http.StatusForbidden || response.Code == http.StatusUnauthorized {
			t.Fatalf("%s status = %d body = %s", path, response.Code, response.Body.String())
		}
	}
}

func cloudRequestWithBody(method, path string, role models.CloudRole, body string) *http.Request {
	request := cloudRequest(method, path, role)
	request.Body = io.NopCloser(strings.NewReader(body))
	request.ContentLength = int64(len(body))
	request.Header.Set("Content-Type", "application/json")
	return signAsProxy(request)
}

func TestCloudListsTheHostedWorkspacesToEveryone(t *testing.T) {
	apiHandler, workspace, _, _ := reliabilityTestAPI(t)
	handler := withTestRuntime(apiHandler, testCloudRuntimeConfig()).Routes()
	for _, person := range []models.CloudRole{models.CloudRoleViewer, models.CloudRoleEditor} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, cloudRequest(http.MethodGet, "/api/workspaces", person))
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
