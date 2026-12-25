package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"kode-stream/internal/system"
)

func originTestHandler(config system.RuntimeConfig) (http.Handler, *int) {
	reached := 0
	return LocalOriginChecks(config, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		reached++
		w.WriteHeader(http.StatusNoContent)
	})), &reached
}

func originRequest(method, target, host string, headers map[string]string) *http.Request {
	request := httptest.NewRequest(method, target, strings.NewReader(`{}`))
	request.Host = host
	for name, value := range headers {
		request.Header.Set(name, value)
	}
	return request
}

func TestARebindingHostIsRefusedAndTheBodyNamesTheSetting(t *testing.T) {
	handler, reached := originTestHandler(system.RuntimeConfig{AuthMode: system.AuthModeNone})
	for _, host := range []string{"attacker.example:4317", "attacker.example", "127.0.0.1.attacker.example:4317", "localhost.attacker.example", "kode-stream.localhost.attacker.example:4317", ".localhost", "a..localhost", "notlocalhost", "", "localhost:4317/x", "user@localhost"} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, originRequest(http.MethodGet, "/api/state", host, nil))
		if response.Code != http.StatusForbidden || !strings.Contains(response.Body.String(), system.EnvAllowedHosts) {
			t.Errorf("Host %q: status = %d body = %s", host, response.Code, response.Body.String())
		}
	}
	if *reached != 0 {
		t.Fatalf("%d refused requests reached the server", *reached)
	}
}

func TestTheLocalListenerAnswersToTheLoopbackNamesAndTheAllowedHosts(t *testing.T) {
	config, err := system.ResolveRuntimeConfigFromEnv(func(key string) string {
		return map[string]string{system.EnvAllowedHosts: "Kode-Stream.test, 192.0.2.7"}[key]
	})
	if err != nil {
		t.Fatal(err)
	}
	handler, _ := originTestHandler(config)
	for _, host := range []string{"localhost:4317", "LOCALHOST", "127.0.0.1:4317", "[::1]:4317", "[::1]", "kode-stream.localhost:4317", "A.B.LOCALHOST", "kode-stream.test:8080", "192.0.2.7"} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, originRequest(http.MethodGet, "/api/state", host, nil))
		if response.Code != http.StatusNoContent {
			t.Errorf("Host %q: status = %d body = %s", host, response.Code, response.Body.String())
		}
	}
}

func TestAMalformedAllowedHostFailsStart(t *testing.T) {
	for _, value := range []string{"http://kode-stream.test", "kode-stream.test:4317", "*.test", "a..b", "-a.test", "a b"} {
		_, err := system.ResolveRuntimeConfigFromEnv(func(key string) string {
			return map[string]string{system.EnvAllowedHosts: value}[key]
		})
		if err == nil || !strings.Contains(err.Error(), system.EnvAllowedHosts) {
			t.Errorf("%q: err = %v", value, err)
		}
	}
}

func TestHealthAnswersUnderAnyHost(t *testing.T) {
	handler, _ := originTestHandler(system.RuntimeConfig{AuthMode: system.AuthModeNone})
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, originRequest(http.MethodGet, "/api/health", "kode-stream:4317", nil))
	if response.Code != http.StatusNoContent {
		t.Fatalf("status = %d", response.Code)
	}
}

func TestACrossSitePostIsRefused(t *testing.T) {
	handler, reached := originTestHandler(system.RuntimeConfig{AuthMode: system.AuthModeNone})
	for name, headers := range map[string]map[string]string{
		"fetch metadata":   {"Sec-Fetch-Site": "cross-site", "Origin": "https://attacker.example"},
		"same site":        {"Sec-Fetch-Site": "same-site", "Origin": "http://localhost:5173"},
		"origin only":      {"Origin": "https://attacker.example"},
		"other local port": {"Origin": "http://localhost:9999"},
	} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, originRequest(http.MethodPost, "/api/workspaces", "localhost:4317", headers))
		if response.Code != http.StatusForbidden {
			t.Errorf("%s: status = %d", name, response.Code)
		}
	}
	if *reached != 0 {
		t.Fatalf("%d cross-site writes reached the server", *reached)
	}
	same := httptest.NewRecorder()
	handler.ServeHTTP(same, originRequest(http.MethodPost, "/api/workspaces", "localhost:4317", map[string]string{"Sec-Fetch-Site": "same-origin", "Origin": "http://localhost:4317"}))
	if same.Code != http.StatusNoContent {
		t.Fatalf("a same-origin write: status = %d", same.Code)
	}
}

func TestACrossSiteGetIsRefused(t *testing.T) {
	handler, reached := originTestHandler(system.RuntimeConfig{AuthMode: system.AuthModeNone})
	for name, headers := range map[string]map[string]string{
		"fetch metadata": {"Sec-Fetch-Site": "cross-site"},
		"same site":      {"Sec-Fetch-Site": "same-site"},
		"origin":         {"Origin": "https://attacker.example"},
		"https origin":   {"Origin": "https://localhost:4317"},
		"null origin":    {"Origin": "null"},
	} {
		for _, path := range []string{"/api/state", "/api/harness/events", "/api/health"} {
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, originRequest(http.MethodGet, path, "localhost:4317", headers))
			if response.Code != http.StatusForbidden {
				t.Errorf("%s %s: status = %d", name, path, response.Code)
			}
		}
	}
	if *reached != 0 {
		t.Fatalf("%d cross-site reads reached the server", *reached)
	}
	for name, headers := range map[string]map[string]string{
		"same origin": {"Sec-Fetch-Site": "same-origin"},
		"typed":       {"Sec-Fetch-Site": "none"},
		"with origin": {"Sec-Fetch-Site": "same-origin", "Origin": "http://localhost:4317"},
	} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, originRequest(http.MethodGet, "/api/state", "localhost:4317", headers))
		if response.Code != http.StatusNoContent {
			t.Errorf("%s: status = %d", name, response.Code)
		}
	}
	// A link on another site may open the app. The app's pages hold nothing, and its own reads are same-origin.
	page := httptest.NewRecorder()
	handler.ServeHTTP(page, originRequest(http.MethodGet, "/chat", "localhost:4317", map[string]string{"Sec-Fetch-Site": "cross-site"}))
	if page.Code != http.StatusNoContent {
		t.Fatalf("the app's page from a link: status = %d", page.Code)
	}
}

func TestACrossSiteWebSocketIsRefusedAndOneWithoutOriginToo(t *testing.T) {
	handler, reached := originTestHandler(system.RuntimeConfig{AuthMode: system.AuthModeNone})
	socket := func(headers map[string]string) int {
		headers["Upgrade"] = "websocket"
		headers["Connection"] = "Upgrade"
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, originRequest(http.MethodGet, "/api/ai/sessions/s1/channel", "localhost:4317", headers))
		return response.Code
	}
	if code := socket(map[string]string{"Origin": "https://attacker.example"}); code != http.StatusForbidden {
		t.Errorf("another site: status = %d", code)
	}
	if code := socket(map[string]string{}); code != http.StatusForbidden {
		t.Errorf("no Origin: status = %d", code)
	}
	if *reached != 0 {
		t.Fatalf("%d refused upgrades reached the server", *reached)
	}
	if code := socket(map[string]string{"Origin": "http://localhost:4317"}); code != http.StatusNoContent {
		t.Errorf("own origin: status = %d", code)
	}

	// The terminal checks its own upgrade with the same function.
	upgrade := originRequest(http.MethodGet, "/api/ai/sessions/s1/channel", "localhost:4317", nil)
	if websocketOriginAllowed(upgrade, false) {
		t.Error("the terminal took an upgrade without Origin")
	}
	upgrade.Header.Set("Origin", "https://attacker.example")
	if websocketOriginAllowed(upgrade, false) {
		t.Error("the terminal took an upgrade from another site")
	}
	upgrade.Header.Set("Origin", "http://localhost:4317")
	if !websocketOriginAllowed(upgrade, false) {
		t.Error("the terminal refused its own origin")
	}
	upgrade.Header.Set("Origin", "https://localhost:4317")
	if websocketOriginAllowed(upgrade, false) || !websocketOriginAllowed(upgrade, true) {
		t.Error("only a server with sign-in stands behind a proxy that ends TLS")
	}
}

func TestTheLocalListenerRefusesEachProxyHeader(t *testing.T) {
	handler, reached := originTestHandler(system.RuntimeConfig{AuthMode: system.AuthModeNone})
	for _, name := range []string{"Forwarded", "X-Forwarded-For", "X-Forwarded-Proto", "X-Forwarded-Host", "X-Forwarded-User", "X-Real-IP", "Tailscale-User-Login", "Tailscale-User-Name", "Tailscale-Funnel-Request"} {
		for _, path := range []string{"/api/state", "/", "/api/health"} {
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, originRequest(http.MethodGet, path, "localhost:4317", map[string]string{name: "x"}))
			if response.Code != http.StatusForbidden {
				t.Errorf("%s on %s: status = %d", name, path, response.Code)
			}
		}
	}
	if *reached != 0 {
		t.Fatalf("%d forwarded requests reached the server", *reached)
	}
}

// The chat tools process and run.sh's health check are no browsers: they send no Origin and no fetch metadata.
func TestACallWithNoBrowserHeaderPasses(t *testing.T) {
	handler, _ := originTestHandler(system.RuntimeConfig{AuthMode: system.AuthModeNone})
	for _, request := range []*http.Request{
		originRequest(http.MethodPost, "/api/chat/tools/call", "127.0.0.1:4317", map[string]string{"Authorization": "Bearer t", "Content-Type": "application/json"}),
		originRequest(http.MethodGet, "/api/health", "127.0.0.1:4317", nil),
		originRequest(http.MethodGet, "/api/storage/status", "127.0.0.1:4317", nil),
	} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if response.Code != http.StatusNoContent {
			t.Errorf("%s %s: status = %d", request.Method, request.URL.Path, response.Code)
		}
	}
}

func TestEveryResponseCarriesTheSecurityHeadersAndNoCORS(t *testing.T) {
	handler, _ := originTestHandler(system.RuntimeConfig{AuthMode: system.AuthModeNone})
	want := map[string]string{
		"X-Content-Type-Options":     "nosniff",
		"Referrer-Policy":            "no-referrer",
		"X-Frame-Options":            "DENY",
		"Content-Security-Policy":    "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
		"Cross-Origin-Opener-Policy": "same-origin",
	}
	for _, request := range []*http.Request{
		originRequest(http.MethodGet, "/", "localhost:4317", nil),
		originRequest(http.MethodGet, "/api/state", "localhost:4317", nil),
		originRequest(http.MethodGet, "/api/state", "attacker.example", nil),
		originRequest(http.MethodOptions, "/api/state", "localhost:4317", map[string]string{"Origin": "https://attacker.example", "Access-Control-Request-Method": "POST"}),
	} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		for name, value := range want {
			if got := response.Header().Get(name); got != value {
				t.Errorf("%s %s (%s): %s = %q", request.Method, request.URL.Path, request.Host, name, got)
			}
		}
		api := strings.HasPrefix(request.URL.Path, "/api/")
		if got := response.Header().Get("Cache-Control"); (got == "no-store") != api {
			t.Errorf("%s: Cache-Control = %q", request.URL.Path, got)
		}
		if response.Header().Get("Strict-Transport-Security") != "" {
			t.Errorf("%s: the local listener speaks plain HTTP and promises no TLS", request.URL.Path)
		}
		for name := range response.Header() {
			if strings.HasPrefix(name, "Access-Control-") {
				t.Errorf("%s: response carries %s", request.URL.Path, name)
			}
		}
	}
}

// A server with sign-in stands behind OAuth2 Proxy, which forwards under the public name and sets the headers itself.
func TestAServerWithSignInIsServedAsBefore(t *testing.T) {
	handler, reached := originTestHandler(testSignInRuntimeConfig())
	requests := []*http.Request{
		originRequest(http.MethodGet, "/api/state", "kode-stream.example", map[string]string{"X-Forwarded-For": "192.0.2.1", "X-Forwarded-User": "admin"}),
		originRequest(http.MethodPost, "/api/harness/tasks", "kode-stream.example", map[string]string{"Origin": "https://other.example", "Sec-Fetch-Site": "cross-site"}),
		originRequest(http.MethodGet, "/api/harness/events", "kode-stream.example", map[string]string{"Sec-Fetch-Site": "cross-site"}),
	}
	for _, request := range requests {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if response.Code != http.StatusNoContent {
			t.Errorf("%s %s: status = %d", request.Method, request.URL.Path, response.Code)
		}
		if len(response.Header()) != 0 {
			t.Errorf("%s %s: headers added: %v", request.Method, request.URL.Path, response.Header())
		}
	}
	if *reached != len(requests) {
		t.Fatalf("reached = %d, want %d", *reached, len(requests))
	}
}
