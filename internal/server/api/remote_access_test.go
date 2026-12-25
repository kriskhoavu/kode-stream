package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"kode-stream/internal/remote"
	"kode-stream/internal/system"
)

const remoteTestHost = "laptop.tail1234.ts.net"

const remoteTestLogin = "owner@example.com"

func testRemoteAccess() *RemoteAccess {
	return &RemoteAccess{Gates: remote.Gates{Host: remoteTestHost, Logins: []string{remoteTestLogin}}, Refusals: &remote.Refusals{}}
}

// remoteRequest is a request as Tailscale serve forwards it from the owner's phone.
func remoteRequest(method, target string) *http.Request {
	request := httptest.NewRequest(method, target, strings.NewReader(`{}`))
	request.Host = remoteTestHost
	request.RemoteAddr = "127.0.0.1:50000"
	request.Header.Set("X-Forwarded-Proto", "https")
	request.Header.Set("X-Forwarded-For", "100.101.102.103")
	request.Header.Set("X-Forwarded-Host", remoteTestHost)
	request.Header.Set("Tailscale-User-Login", remoteTestLogin)
	request.Header.Set("Tailscale-User-Name", "Owner")
	if method != http.MethodGet {
		request.Header.Set("Origin", "https://"+remoteTestHost)
		request.Header.Set("Sec-Fetch-Site", "same-origin")
		request.Header.Set("Content-Type", "application/json")
	}
	return request
}

func TestGates1To3EachRefuseWith403AndOneCount(t *testing.T) {
	cases := map[remote.Gate]func(*http.Request){
		remote.GateHost:  func(r *http.Request) { r.Host = "localhost:4317" },
		remote.GateServe: func(r *http.Request) { r.Header.Set("Tailscale-Funnel-Request", "?1") },
		remote.GateLogin: func(r *http.Request) { r.Header.Del("Tailscale-User-Login") },
	}
	for gate, change := range cases {
		access := testRemoteAccess()
		reached := false
		handler := access.Handler(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { reached = true }))
		for _, path := range []string{"/", "/api/health", "/api/state"} {
			request := remoteRequest(http.MethodGet, path)
			change(request)
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, request)
			if response.Code != http.StatusForbidden || reached {
				t.Errorf("gate %d %s: status = %d reached = %v", gate, path, response.Code, reached)
			}
			if strings.Contains(response.Body.String(), "gate") || strings.Contains(response.Body.String(), remoteTestLogin) {
				t.Errorf("gate %d: the refusal says too much: %s", gate, response.Body.String())
			}
		}
		if counts := access.Refusals.Take(); len(counts) != 1 || counts[gate] != 3 {
			t.Errorf("gate %d: counts = %v", gate, counts)
		}
	}
}

func TestAfterGates1To3TheAppIsServedAndTheAPIAnswers401(t *testing.T) {
	access := testRemoteAccess()
	var identity remote.Identity
	handler := access.Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !remote.Is(r.Context()) {
			t.Error("a request of the remote listener is not marked")
		}
		identity, _ = remote.IdentityOf(r.Context())
		w.WriteHeader(http.StatusNoContent)
	}))
	for _, path := range []string{"/", "/chat", "/assets/index.js", "/api/health"} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, remoteRequest(http.MethodGet, path))
		if response.Code != http.StatusNoContent {
			t.Errorf("%s: status = %d", path, response.Code)
		}
		if response.Header().Get("Strict-Transport-Security") == "" || response.Header().Get("X-Frame-Options") != "DENY" {
			t.Errorf("%s: headers = %v", path, response.Header())
		}
	}
	if identity.Login != remoteTestLogin || identity.Source.String() != "100.101.102.103" {
		t.Fatalf("identity = %+v", identity)
	}
	bare := &API{}
	bare.initializeControllers()
	manifest := routeManifest(bare)
	for _, route := range manifest {
		// The health check and the route that redeems a pairing code are the two that need no session.
		if route.path == "/health" || route.path == "/remote/pair" {
			continue
		}
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, remoteRequest(route.method, routePath(route)))
		if response.Code != http.StatusUnauthorized || !strings.Contains(response.Body.String(), "remote_pairing_required") {
			t.Errorf("%s %s: status = %d body = %s", route.method, route.path, response.Code, response.Body.String())
		}
	}
	if counts := access.Refusals.Take(); counts[remote.GateSession] != len(manifest)-2 {
		t.Fatalf("counts = %v", counts)
	}
}

func TestTheRemoteListenerRefusesACrossSiteRequestToo(t *testing.T) {
	handler := testRemoteAccess().Handler(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	write := remoteRequest(http.MethodPost, "/api/remote/pair")
	write.Header.Set("Origin", "https://attacker.example")
	write.Header.Set("Sec-Fetch-Site", "cross-site")
	read := remoteRequest(http.MethodGet, "/api/health")
	read.Header.Set("Sec-Fetch-Site", "cross-site")
	plain := remoteRequest(http.MethodGet, "/api/health")
	plain.Header.Set("Origin", "http://"+remoteTestHost)
	for name, request := range map[string]*http.Request{"write": write, "read": read, "plain HTTP origin": plain} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if response.Code != http.StatusForbidden {
			t.Errorf("%s: status = %d", name, response.Code)
		}
	}
}

// The chat tools answer a turn's own process, and the bot routes answer whoever holds the bot's token.
func TestTheChatToolsAndTheBotRoutesAnswer403ToARemoteRequest(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	refusals := &remote.Refusals{}
	apiHandler.remoteRefusals, apiHandler.auth.remoteRefusals = refusals, refusals
	handler := withTestRuntime(apiHandler, system.RuntimeConfig{AuthMode: system.AuthModeNone}).Routes()
	checked := 0
	for _, route := range routeManifest(apiHandler) {
		if route.owner != "chat-tools" && route.owner != "harness-bot" {
			continue
		}
		checked++
		request := httptest.NewRequest(route.method, routePath(route), strings.NewReader(`{}`))
		request.RemoteAddr = "127.0.0.1:50000"
		request.Header.Set("Authorization", "Bearer token")
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request.WithContext(remote.WithMark(request.Context())))
		if response.Code != http.StatusForbidden {
			t.Errorf("remote %s %s: status = %d", route.method, route.path, response.Code)
		}
		local := httptest.NewRecorder()
		handler.ServeHTTP(local, request)
		if local.Code == http.StatusForbidden {
			t.Errorf("local %s %s: status = 403 body = %s", route.method, route.path, local.Body.String())
		}
	}
	if checked != 9 {
		t.Fatalf("checked %d routes, want the chat tools and the eight bot routes", checked)
	}
	if counts := refusals.Take(); counts[remote.GatePolicy] != checked {
		t.Fatalf("counts = %v", counts)
	}
}

func TestATerminalUpgradeOnTheRemoteListenerNeedsTheHTTPSOrigin(t *testing.T) {
	upgrade := remoteRequest(http.MethodGet, "/api/ai/sessions/s1/channel")
	upgrade = upgrade.WithContext(remote.WithMark(upgrade.Context()))
	upgrade.Header.Set("Origin", "http://"+remoteTestHost)
	if websocketOriginAllowed(upgrade, false) {
		t.Fatal("a plain HTTP origin passed")
	}
	upgrade.Header.Set("Origin", "https://"+remoteTestHost)
	if !websocketOriginAllowed(upgrade, false) {
		t.Fatal("the remote origin was refused")
	}
}

// Whoever sends a request chooses its path. A decoded line break must not start a line of its own in the server's
// output, where the owner reads who paired and who was refused.
func TestTheRequestLogWritesOneLineWhateverThePathHolds(t *testing.T) {
	plain := httptest.NewRequest(http.MethodGet, "/api/workspaces/w%201/files", nil)
	if line := logLine(plain); line != "GET /api/workspaces/w 1/files" {
		t.Fatalf("a plain path: %q", line)
	}
	for _, path := range []string{"/x%0ARemote%20access:%20a%20device%20paired", "/x%0D%0Anext", "/x%1B[2Jcleared", "/x%E2%80%A8next"} {
		line := logLine(httptest.NewRequest(http.MethodGet, path, nil))
		if strings.ContainsAny(line, "\n\r\x1b\u2028") || !strings.HasPrefix(line, `GET "/x\`) {
			t.Errorf("%s: line = %q", path, line)
		}
	}
}
