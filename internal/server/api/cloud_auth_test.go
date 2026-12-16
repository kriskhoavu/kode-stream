package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"kode-stream/internal/audit"
	"kode-stream/internal/common/models"
	"kode-stream/internal/system"
)

func TestSharedServerRequiresSessionOutsideHealthAndAuth(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	handler := withTestRuntime(apiHandler, testCloudRuntimeConfig()).Routes()

	health := httptest.NewRecorder()
	handler.ServeHTTP(health, httptest.NewRequest(http.MethodGet, "/api/health", nil))
	if health.Code != http.StatusOK {
		t.Fatalf("health status = %d", health.Code)
	}

	state := httptest.NewRecorder()
	handler.ServeHTTP(state, httptest.NewRequest(http.MethodGet, "/api/state", nil))
	if state.Code != http.StatusUnauthorized {
		t.Fatalf("state status = %d body = %s", state.Code, state.Body.String())
	}
}

func TestSharedServerDirectIdentityHeadersAreRejectedOutsideTrustedProxy(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	config := testCloudRuntimeConfig()
	config.TrustedProxyCIDRs = []string{"10.0.0.0/8"}
	handler := withTestRuntime(apiHandler, config).Routes()
	request := httptest.NewRequest(http.MethodGet, "/api/state", nil)
	request.RemoteAddr = "192.0.2.1:1234"
	request.Header.Set("X-Forwarded-User", "forged-admin")
	signAsProxy(request)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("forged headers authenticated: %d %s", response.Code, response.Body.String())
	}
}

// An agent runs beside the server and shares its address. Without the proxy's key it is nobody.
func TestSharedServerIdentityHeadersNeedTheProxySignature(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	handler := withTestRuntime(apiHandler, testCloudRuntimeConfig()).Routes()
	for _, forge := range []func(*http.Request){
		func(r *http.Request) {},
		func(r *http.Request) {
			r.Header.Set(proxySignatureHeader, "sha256 AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
		},
	} {
		request := httptest.NewRequest(http.MethodGet, "/api/state", nil)
		request.RemoteAddr = "192.0.2.10:1234"
		request.Header.Set("X-Forwarded-User", "admin")
		request.Header.Set("X-Forwarded-Email", "admin@example.com")
		forge(request)
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if response.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d body = %s", response.Code, response.Body.String())
		}
	}
}

// The proxy passes these headers on from a browser untouched, so they must decide nothing.
func TestSharedServerIgnoresTheIdentityABrowserCanSend(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	handler := withTestRuntime(apiHandler, testCloudRuntimeConfig()).Routes()
	request := httptest.NewRequest(http.MethodGet, "/api/state", nil)
	request.Header.Set("X-Forwarded-User", "viewer")
	request.Header.Set("X-Kode-Stream-Role", "admin")
	request.Header.Set("X-Kode-Stream-Subject", "admin")
	request.Header.Set("X-Kode-Stream-Email", "admin@example.com")
	request.Header.Set("X-Auth-Request-User", "admin")
	request.Header.Set("X-Auth-Request-Email", "admin@example.com")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, signAsProxy(request))
	var payload struct {
		User models.CloudUser `json:"user"`
		Role models.CloudRole `json:"role"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if response.Code != http.StatusOK || payload.Role != models.CloudRoleViewer || payload.User.Subject != "viewer" {
		t.Fatalf("status = %d payload = %#v", response.Code, payload)
	}
}

func TestSharedServerAuditReadsAreTenantScoped(t *testing.T) {
	apiHandler, _, _, store := reliabilityTestAPI(t)
	owner := stableCloudUserID("editor")
	for _, eventOwner := range []string{owner, stableCloudUserID("other"), ""} {
		if _, err := store.Append(models.AuditEvent{OwnerUserID: eventOwner, WorkspaceID: "workspace", Operation: "scan", Status: models.AuditStatusSuccess}); err != nil {
			t.Fatal(err)
		}
	}
	apiHandler = withTestRuntime(apiHandler, testCloudRuntimeConfig())
	response := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/api/audit-events?limit=10", nil)
	request.Header.Set("X-Forwarded-User", "editor")
	signAsProxy(request)
	apiHandler.Routes().ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
	}
	var events []models.AuditEvent
	if err := json.Unmarshal(response.Body.Bytes(), &events); err != nil || len(events) != 1 || events[0].OwnerUserID != owner {
		t.Fatalf("events=%#v err=%v", events, err)
	}
	if queried, err := store.QueryContext(context.Background(), audit.Query{OwnerUserID: owner}); err != nil || len(queried) != 1 {
		t.Fatalf("repository query=%#v err=%v", queried, err)
	}
}

func TestSharedServerCallbackBootstrapsAdminFromAllowlist(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	handler := withTestRuntime(apiHandler, testAppOIDCRuntimeConfig()).Routes()

	callback := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/api/auth/callback", nil)
	request.Header.Set("X-Forwarded-Email", "admin@example.com")
	request.Header.Set("X-Forwarded-User", "admin-subject")
	handler.ServeHTTP(callback, signAsProxy(request))
	if callback.Code != http.StatusOK {
		t.Fatalf("callback status = %d body = %s", callback.Code, callback.Body.String())
	}

	state := httptest.NewRecorder()
	stateRequest := httptest.NewRequest(http.MethodGet, "/api/state", nil)
	for _, cookie := range callback.Result().Cookies() {
		stateRequest.AddCookie(cookie)
	}
	handler.ServeHTTP(state, stateRequest)
	if state.Code != http.StatusOK {
		t.Fatalf("state status = %d body = %s", state.Code, state.Body.String())
	}
	var payload struct {
		Role         models.CloudRole           `json:"role"`
		User         models.CloudUser           `json:"user"`
		Capabilities map[models.Capability]bool `json:"capabilities"`
	}
	if err := json.Unmarshal(state.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Role != models.CloudRoleAdmin || payload.User.Email != "admin@example.com" || !payload.Capabilities[models.CapabilitySystem] {
		t.Fatalf("payload = %#v", payload)
	}
}

func TestSharedServerViewerCannotMutateRoutes(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	handler := withTestRuntime(apiHandler, testAppOIDCRuntimeConfig()).Routes()

	request := httptest.NewRequest(http.MethodPost, "/api/workspaces", strings.NewReader(`{}`))
	request.Header.Set("X-Forwarded-User", "viewer")
	signAsProxy(request)
	request.Header.Set(csrfHeader, stableCloudUserID("viewer:csrf"))
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, request)

	if response.Code != http.StatusForbidden {
		t.Fatalf("status = %d body = %s", response.Code, response.Body.String())
	}
}

func TestSystemAndStorageRoutesTakeSystemOrRuntime(t *testing.T) {
	apiHandler := &API{}
	apiHandler.initializeControllers()
	shared := testCloudRuntimeConfig()
	for _, route := range routeManifest(apiHandler) {
		if route.access != protectedRoute || (route.owner != "system" && route.owner != "storage") {
			continue
		}
		policy, _ := policyForRoute(route)
		want := models.CapabilitySystem
		if hostRoutes[route.method+" "+route.path] {
			want = models.CapabilityHost
		}
		if policy.capability != want {
			t.Fatalf("%s %s policy = %#v, want %s", route.method, route.path, policy, want)
		}
		for role, allowed := range map[models.CloudRole]bool{models.CloudRoleViewer: false, models.CloudRoleEditor: false, models.CloudRoleAdmin: want == models.CapabilitySystem} {
			if got := shared.Capabilities(role)[policy.capability]; got != allowed {
				t.Fatalf("role %q on a shared server reaches %s %s = %v, want %v", role, route.method, route.path, got, allowed)
			}
		}
	}
}

func TestDomain02SystemStorageRouteHTTPRoleMatrix(t *testing.T) {
	cloudAPI, _, _, _ := reliabilityTestAPI(t)
	cloudHandler := withTestRuntime(cloudAPI, testAppOIDCRuntimeConfig()).Routes()
	localHandler := (&API{}).Routes()
	for _, route := range routeManifest(cloudAPI) {
		if route.owner != "system" && route.owner != "storage" {
			continue
		}
		path := "/api" + route.path
		for _, role := range []models.CloudRole{models.CloudRoleViewer, models.CloudRoleEditor} {
			response := httptest.NewRecorder()
			request := httptest.NewRequest(route.method, path, strings.NewReader(`{}`))
			request.Header.Set("X-Forwarded-User", string(role))
			signAsProxy(request)
			if isMutatingMethod(route.method) {
				request.Header.Set(csrfHeader, stableCloudUserID(string(role)+":csrf"))
			}
			cloudHandler.ServeHTTP(response, request)
			if response.Code != http.StatusForbidden {
				t.Errorf("%s %s role=%s status=%d body=%s", route.method, path, role, response.Code, response.Body.String())
			}
		}
		admin := httptest.NewRecorder()
		adminRequest := httptest.NewRequest(route.method, path, strings.NewReader(`{}`))
		adminRequest.Header.Set("X-Forwarded-User", "admin")
		signAsProxy(adminRequest)
		if isMutatingMethod(route.method) {
			adminRequest.Header.Set(csrfHeader, stableCloudUserID("admin:csrf"))
		}
		cloudHandler.ServeHTTP(admin, adminRequest)
		// A host route acts on the server's own machine, which nobody who signs in uses.
		if hostRoutes[route.method+" "+route.path] {
			if admin.Code != http.StatusForbidden {
				t.Errorf("admin reached host route %s %s: %d %s", route.method, path, admin.Code, admin.Body.String())
			}
		} else if admin.Code == http.StatusForbidden || admin.Code == http.StatusUnauthorized {
			t.Errorf("admin denied %s %s: %d %s", route.method, path, admin.Code, admin.Body.String())
		}

		local := httptest.NewRecorder()
		localHandler.ServeHTTP(local, httptest.NewRequest(route.method, path, strings.NewReader(`{}`)))
		if local.Code == http.StatusForbidden || local.Code == http.StatusUnauthorized {
			t.Errorf("a server without sign-in denied %s %s: %d %s", route.method, path, local.Code, local.Body.String())
		}
	}
}

func TestSharedServerEditorMutationsUseTrustedProxyCSRF(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	handler := withTestRuntime(apiHandler, testAppOIDCRuntimeConfig()).Routes()
	// The handler answers 503 because this API has no harness: the request got past authorization.

	request := httptest.NewRequest(http.MethodPost, "/api/harness/tasks", strings.NewReader(`{}`))
	request.Header.Set("X-Forwarded-User", "editor")
	signAsProxy(request)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("proxy csrf status = %d body = %s", response.Code, response.Body.String())
	}

	withCSRF := httptest.NewRecorder()
	request = httptest.NewRequest(http.MethodPost, "/api/harness/tasks", strings.NewReader(`{}`))
	request.Header.Set("X-Forwarded-User", "editor")
	signAsProxy(request)
	request.Header.Set(csrfHeader, stableCloudUserID("editor:csrf"))
	handler.ServeHTTP(withCSRF, request)
	if withCSRF.Code != http.StatusServiceUnavailable {
		t.Fatalf("csrf status = %d body = %s", withCSRF.Code, withCSRF.Body.String())
	}
}

func TestSharedServerLogoutDelegatesToTrustedProxy(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	handler := withTestRuntime(apiHandler, testCloudRuntimeConfig()).Routes()
	logout := httptest.NewRecorder()
	logoutRequest := httptest.NewRequest(http.MethodPost, "/api/auth/logout", nil)
	handler.ServeHTTP(logout, logoutRequest)
	if logout.Code != http.StatusOK || !strings.Contains(logout.Body.String(), "/oauth2/sign_out") {
		t.Fatalf("logout status = %d body=%s", logout.Code, logout.Body.String())
	}
}

func TestSharedServerOauth2ProxyHeadersAuthenticateWithoutAppSession(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	handler := withTestRuntime(apiHandler, testCloudRuntimeConfig()).Routes()

	response := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/api/state", nil)
	request.Header.Set("X-Forwarded-User", "keycloak-subject")
	request.Header.Set("X-Forwarded-Email", "admin@example.com")
	request.Header.Set("X-Forwarded-Preferred-Username", "Admin")
	handler.ServeHTTP(response, signAsProxy(request))

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", response.Code, response.Body.String())
	}
	var payload struct {
		User models.CloudUser `json:"user"`
		Role models.CloudRole `json:"role"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if payload.User.Email != "admin@example.com" || payload.User.Name != "Admin" || payload.Role != models.CloudRoleAdmin {
		t.Fatalf("payload = %#v", payload)
	}
}

func TestSharedServerOauth2ProxyMutationsRelyOnProxyCsrf(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	handler := withTestRuntime(apiHandler, testCloudRuntimeConfig()).Routes()

	response := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPost, "/api/harness/tasks", strings.NewReader(`{}`))
	request.Header.Set("X-Forwarded-User", "admin")
	request.Header.Set("X-Forwarded-Email", "admin@example.com")
	handler.ServeHTTP(response, signAsProxy(request))

	// 503: this API has no harness, so the request got past authorization without a CSRF header.
	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d body = %s", response.Code, response.Body.String())
	}
}

func TestAServerWithoutSignInNeedsNoSession(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	handler := apiHandler.Routes()
	response := httptest.NewRecorder()

	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/state", nil))

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", response.Code, response.Body.String())
	}
}

const testProxySignatureKey = "sha256:fixture-proxy-signature-key-0123456789"

func testCloudRuntimeConfig() system.RuntimeConfig {
	config := system.RuntimeConfig{
		AuthMode:          system.AuthModeOAuth2Proxy,
		CookieSecret:      "test-secret",
		AdminUsers:        []string{"admin@example.com", "admin"},
		EditorUsers:       []string{"editor"},
		TrustedProxyCIDRs: []string{"192.0.2.0/24"},
		ProxySignatureKey: testProxySignatureKey,
	}
	return config
}

func testAppOIDCRuntimeConfig() system.RuntimeConfig {
	config := testCloudRuntimeConfig()
	return config
}
