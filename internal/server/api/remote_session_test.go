package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"kode-stream/internal/remote"
	"kode-stream/internal/system"
)

// remoteChain is a server with remote access as its two listeners see it: local is the local listener's handler,
// and remote is the remote listener's, gates first.
type remoteChain struct {
	local, remote http.Handler
	store         *remote.MemoryStore
	services      *RemoteServices
	refusals      *remote.Refusals
	devices       map[netip.Addr]remote.Device
	mu            sync.Mutex
	audit         []string
	now           time.Time
}

func (c *remoteChain) record(operation, message string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.audit = append(c.audit, operation+": "+message)
}

func (c *remoteChain) clock() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *remoteChain) advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

var (
	remotePhone  = netip.MustParseAddr("100.101.102.103")
	remoteLaptop = netip.MustParseAddr("100.101.102.104")
)

// newRemoteChain builds both listeners. With stub set, every route answers 204 behind its real gate.
func newRemoteChain(t *testing.T, config system.RuntimeConfig, stub bool) *remoteChain {
	t.Helper()
	config.AuthMode, config.TailscaleUsers = system.AuthModeNone, []string{remoteTestLogin, "second@example.com"}
	chain := &remoteChain{store: remote.NewMemoryStore(), refusals: &remote.Refusals{}, now: time.Date(2026, 12, 24, 9, 0, 0, 0, time.UTC)}
	chain.devices = map[netip.Addr]remote.Device{
		remotePhone:  {ID: "n-phone", Name: "phone", Login: remoteTestLogin},
		remoteLaptop: {ID: "n-laptop", Name: "laptop-2", Login: remoteTestLogin},
	}
	pairings := remote.NewPairings(chain.clock, chain.record)
	sessions := remote.NewSessions(chain.store, pairings, func(_ context.Context, source netip.Addr) (remote.Device, error) {
		device, ok := chain.devices[source]
		if !ok {
			return remote.Device{}, errors.New("no such device")
		}
		return device, nil
	}, chain.clock, chain.record)
	state := &remote.State{}
	state.Open("https://" + remoteTestHost)
	activity := &remote.Activity{}
	attempts := remote.NewAttempts(chain.clock, sessions.Device, chain.record, activity)
	attempts.Paired = sessions.Paired
	chain.services = &RemoteServices{State: state, Pairings: pairings, Sessions: sessions, Attempts: attempts, Activity: activity}

	apiHandler, _, _, _ := reliabilityTestAPI(t)
	withTestRuntime(apiHandler, config)
	apiHandler.remoteRefusals, apiHandler.auth.remoteRefusals = chain.refusals, chain.refusals
	apiHandler.remote = &remoteController{runtimeConfig: config, services: chain.services}
	apiHandler.state.remote = chain.services
	routes := apiHandler.Routes()
	if stub {
		apiHandler.initializeControllers()
		manifest := routeManifest(apiHandler)
		for index := range manifest {
			manifest[index].handler = func(c *gin.Context) { c.Status(http.StatusNoContent) }
		}
		routes = newTransport(func(group *gin.RouterGroup) { registerRoutes(group, manifest, apiHandler.auth, chain.refusals) })
	}
	content := http.NewServeMux()
	content.Handle("/api/", routes)
	content.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "app") })
	access := &RemoteAccess{Gates: remote.Gates{Host: remoteTestHost, Logins: config.TailscaleUsers}, Refusals: chain.refusals, Sessions: sessions, Attempts: attempts}
	chain.local = Log(LocalOriginChecks(config, content))
	chain.remote = Log(access.Handler(content))
	return chain
}

func (c *remoteChain) serveLocal(method, target string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, target, strings.NewReader(`{}`))
	request.Host = "localhost:4317"
	response := httptest.NewRecorder()
	c.local.ServeHTTP(response, request)
	return response
}

func (c *remoteChain) serveRemote(method, target, body string, cookie *http.Cookie, change func(*http.Request)) *httptest.ResponseRecorder {
	request := remoteRequest(method, target)
	request.Body = io.NopCloser(strings.NewReader(body))
	request.ContentLength = int64(len(body))
	if cookie != nil {
		request.AddCookie(cookie)
	}
	if change != nil {
		change(request)
	}
	response := httptest.NewRecorder()
	c.remote.ServeHTTP(response, request)
	return response
}

// pairingCode starts a pairing at the machine and reads the code out of the link's fragment.
func (c *remoteChain) pairingCode(t *testing.T) string {
	t.Helper()
	response := c.serveLocal(http.MethodPost, "/api/remote/pairings")
	if response.Code != http.StatusCreated {
		t.Fatalf("create pairing = %d %s", response.Code, response.Body.String())
	}
	var created struct {
		URL       string    `json:"url"`
		ExpiresAt time.Time `json:"expiresAt"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}
	link, err := url.Parse(created.URL)
	if err != nil || link.Scheme != "https" || link.Host != remoteTestHost || link.Path != "/" || link.RawQuery != "" || !strings.HasPrefix(link.Fragment, "pair=") {
		t.Fatalf("pairing link = %q", created.URL)
	}
	if !created.ExpiresAt.Equal(c.clock().Add(remote.PairingLifetime)) {
		t.Fatalf("expires at %s", created.ExpiresAt)
	}
	return strings.TrimPrefix(link.Fragment, "pair=")
}

func remoteCookie(t *testing.T, response *httptest.ResponseRecorder) *http.Cookie {
	t.Helper()
	for _, cookie := range response.Result().Cookies() {
		if cookie.Name == remote.SessionCookie {
			return cookie
		}
	}
	t.Fatalf("no %s cookie: %v", remote.SessionCookie, response.Header())
	return nil
}

func (c *remoteChain) pair(t *testing.T, change func(*http.Request)) *http.Cookie {
	t.Helper()
	response := c.serveRemote(http.MethodPost, "/api/remote/pair", `{"code":"`+c.pairingCode(t)+`"}`, nil, change)
	if response.Code != http.StatusOK {
		t.Fatalf("pair = %d %s", response.Code, response.Body.String())
	}
	cookie := remoteCookie(t, response)
	return &http.Cookie{Name: cookie.Name, Value: cookie.Value}
}

func TestAPairedBrowserGetsTheCookieOfTheREADMEAndThenTheAPI(t *testing.T) {
	chain := newRemoteChain(t, system.RuntimeConfig{}, false)
	before := chain.serveRemote(http.MethodGet, "/api/state", "", nil, nil)
	if before.Code != http.StatusUnauthorized || !strings.Contains(before.Body.String(), remotePairingRequired) {
		t.Fatalf("before pairing: %d %s", before.Code, before.Body.String())
	}
	response := chain.serveRemote(http.MethodPost, "/api/remote/pair", `{"code":"`+chain.pairingCode(t)+`"}`, nil, nil)
	if response.Code != http.StatusOK {
		t.Fatalf("pair = %d %s", response.Code, response.Body.String())
	}
	cookie := remoteCookie(t, response)
	if !cookie.Secure || !cookie.HttpOnly || cookie.SameSite != http.SameSiteStrictMode || cookie.Path != "/" || cookie.Domain != "" || !strings.HasPrefix(cookie.Name, "__Host-") || len(cookie.Value) != 43 {
		t.Fatalf("cookie = %+v", cookie)
	}
	if cookie.MaxAge != int(remote.SessionTotalLimit/time.Second) {
		t.Fatalf("the browser keeps the cookie for %d s", cookie.MaxAge)
	}
	if strings.Contains(response.Body.String(), cookie.Value) {
		t.Fatal("the answer's body holds the cookie value")
	}
	state := chain.serveRemote(http.MethodGet, "/api/state", "", &http.Cookie{Name: cookie.Name, Value: cookie.Value}, nil)
	var payload struct {
		Remote       bool `json:"remote"`
		RemoteAccess struct {
			On  bool   `json:"on"`
			URL string `json:"url"`
		} `json:"remoteAccess"`
		Capabilities map[string]bool `json:"capabilities"`
	}
	if err := json.Unmarshal(state.Body.Bytes(), &payload); err != nil || state.Code != http.StatusOK {
		t.Fatalf("state = %d %s", state.Code, state.Body.String())
	}
	if !payload.Remote || !payload.RemoteAccess.On || !payload.Capabilities["host"] || !payload.Capabilities["terminal"] || !payload.Capabilities["chat"] {
		t.Fatalf("state = %s", state.Body.String())
	}
	// The local listener shows that remote access is on too.
	local := chain.serveLocal(http.MethodGet, "/api/state")
	if !strings.Contains(local.Body.String(), `"remoteAccess":{"on":true,"url":"https://`+remoteTestHost+`"`) || strings.Contains(local.Body.String(), `"remote":true`) {
		t.Fatalf("local state = %s", local.Body.String())
	}
}

func TestGate4RefusesWith401AndClearsTheCookie(t *testing.T) {
	chain := newRemoteChain(t, system.RuntimeConfig{}, false)
	cookie := chain.pair(t, nil)
	if ok := chain.serveRemote(http.MethodGet, "/api/workspaces", "", cookie, nil); ok.Code != http.StatusOK {
		t.Fatalf("the paired browser: %d %s", ok.Code, ok.Body.String())
	}
	cases := map[string]struct {
		cookie *http.Cookie
		change func(*http.Request)
	}{
		"no cookie":                     {nil, nil},
		"an invented cookie":            {&http.Cookie{Name: remote.SessionCookie, Value: strings.Repeat("A", 43)}, nil},
		"a cookie from another login":   {cookie, func(r *http.Request) { r.Header.Set("Tailscale-User-Login", "second@example.com") }},
		"a cookie from another device":  {cookie, func(r *http.Request) { r.Header.Set("X-Forwarded-For", remoteLaptop.String()) }},
		"the cookie sent twice":         {cookie, func(r *http.Request) { r.AddCookie(&http.Cookie{Name: remote.SessionCookie, Value: "other"}) }},
		"the cookie under a plain name": {&http.Cookie{Name: "ks_remote", Value: cookie.Value}, nil},
	}
	for name, test := range cases {
		for _, path := range []string{"/api/state", "/api/chat/sessions", "/api/remote/sessions"} {
			response := chain.serveRemote(http.MethodGet, path, "", test.cookie, test.change)
			if response.Code != http.StatusUnauthorized {
				t.Errorf("%s %s: status = %d", name, path, response.Code)
				continue
			}
			cleared := remoteCookie(t, response)
			if cleared.Value != "" || cleared.MaxAge >= 0 || !cleared.Secure || !cleared.HttpOnly {
				t.Errorf("%s: the failed gate did not clear the cookie: %+v", name, cleared)
			}
		}
	}
	if counts := chain.refusals.Take(); counts[remote.GateSession] != len(cases)*3 {
		t.Fatalf("counts = %v", counts)
	}
	// The app's own pages are served, so the browser can show how to pair.
	if page := chain.serveRemote(http.MethodGet, "/", "", nil, nil); page.Code != http.StatusOK || page.Body.String() != "app" {
		t.Fatalf("page = %d", page.Code)
	}
}

// A lookup that gave no answer refuses the request, but it is no proof that the session is over: the browser keeps its
// cookie, and the owner's device is not listed as unknown.
func TestGate4Answers503AndKeepsTheCookieWhenTheSessionCannotBeChecked(t *testing.T) {
	chain := newRemoteChain(t, system.RuntimeConfig{}, false)
	cookie := chain.pair(t, nil)
	chain.refusals.Take()
	device := chain.devices[remotePhone]
	delete(chain.devices, remotePhone)
	chain.advance(6 * time.Minute)

	response := chain.serveRemote(http.MethodGet, "/api/state", "", cookie, nil)
	if response.Code != http.StatusServiceUnavailable || !strings.Contains(response.Body.String(), `"code":"unavailable"`) || strings.Contains(response.Body.String(), remotePairingRequired) {
		t.Fatalf("a session that could not be checked: %d %s", response.Code, response.Body.String())
	}
	if cookies := response.Result().Cookies(); len(cookies) != 0 {
		t.Fatalf("the refusal changed the cookie: %v", response.Header())
	}
	if counts := chain.refusals.Take(); counts[remote.GateSession] != 1 {
		t.Fatalf("counts = %v", counts)
	}
	if access := chain.serveLocal(http.MethodGet, "/api/remote/access").Body.String(); !strings.Contains(access, `"attempts":[]`) {
		t.Fatalf("the owner's device is listed as unknown: %s", access)
	}
	for _, event := range chain.audit {
		if strings.HasPrefix(event, remote.AuditDeviceUnknown+": ") {
			t.Fatalf("the audit calls the owner's device unknown: %s", event)
		}
	}
	chain.devices[remotePhone] = device
	if again := chain.serveRemote(http.MethodGet, "/api/state", "", cookie, nil); again.Code != http.StatusOK {
		t.Fatalf("after Tailscale answered again: %d %s", again.Code, again.Body.String())
	}
}

func TestARefusedPairingAnswers403AndTheLimitAnswers429(t *testing.T) {
	chain := newRemoteChain(t, system.RuntimeConfig{}, false)
	code := chain.pairingCode(t)
	wrong := chain.serveRemote(http.MethodPost, "/api/remote/pair", `{"code":"wrong"}`, nil, nil)
	if wrong.Code != http.StatusForbidden || len(wrong.Result().Cookies()) != 0 {
		t.Fatalf("a wrong code: %d %v", wrong.Code, wrong.Header())
	}
	// Gates 1 to 3 stand in front of the pairing route.
	stranger := chain.serveRemote(http.MethodPost, "/api/remote/pair", `{"code":"`+code+`"}`, nil, func(r *http.Request) { r.Header.Set("Tailscale-User-Login", "guest@other.example") })
	if stranger.Code != http.StatusForbidden || len(stranger.Result().Cookies()) != 0 {
		t.Fatalf("a login that is not listed: %d", stranger.Code)
	}
	crossSite := chain.serveRemote(http.MethodPost, "/api/remote/pair", `{"code":"`+code+`"}`, nil, func(r *http.Request) {
		r.Header.Set("Origin", "https://attacker.example")
		r.Header.Set("Sec-Fetch-Site", "cross-site")
	})
	if crossSite.Code != http.StatusForbidden {
		t.Fatalf("a cross-site pairing: %d", crossSite.Code)
	}
	// A tagged device pairs nothing, even with the right code and an allowed login in the header.
	chain.devices[remotePhone] = remote.Device{ID: "n-phone", Name: "phone", Login: remoteTestLogin, Tagged: true}
	if tagged := chain.serveRemote(http.MethodPost, "/api/remote/pair", `{"code":"`+code+`"}`, nil, nil); tagged.Code != http.StatusForbidden {
		t.Fatalf("a tagged device: %d", tagged.Code)
	}
	chain.devices[remotePhone] = remote.Device{ID: "n-phone", Name: "phone", Login: remoteTestLogin}
	if used := chain.serveRemote(http.MethodPost, "/api/remote/pair", `{"code":"`+code+`"}`, nil, nil); used.Code != http.StatusForbidden {
		t.Fatalf("the code after a refused use: %d", used.Code)
	}
	for range 2 {
		chain.serveRemote(http.MethodPost, "/api/remote/pair", `{"code":"wrong"}`, nil, nil)
	}
	limited := chain.serveRemote(http.MethodPost, "/api/remote/pair", `{"code":"`+chain.pairingCode(t)+`"}`, nil, nil)
	if limited.Code != http.StatusTooManyRequests {
		t.Fatalf("the sixth try in a minute: %d %s", limited.Code, limited.Body.String())
	}
	// The local listener redeems no code: a request there carries no Tailscale identity.
	if local := chain.serveLocal(http.MethodPost, "/api/remote/pair"); local.Code != http.StatusForbidden {
		t.Fatalf("pairing on the local listener: %d", local.Code)
	}
}

func TestPairingStartsOnlyAtTheMachineAndARemoteBrowserEndsOnlyItsOwnSession(t *testing.T) {
	chain := newRemoteChain(t, system.RuntimeConfig{}, false)
	phone := chain.pair(t, nil)
	laptop := chain.pair(t, func(r *http.Request) { r.Header.Set("X-Forwarded-For", remoteLaptop.String()) })
	sessions, _ := chain.store.RemoteSessions(context.Background())
	if len(sessions) != 2 {
		t.Fatalf("sessions = %d", len(sessions))
	}
	for _, route := range []struct{ method, path string }{
		{http.MethodPost, "/api/remote/pairings"},
		{http.MethodGet, "/api/remote/access"},
		{http.MethodGet, "/api/remote/sessions"},
		{http.MethodDelete, "/api/remote/sessions/" + sessions[0].ID},
		{http.MethodDelete, "/api/remote/sessions"},
	} {
		if response := chain.serveRemote(route.method, route.path, `{}`, phone, nil); response.Code != http.StatusForbidden {
			t.Errorf("remote %s %s: status = %d", route.method, route.path, response.Code)
		}
	}
	if left, _ := chain.store.RemoteSessions(context.Background()); len(left) != 2 {
		t.Fatalf("a remote browser ended another session: %d left", len(left))
	}

	ended := chain.serveRemote(http.MethodPost, "/api/remote/session/end", `{}`, phone, nil)
	if ended.Code != http.StatusNoContent || ended.Header().Get("Clear-Site-Data") != `"cookies", "storage"` {
		t.Fatalf("end my session: %d %v", ended.Code, ended.Header())
	}
	if cleared := remoteCookie(t, ended); cleared.MaxAge >= 0 {
		t.Fatalf("the cookie stays: %+v", cleared)
	}
	if after := chain.serveRemote(http.MethodGet, "/api/state", "", phone, nil); after.Code != http.StatusUnauthorized {
		t.Fatalf("the ended session: %d", after.Code)
	}
	laptopHeader := func(r *http.Request) { r.Header.Set("X-Forwarded-For", remoteLaptop.String()) }
	if other := chain.serveRemote(http.MethodGet, "/api/state", "", laptop, laptopHeader); other.Code != http.StatusOK {
		t.Fatalf("the other session: %d", other.Code)
	}

	// At the machine: the list, end one, end all.
	listed := chain.serveLocal(http.MethodGet, "/api/remote/sessions")
	var views []map[string]any
	if err := json.Unmarshal(listed.Body.Bytes(), &views); err != nil || len(views) != 1 || views[0]["deviceName"] != "laptop-2" || views[0]["login"] != remoteTestLogin {
		t.Fatalf("listed = %s", listed.Body.String())
	}
	if _, has := views[0]["digest"]; has || strings.Contains(listed.Body.String(), laptop.Value) {
		t.Fatalf("the list holds a digest or a cookie value: %s", listed.Body.String())
	}
	third := chain.pair(t, nil)
	if response := chain.serveLocal(http.MethodDelete, "/api/remote/sessions/"+views[0]["id"].(string)); response.Code != http.StatusNoContent {
		t.Fatalf("end one = %d", response.Code)
	}
	if gone := chain.serveRemote(http.MethodGet, "/api/state", "", laptop, laptopHeader); gone.Code != http.StatusUnauthorized {
		t.Fatalf("ended at the machine: %d", gone.Code)
	}
	if kept := chain.serveRemote(http.MethodGet, "/api/state", "", third, nil); kept.Code != http.StatusOK {
		t.Fatalf("the session that was not ended: %d", kept.Code)
	}
	if response := chain.serveLocal(http.MethodDelete, "/api/remote/sessions"); response.Code != http.StatusNoContent {
		t.Fatalf("end all = %d", response.Code)
	}
	if gone := chain.serveRemote(http.MethodGet, "/api/state", "", third, nil); gone.Code != http.StatusUnauthorized {
		t.Fatalf("after end all: %d", gone.Code)
	}
}

func TestARemoteSessionEndsAtItsTimeLimits(t *testing.T) {
	chain := newRemoteChain(t, system.RuntimeConfig{}, false)
	cookie := chain.pair(t, nil)
	chain.advance(remote.SessionIdleLimit - time.Hour)
	if response := chain.serveRemote(http.MethodGet, "/api/state", "", cookie, nil); response.Code != http.StatusOK {
		t.Fatalf("inside the idle limit: %d", response.Code)
	}
	chain.advance(remote.SessionIdleLimit)
	if response := chain.serveRemote(http.MethodGet, "/api/state", "", cookie, nil); response.Code != http.StatusUnauthorized {
		t.Fatalf("after seven idle days: %d", response.Code)
	}
	daily := chain.pair(t, nil)
	for range 29 {
		chain.advance(24 * time.Hour)
		if response := chain.serveRemote(http.MethodGet, "/api/state", "", daily, nil); response.Code != http.StatusOK {
			t.Fatalf("a session used every day: %d", response.Code)
		}
	}
	chain.advance(24 * time.Hour)
	if response := chain.serveRemote(http.MethodGet, "/api/state", "", daily, nil); response.Code != http.StatusUnauthorized {
		t.Fatalf("after thirty days: %d", response.Code)
	}
}

func TestNoPairingStartsWhileTheRemoteListenerIsClosedOrOff(t *testing.T) {
	chain := newRemoteChain(t, system.RuntimeConfig{}, false)
	chain.services.State.Close("Funnel is on")
	closed := chain.serveLocal(http.MethodPost, "/api/remote/pairings")
	if closed.Code != http.StatusConflict {
		t.Fatalf("closed: %d", closed.Code)
	}
	access := chain.serveLocal(http.MethodGet, "/api/remote/access")
	if !strings.Contains(access.Body.String(), `"closed":"Funnel is on"`) || !strings.Contains(access.Body.String(), `"on":false`) || !strings.Contains(access.Body.String(), remoteTestLogin) {
		t.Fatalf("access = %s", access.Body.String())
	}

	apiHandler, _, _, _ := reliabilityTestAPI(t)
	off := withTestRuntime(apiHandler, system.RuntimeConfig{AuthMode: system.AuthModeNone}).Routes()
	for path, want := range map[string]int{"/api/remote/pairings": http.StatusConflict} {
		response := httptest.NewRecorder()
		off.ServeHTTP(response, httptest.NewRequest(http.MethodPost, path, strings.NewReader(`{}`)))
		if response.Code != want {
			t.Errorf("without remote access, %s: %d", path, response.Code)
		}
	}
	state := httptest.NewRecorder()
	off.ServeHTTP(state, httptest.NewRequest(http.MethodGet, "/api/state", nil))
	if strings.Contains(state.Body.String(), "remoteAccess") {
		t.Fatalf("a server without remote access reports it: %s", state.Body.String())
	}
}

// Gate 5 with a valid session, through both gates of the remote listener: the walk of P3 again.
func TestTheManifestWalkWithAValidSession(t *testing.T) {
	config := system.RuntimeConfig{AuthMode: system.AuthModeNone}
	chain := newRemoteChain(t, config, true)
	// Every route is a stub here, the pairing routes too, so the session comes from the service.
	code, _, err := chain.services.Pairings.Create()
	if err != nil {
		t.Fatal(err)
	}
	value, _, err := chain.services.Sessions.Pair(context.Background(), code, remote.Identity{Login: remoteTestLogin, Source: remotePhone})
	if err != nil {
		t.Fatal(err)
	}
	cookie := &http.Cookie{Name: remote.SessionCookie, Value: value}
	bare := &API{}
	bare.initializeControllers()
	walked, closed := 0, 0
	for _, route := range routeManifest(bare) {
		key := route.method + " " + route.path
		if _, decided := remoteDecision(route); !decided {
			t.Fatalf("%s has no remote decision", key)
		}
		// Exactly the machine-only routes answer 403 to a paired browser. Every other route passes gate 5.
		want := http.StatusNoContent
		if closedToRemote(route) {
			want = http.StatusForbidden
			closed++
		}
		if got := chain.serveRemote(route.method, routePath(route), `{}`, cookie, nil).Code; got != want {
			t.Errorf("paired %s: status = %d, want %d", key, got, want)
		}
		// The same route with no session never reaches gate 5.
		wantUnpaired := http.StatusUnauthorized
		if route.path == "/health" || route.path == "/remote/pair" {
			wantUnpaired = http.StatusNoContent
		}
		if got := chain.serveRemote(route.method, routePath(route), `{}`, nil, nil).Code; got != wantUnpaired {
			t.Errorf("unpaired %s: status = %d, want %d", key, got, wantUnpaired)
		}
		if got := chain.serveLocal(route.method, routePath(route)).Code; got != http.StatusNoContent {
			t.Errorf("local %s: status = %d, want it unchanged", key, got)
		}
		walked++
	}
	if walked != 190 {
		t.Fatalf("walked %d routes", walked)
	}
	if closed != closedRouteCount {
		t.Fatalf("%d routes are closed to a paired browser, want %d", closed, closedRouteCount)
	}
}

// Every log line and audit row of a pairing, from the link to the end of the session: none holds the code, the cookie
// value or a whole digest.
func TestNoLogLineOrAuditRowOfAPairingHoldsASecret(t *testing.T) {
	var logged bytes.Buffer
	previous := log.Writer()
	log.SetOutput(&logged)
	stdout := os.Stdout
	reader, writer, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	os.Stdout = writer
	printed := make(chan string)
	go func() {
		data, _ := io.ReadAll(reader)
		printed <- string(data)
	}()

	chain := newRemoteChain(t, system.RuntimeConfig{}, false)
	code := chain.pairingCode(t)
	chain.serveRemote(http.MethodPost, "/api/remote/pair", `{"code":"not-the-code-0123456789"}`, nil, nil)
	response := chain.serveRemote(http.MethodPost, "/api/remote/pair", `{"code":"`+code+`"}`, nil, nil)
	cookie := remoteCookie(t, response)
	sent := &http.Cookie{Name: cookie.Name, Value: cookie.Value}
	chain.serveRemote(http.MethodGet, "/api/state", "", sent, nil)
	chain.serveRemote(http.MethodGet, "/api/state", "", &http.Cookie{Name: cookie.Name, Value: "a-stolen-cookie-0123456789"}, nil)
	chain.serveLocal(http.MethodGet, "/api/remote/sessions")
	chain.serveLocal(http.MethodGet, "/api/remote/access")
	chain.serveRemote(http.MethodPost, "/api/remote/session/end", `{}`, sent, nil)
	chain.pairingCode(t)
	chain.advance(remote.PairingLifetime)
	chain.services.Pairings.Sweep()

	os.Stdout = stdout
	_ = writer.Close()
	lines := <-printed
	log.SetOutput(previous)

	stored, _ := chain.store.RemoteSessions(context.Background())
	if len(stored) != 0 {
		t.Fatalf("the session was not ended: %v", stored)
	}
	if !strings.Contains(lines, "POST /api/remote/pair") {
		t.Fatalf("the request log is empty, so the test reads nothing: %q", lines)
	}
	operations := map[string]bool{}
	for _, event := range chain.audit {
		operation, _, _ := strings.Cut(event, ": ")
		operations[operation] = true
	}
	for _, operation := range []string{remote.AuditPairingCreated, remote.AuditPairingRedeemed, remote.AuditPairingFailed, remote.AuditPairingExpired, remote.AuditSessionEnded} {
		if !operations[operation] {
			t.Errorf("the audit has no %s: %v", operation, chain.audit)
		}
	}
	everything := lines + "\n" + logged.String() + "\n" + strings.Join(chain.audit, "\n")
	secrets := map[string]string{"the pairing code": code, "the cookie value": cookie.Value, "a wrong code": "not-the-code-0123456789", "a refused cookie": "a-stolen-cookie-0123456789"}
	for name, secret := range secrets {
		if strings.Contains(everything, secret) {
			t.Errorf("a log line or an audit row holds %s", name)
		}
	}
	// A whole SHA-256 digest is 64 hex characters in a row.
	run := 0
	for _, char := range everything {
		if strings.ContainsRune("0123456789abcdef", char) {
			run++
			if run >= 64 {
				t.Fatal("a log line or an audit row holds a whole digest")
			}
			continue
		}
		run = 0
	}
}

// The machine lists who was refused at gate 3 and at gate 4, and a remote browser never sees the list.
func TestTheMachineListsUnknownDevicesAndARemoteBrowserNeverSeesThem(t *testing.T) {
	chain := newRemoteChain(t, system.RuntimeConfig{}, false)
	stranger := netip.MustParseAddr("100.101.102.110")
	localState := func() string { return chain.serveLocal(http.MethodGet, "/api/state").Body.String() }
	if strings.Contains(localState(), "activityAt") {
		t.Fatalf("state before any attempt = %s", localState())
	}

	// Gate 3: serve forwarded a login the owner did not allow. Gate 4: an allowed login on a browser that never paired.
	for i := 0; i < 3; i++ {
		refused := chain.serveRemote(http.MethodGet, "/api/state", "", nil, func(r *http.Request) {
			r.Header.Set("X-Forwarded-For", stranger.String())
			r.Header.Set("Tailscale-User-Login", "stranger@example.com")
		})
		if refused.Code != http.StatusForbidden {
			t.Fatalf("a login that is not allowed = %d", refused.Code)
		}
	}
	if unpaired := chain.serveRemote(http.MethodGet, "/api/state", "", nil, nil); unpaired.Code != http.StatusUnauthorized {
		t.Fatalf("an unpaired browser = %d", unpaired.Code)
	}
	// A request that fails gate 1 or gate 2 is not an attempt: serve did not forward it.
	chain.serveRemote(http.MethodGet, "/api/state", "", nil, func(r *http.Request) { r.Host = "localhost" })
	chain.serveRemote(http.MethodGet, "/api/state", "", nil, func(r *http.Request) { r.Header.Del("X-Forwarded-Proto") })
	// The app's own page and the health check need no session, so they are no attempt either.
	chain.serveRemote(http.MethodGet, "/", "", nil, nil)

	var view struct {
		Attempts []remote.Attempt `json:"attempts"`
	}
	read := func() {
		t.Helper()
		response := chain.serveLocal(http.MethodGet, "/api/remote/access")
		view.Attempts = nil
		if err := json.Unmarshal(response.Body.Bytes(), &view); err != nil || response.Code != http.StatusOK {
			t.Fatalf("remote access = %d %s", response.Code, response.Body.String())
		}
	}
	read()
	if len(view.Attempts) != 2 {
		t.Fatalf("attempts = %+v", view.Attempts)
	}
	byAddress := map[string]remote.Attempt{}
	for _, attempt := range view.Attempts {
		byAddress[attempt.Address] = attempt
	}
	if got := byAddress[stranger.String()]; got.Reason != remote.ReasonLogin || got.Count != 3 || got.Login != "stranger@example.com" || got.DeviceName != "" {
		t.Errorf("the stranger = %+v", got)
	}
	if got := byAddress[remotePhone.String()]; got.Reason != remote.ReasonSession || got.Count != 1 || got.Login != remoteTestLogin || got.DeviceName != "phone" || got.DeviceID != "n-phone" {
		t.Errorf("the unpaired phone = %+v", got)
	}
	rows := 0
	for _, event := range chain.audit {
		if strings.HasPrefix(event, remote.AuditDeviceUnknown+": ") {
			rows++
		}
	}
	if rows != 2 {
		t.Errorf("audit rows = %d, want one for each source address: %v", rows, chain.audit)
	}
	if !strings.Contains(localState(), `"activityAt":"`) {
		t.Fatalf("the machine's state names no activity: %s", localState())
	}

	// A paired browser gets 403 from the attempts routes, and its state names no activity.
	cookie := chain.pair(t, func(r *http.Request) { r.Header.Set("X-Forwarded-For", remoteLaptop.String()) })
	asLaptop := func(r *http.Request) { r.Header.Set("X-Forwarded-For", remoteLaptop.String()) }
	for _, route := range []struct{ method, path string }{{http.MethodGet, "/api/remote/access"}, {http.MethodDelete, "/api/remote/attempts"}} {
		if response := chain.serveRemote(route.method, route.path, "", cookie, asLaptop); response.Code != http.StatusForbidden || strings.Contains(response.Body.String(), stranger.String()) {
			t.Errorf("remote %s %s = %d %s", route.method, route.path, response.Code, response.Body.String())
		}
	}
	remoteState := chain.serveRemote(http.MethodGet, "/api/state", "", cookie, asLaptop)
	if remoteState.Code != http.StatusOK || strings.Contains(remoteState.Body.String(), "activityAt") || strings.Contains(remoteState.Body.String(), "attempts") {
		t.Fatalf("remote state = %d %s", remoteState.Code, remoteState.Body.String())
	}
	read()
	if len(view.Attempts) != 2 {
		t.Fatalf("a remote browser cleared the attempts: %+v", view.Attempts)
	}

	// The machine clears the list.
	if cleared := chain.serveLocal(http.MethodDelete, "/api/remote/attempts"); cleared.Code != http.StatusNoContent {
		t.Fatalf("clear = %d %s", cleared.Code, cleared.Body.String())
	}
	read()
	if view.Attempts == nil || len(view.Attempts) != 0 {
		t.Fatalf("attempts after clear = %+v", view.Attempts)
	}
}

// A new paired browser is activity the machine shows, with the device and the login in the audit.
func TestANewPairingIsActivityAtTheMachine(t *testing.T) {
	chain := newRemoteChain(t, system.RuntimeConfig{}, false)
	chain.pair(t, nil)
	if state := chain.serveLocal(http.MethodGet, "/api/state").Body.String(); !strings.Contains(state, `"activityAt":"`) {
		t.Fatalf("state after a pairing = %s", state)
	}
	found := false
	for _, event := range chain.audit {
		if strings.HasPrefix(event, remote.AuditPairingRedeemed+": ") && strings.Contains(event, "phone") && strings.Contains(event, remoteTestLogin) {
			found = true
		}
	}
	if !found {
		t.Fatalf("no audit row names the paired device and its login: %v", chain.audit)
	}
}

// The server builds its API with New. The remote routes must read the remote access the server started, or a pairing
// can never be created at the machine.
func TestNewGivesTheRemoteRoutesTheServersRemoteAccess(t *testing.T) {
	state := &remote.State{}
	state.Open("https://" + remoteTestHost)
	pairings := remote.NewPairings(time.Now, nil)
	sessions := remote.NewSessions(remote.NewMemoryStore(), pairings, nil, time.Now, nil)
	activity := &remote.Activity{}
	services := &RemoteServices{State: state, Pairings: pairings, Sessions: sessions, Attempts: remote.NewAttempts(time.Now, nil, nil, activity), Activity: activity}
	built := New(Dependencies{Remote: services})
	if built.remote == nil || built.remote.services != services || !built.remote.available() {
		t.Fatal("the remote routes do not read the server's remote access")
	}
	if built.state.remote != services {
		t.Fatal("the state route does not read the server's remote access")
	}
	built.remote.runtimeConfig.AuthMode = system.AuthModeNone
	response := httptest.NewRecorder()
	built.remote.createPairing(response, httptest.NewRequest(http.MethodPost, "/api/remote/pairings", nil))
	if response.Code != http.StatusCreated || !strings.Contains(response.Body.String(), "https://"+remoteTestHost+"/#pair=") {
		t.Fatalf("create a pairing: status = %d body = %s", response.Code, response.Body.String())
	}
}

// A browser that pairs takes its device off the list, and another browser on that device is no attempt while the
// session lives. Once the owner ends the session, the device is listed again.
func TestAPairedDeviceLeavesTheListOfUnknownDevices(t *testing.T) {
	chain := newRemoteChain(t, system.RuntimeConfig{}, false)
	attempts := func() []remote.Attempt {
		t.Helper()
		var view struct {
			Attempts []remote.Attempt `json:"attempts"`
		}
		response := chain.serveLocal(http.MethodGet, "/api/remote/access")
		if err := json.Unmarshal(response.Body.Bytes(), &view); err != nil || response.Code != http.StatusOK {
			t.Fatalf("remote access = %d %s", response.Code, response.Body.String())
		}
		return view.Attempts
	}
	unpaired := func() {
		t.Helper()
		if response := chain.serveRemote(http.MethodGet, "/api/state", "", nil, nil); response.Code != http.StatusUnauthorized {
			t.Fatalf("a browser with no session = %d", response.Code)
		}
	}

	unpaired()
	if list := attempts(); len(list) != 1 || list[0].DeviceID != "n-phone" {
		t.Fatalf("before pairing: %+v", list)
	}
	chain.pair(t, nil)
	if list := attempts(); len(list) != 0 {
		t.Fatalf("after pairing: %+v", list)
	}
	// Another browser on the paired phone: refused, and not listed.
	unpaired()
	if list := attempts(); len(list) != 0 {
		t.Fatalf("another browser on a paired device: %+v", list)
	}
	// A second device of the same login never paired: listed.
	other := chain.serveRemote(http.MethodGet, "/api/state", "", nil, func(r *http.Request) { r.Header.Set("X-Forwarded-For", remoteLaptop.String()) })
	if list := attempts(); other.Code != http.StatusUnauthorized || len(list) != 1 || list[0].DeviceID != "n-laptop" {
		t.Fatalf("a device that never paired: status %d, %+v", other.Code, list)
	}
	if response := chain.serveLocal(http.MethodDelete, "/api/remote/sessions"); response.Code != http.StatusNoContent {
		t.Fatalf("end every session = %d", response.Code)
	}
	unpaired()
	listed := map[string]bool{}
	for _, attempt := range attempts() {
		listed[attempt.DeviceID] = true
	}
	if !listed["n-phone"] || !listed["n-laptop"] {
		t.Fatalf("after the session ended: %+v", listed)
	}
}
