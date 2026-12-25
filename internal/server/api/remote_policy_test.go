package api

import (
	"encoding/json"
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"kode-stream/internal/common/models"
	"kode-stream/internal/remote"
	"kode-stream/internal/system"
)

// walkedRoutes puts every route of the manifest behind its real gate, with a handler that only answers 204. The walk
// then proves the gate and runs no file dialog, terminal or Git command.
// closedRouteCount is how many routes of the manifest a paired browser never gets.
const closedRouteCount = 18

func walkedRoutes(t *testing.T, config system.RuntimeConfig) (http.Handler, []routeSpec, *remote.Refusals) {
	t.Helper()
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	refusals := &remote.Refusals{}
	apiHandler.remoteRefusals, apiHandler.auth.remoteRefusals = refusals, refusals
	withTestRuntime(apiHandler, config)
	apiHandler.initializeControllers()
	routes := routeManifest(apiHandler)
	for index := range routes {
		routes[index].handler = func(c *gin.Context) { c.Status(http.StatusNoContent) }
	}
	handler := newTransport(func(group *gin.RouterGroup) { registerRoutes(group, routes, apiHandler.auth, refusals) })
	return handler, routes, refusals
}

func walk(handler http.Handler, route routeSpec, asRemote bool) int {
	request := httptest.NewRequest(route.method, routePath(route), strings.NewReader(`{}`))
	if asRemote {
		request = request.WithContext(remote.WithIdentity(request.Context(), remote.Identity{Login: remoteTestLogin}))
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response.Code
}

// closedToRemote is the whole list of what a paired browser never gets, written here by hand so a change of the route
// policy cannot change it silently: three families a remote browser is never the caller of, and the six routes that
// manage remote access or show who was refused.
func closedToRemote(route routeSpec) bool {
	switch route.owner {
	case "chat-tools", "harness-bot", "auth":
		return true
	}
	switch route.method + " " + route.path {
	case "GET /remote/access", "POST /remote/pairings", "GET /remote/sessions", "DELETE /remote/sessions/:id", "DELETE /remote/sessions", "DELETE /remote/attempts":
		return true
	}
	return false
}

// Gate 5. Exactly the routes of closedToRemote answer 403 to a remote request. Every other route passes, because a
// paired browser is the owner, and a local request gets what it got before.
func TestGate5ClosesExactlyTheMachineOnlyRoutesToARemoteRequest(t *testing.T) {
	config := system.RuntimeConfig{AuthMode: system.AuthModeNone}
	handler, routes, refusals := walkedRoutes(t, config)
	closed := 0
	for _, route := range routes {
		key := route.method + " " + route.path
		localOnly, decided := remoteDecision(route)
		if !decided {
			t.Errorf("%s (family %q) has no remote decision", key, route.owner)
			continue
		}
		if localOnly != closedToRemote(route) {
			t.Errorf("%s: the decision says local-only = %v, the list says %v", key, localOnly, closedToRemote(route))
		}
		want := http.StatusNoContent
		if closedToRemote(route) {
			want = http.StatusForbidden
			closed++
		}
		if route.access == protectedRoute {
			if policy, _ := policyForRoute(route); policy.localOnly != localOnly {
				t.Errorf("%s: the policy says local-only = %v, the decision says %v", key, policy.localOnly, localOnly)
			}
		}
		if got := walk(handler, route, true); got != want {
			t.Errorf("remote %s: status = %d, want %d", key, got, want)
		}
		if got := walk(handler, route, false); got != http.StatusNoContent {
			t.Errorf("local %s: status = %d, want it unchanged", key, got)
		}
	}
	if closed != closedRouteCount {
		t.Errorf("%d routes are closed to a remote request, want %d", closed, closedRouteCount)
	}
	if counts := refusals.Take(); counts[remote.GatePolicy] != closed || len(counts) != 1 {
		t.Errorf("refusals = %v, want %d on gate 5 and no other", counts, closed)
	}
}

// A new route family opens to nobody until its remote decision is written down.
func TestARouteFamilyWithNoRemoteDecisionFailsTheWalkAndRegistration(t *testing.T) {
	stranger := routeSpec{method: http.MethodGet, path: "/new-family/things", owner: "new-family", access: publicRoute, handler: func(*gin.Context) {}}
	if _, decided := remoteDecision(stranger); decided {
		t.Fatal("an unknown family has a remote decision")
	}
	stranger.access = protectedRoute
	if _, ok := policyForRoute(stranger); ok {
		t.Fatal("an unknown family has a policy")
	}
	for _, access := range []routeAccess{publicRoute, protectedRoute} {
		stranger.access = access
		func() {
			defer func() {
				if recover() == nil {
					t.Errorf("a %s route of an unknown family was registered", access)
				}
			}()
			newTransport(func(group *gin.RouterGroup) {
				registerRoutes(group, []routeSpec{stranger}, &authController{}, nil)
			})
		}()
	}

	apiHandler := &API{}
	apiHandler.initializeControllers()
	families, keys := map[string]bool{}, map[string]bool{}
	for _, route := range routeManifest(apiHandler) {
		families[route.owner] = true
		keys[route.method+" "+route.path] = true
	}
	for family := range remoteFamilies {
		if !families[family] {
			t.Errorf("the remote decision names family %q, which owns no route", family)
		}
	}
	for key, reason := range localOnlyRoutes {
		if !keys[key] {
			t.Errorf("the local-only route %s is not in the manifest", key)
		}
		if reason == "" {
			t.Errorf("the local-only route %s has no reason", key)
		}
	}
}

// A paired browser is the owner, so the server's own settings decide what it may do, as they do at the machine.
func TestARemoteSessionHoldsWhatALocalRequestHoldsAndKSDisableStillRules(t *testing.T) {
	open, err := system.ResolveRuntimeConfigFromEnv(func(string) string { return "" })
	if err != nil {
		t.Fatal(err)
	}
	disabled, err := system.ResolveRuntimeConfigFromEnv(func(key string) string {
		return map[string]string{system.EnvDisable: "terminal,chat"}[key]
	})
	if err != nil {
		t.Fatal(err)
	}
	review := routeSpec{method: http.MethodPost, path: "/harness/runs/:id/review-session", owner: "harness", access: protectedRoute}
	chat := routeSpec{method: http.MethodGet, path: "/chat/sessions", owner: "chat", access: protectedRoute}
	dialog := routeSpec{method: http.MethodPost, path: "/system/select-directory", owner: "system", access: protectedRoute}
	register := routeSpec{method: http.MethodPost, path: "/workspaces", owner: "workspace", access: protectedRoute}
	for name, test := range map[string]struct {
		config       system.RuntimeConfig
		review, chat int
	}{
		"by default":             {open, http.StatusNoContent, http.StatusNoContent},
		"KS_DISABLE still rules": {disabled, http.StatusForbidden, http.StatusForbidden},
	} {
		handler, _, _ := walkedRoutes(t, test.config)
		for _, asRemote := range []bool{true, false} {
			if got := walk(handler, review, asRemote); got != test.review {
				t.Errorf("%s, remote = %v: review session = %d, want %d", name, asRemote, got, test.review)
			}
			if got := walk(handler, chat, asRemote); got != test.chat {
				t.Errorf("%s, remote = %v: chat = %d, want %d", name, asRemote, got, test.chat)
			}
			for _, route := range []routeSpec{dialog, register} {
				if got := walk(handler, route, asRemote); got != http.StatusNoContent {
					t.Errorf("%s, remote = %v: %s %s = %d", name, asRemote, route.method, route.path, got)
				}
			}
		}
	}
}

func TestStateReportsARemoteRequestAndItsCapabilities(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	handler := withTestRuntime(apiHandler, system.RuntimeConfig{AuthMode: system.AuthModeNone}).Routes()
	read := func(asRemote bool) (bool, map[models.Capability]bool) {
		request := httptest.NewRequest(http.MethodGet, "/api/state", nil)
		if asRemote {
			request = request.WithContext(remote.WithMark(request.Context()))
		}
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		var payload struct {
			Remote       bool                       `json:"remote"`
			Capabilities map[models.Capability]bool `json:"capabilities"`
		}
		if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
			t.Fatalf("state = %d %s", response.Code, response.Body.String())
		}
		return payload.Remote, payload.Capabilities
	}
	isRemote, capabilities := read(true)
	_, local := read(false)
	if !isRemote || !maps.Equal(capabilities, local) {
		t.Fatalf("remote state: remote = %v capabilities = %v, want the local ones %v", isRemote, capabilities, local)
	}
	isRemote, capabilities = read(false)
	if isRemote || !capabilities[models.CapabilityHost] || !capabilities[models.CapabilityTerminal] {
		t.Fatalf("local state: remote = %v capabilities = %v", isRemote, capabilities)
	}
}
