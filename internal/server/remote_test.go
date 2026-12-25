package server

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"kode-stream/internal/remote"
	"kode-stream/internal/remote/tailscale"
	"kode-stream/internal/server/api"
	"kode-stream/internal/system"
)

const remoteTestName = "laptop.tail1234.ts.net"

// fakeTailscale stands for the Tailscale client: a healthy node whose serve configuration holds whatever the fake
// serve process registered.
type fakeTailscale struct {
	mu      sync.Mutex
	serve   string
	started [][]string
	calls   []string
	process *fakeServe
	// refuse makes the serve process fail to start, and silent makes it register nothing.
	refuse, silent bool
}

type fakeServe struct {
	ended chan struct{}
	once  sync.Once
}

func (p *fakeServe) Ended() <-chan struct{} { return p.ended }
func (p *fakeServe) Stop()                  { p.once.Do(func() { close(p.ended) }) }

func (f *fakeTailscale) exec(_ context.Context, args ...string) ([]byte, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	command := strings.Join(args, " ")
	f.calls = append(f.calls, command)
	switch command {
	case "version --json":
		return []byte(`{"majorMinorPatch":"` + tailscale.MinimumVersion + `"}`), nil
	case "status --json":
		return []byte(`{"BackendState":"Running","Self":{"DNSName":"` + remoteTestName + `."},"CurrentTailnet":{"MagicDNSEnabled":true},"CertDomains":["` + remoteTestName + `"]}`), nil
	case "serve status --json":
		if f.serve == "" {
			return []byte(`{}`), nil
		}
		return []byte(f.serve), nil
	}
	return nil, errors.New("unexpected Tailscale command: " + command)
}

func (f *fakeTailscale) start(_ string, args ...string) (tailscale.Process, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.started = append(f.started, args)
	if f.refuse {
		return nil, errors.New("serve refused")
	}
	if !f.silent {
		f.serve = `{"Foreground":{"s1":{"TCP":{"443":{"HTTPS":true}},"Web":{"` + remoteTestName + `:443":{"Handlers":{"/":{"Proxy":"` + args[len(args)-1] + `"}}}}}}}`
	}
	f.process = &fakeServe{ended: make(chan struct{})}
	return f.process, nil
}

func (f *fakeTailscale) setServe(config string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.serve = config
}

type recordedAudit struct {
	mu     sync.Mutex
	events []string
}

func (r *recordedAudit) record(operation, message string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.events = append(r.events, operation+": "+message)
}

func (r *recordedAudit) has(operation string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, event := range r.events {
		if strings.HasPrefix(event, operation+": ") {
			return true
		}
	}
	return false
}

func waitForAudit(t *testing.T, audit *recordedAudit, operation string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !audit.has(operation) {
		if time.Now().After(deadline) {
			t.Fatalf("no %s in the audit: %v", operation, audit.events)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func remoteTestWiring(fake *fakeTailscale, audit *recordedAudit, ticks <-chan time.Time) remoteWiring {
	refusals := &remote.Refusals{}
	content := http.NewServeMux()
	content.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		if !remote.Is(r.Context()) {
			w.WriteHeader(http.StatusTeapot)
			return
		}
		_, _ = io.WriteString(w, `{"reached":"api"}`)
	})
	content.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, "app") })
	return remoteWiring{
		cli:     tailscale.CLI{Exec: fake.exec},
		cliPath: "tailscale",
		start:   fake.start,
		handler: func(node tailscale.Node) http.Handler {
			access := &api.RemoteAccess{Gates: remote.Gates{Host: node.Name, Logins: []string{"owner@example.com"}}, Refusals: refusals}
			return access.Handler(content)
		},
		record:   audit.record,
		refusals: refusals,
		state:    &remote.State{},
		ticks:    ticks,
		confirm:  2 * time.Second,
	}
}

// asServe sends a request to the remote listener the way Tailscale serve forwards one.
func asServe(t *testing.T, target, path string, change func(*http.Request)) (*http.Response, string) {
	t.Helper()
	request, err := http.NewRequest(http.MethodGet, target+path, nil)
	if err != nil {
		t.Fatal(err)
	}
	request.Host = remoteTestName
	request.Header.Set("X-Forwarded-Proto", "https")
	request.Header.Set("X-Forwarded-For", "100.101.102.103")
	request.Header.Set("Tailscale-User-Login", "owner@example.com")
	if change != nil {
		change(request)
	}
	response, err := (&http.Client{Timeout: 5 * time.Second}).Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, _ := io.ReadAll(response.Body)
	return response, string(body)
}

func TestTheRemoteListenerIsLoopbackBehindAForegroundServeAndItsAPIIsClosed(t *testing.T) {
	fake, audit := &fakeTailscale{}, &recordedAudit{}
	listener, err := startRemote(context.Background(), remoteTestWiring(fake, audit, make(chan time.Time)))
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Stop()
	if !strings.HasPrefix(listener.target, "http://127.0.0.1:") || strings.HasSuffix(listener.target, ":4317") {
		t.Fatalf("target = %s", listener.target)
	}
	if len(fake.started) != 1 || strings.Join(fake.started[0], " ") != "serve --https=443 "+listener.target {
		t.Fatalf("started = %v", fake.started)
	}
	if listener.node.URL() != "https://"+remoteTestName || !audit.has(auditRemoteOn) {
		t.Fatalf("node = %+v audit = %v", listener.node, audit.events)
	}

	page, body := asServe(t, listener.target, "/", nil)
	if page.StatusCode != http.StatusOK || body != "app" || page.Header.Get("Strict-Transport-Security") == "" {
		t.Fatalf("the app's page: %d %q %v", page.StatusCode, body, page.Header)
	}
	if health, _ := asServe(t, listener.target, "/api/health", nil); health.StatusCode != http.StatusOK {
		t.Fatalf("health = %d", health.StatusCode)
	}
	for _, path := range []string{"/api/state", "/api/workspaces", "/api/chat/sessions", "/api/chat/tools/call", "/api/harness/bot/status", "/api/remote/pair", "/api/auth/callback"} {
		if response, body := asServe(t, listener.target, path, nil); response.StatusCode != http.StatusUnauthorized || strings.Contains(body, "reached") {
			t.Errorf("%s: status = %d body = %s", path, response.StatusCode, body)
		}
	}
}

func TestAForgedLocalHostOnTheRemoteListenerIsRefused(t *testing.T) {
	fake := &fakeTailscale{}
	listener, err := startRemote(context.Background(), remoteTestWiring(fake, &recordedAudit{}, make(chan time.Time)))
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Stop()
	for _, host := range []string{"localhost", "localhost:4317", "127.0.0.1:4317", strings.TrimPrefix(listener.target, "http://")} {
		for _, path := range []string{"/", "/api/state", "/api/health"} {
			response, body := asServe(t, listener.target, path, func(r *http.Request) { r.Host = host })
			if response.StatusCode != http.StatusForbidden || body == "app" {
				t.Errorf("Host %s %s: status = %d", host, path, response.StatusCode)
			}
		}
	}
	// A process of the machine that calls the port with no serve mark is no remote session either.
	plain, err := http.Get(listener.target + "/api/health")
	if err != nil {
		t.Fatal(err)
	}
	plain.Body.Close()
	if plain.StatusCode != http.StatusForbidden {
		t.Fatalf("a direct call: status = %d", plain.StatusCode)
	}
}

func TestTheWatchdogClosesTheRemoteListenerForGood(t *testing.T) {
	for name, change := range map[string]func(*fakeTailscale){
		"Funnel appears": func(f *fakeTailscale) { f.setServe(`{"AllowFunnel":{"` + remoteTestName + `:443":true}}`) },
		"the handler is another": func(f *fakeTailscale) {
			f.setServe(`{"Web":{"` + remoteTestName + `:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:9"}}}}}`)
		},
	} {
		fake, audit := &fakeTailscale{}, &recordedAudit{}
		ticks := make(chan time.Time)
		listener, err := startRemote(context.Background(), remoteTestWiring(fake, audit, ticks))
		if err != nil {
			t.Fatal(err)
		}
		ticks <- time.Now()
		if response, _ := asServe(t, listener.target, "/", nil); response.StatusCode != http.StatusOK {
			t.Fatalf("%s: closed while the handler was ours", name)
		}
		change(fake)
		ticks <- time.Now()
		waitForAudit(t, audit, auditRemoteClosed)
		if _, err := http.Get(listener.target + "/"); err == nil {
			t.Errorf("%s: the remote listener still answers", name)
		}
		select {
		case <-fake.process.Ended():
		default:
			t.Errorf("%s: the serve process still runs", name)
		}
		// The server stops later. The listener was closed by the watchdog, and nothing opens it again.
		listener.Stop()
		if audit.has(auditRemoteOff) {
			t.Errorf("%s: audit = %v", name, audit.events)
		}
	}
}

func TestTheRemoteListenerClosesAtOnceWhenServeEnds(t *testing.T) {
	fake, audit := &fakeTailscale{}, &recordedAudit{}
	listener, err := startRemote(context.Background(), remoteTestWiring(fake, audit, make(chan time.Time)))
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Stop()
	fake.process.Stop()
	waitForAudit(t, audit, auditRemoteClosed)
	if _, err := http.Get(listener.target + "/"); err == nil {
		t.Fatal("the remote listener still answers")
	}
}

func TestRemoteAccessStartsNothingWhenThePreflightOrServeFails(t *testing.T) {
	leftover := &fakeTailscale{serve: `{"Web":{"` + remoteTestName + `:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3000"}}}}}`}
	if _, err := startRemote(context.Background(), remoteTestWiring(leftover, &recordedAudit{}, nil)); err == nil || !strings.Contains(err.Error(), "already has a serve handler") {
		t.Fatalf("a leftover handler: err = %v", err)
	}
	if len(leftover.started) != 0 {
		t.Fatalf("serve started over a handler it did not start: %v", leftover.started)
	}

	refused := &fakeTailscale{refuse: true}
	if _, err := startRemote(context.Background(), remoteTestWiring(refused, &recordedAudit{}, nil)); err == nil {
		t.Fatal("a serve that did not start went unnoticed")
	}

	silent := &fakeTailscale{silent: true}
	wiring := remoteTestWiring(silent, &recordedAudit{}, nil)
	wiring.confirm = 300 * time.Millisecond
	if _, err := startRemote(context.Background(), wiring); err == nil || !strings.Contains(err.Error(), "did not come up") {
		t.Fatalf("a serve with no handler: err = %v", err)
	}
	select {
	case <-silent.process.Ended():
	default:
		t.Fatal("the serve process was left running")
	}
}

// The login list stays set between starts, so a machine whose Tailscale cannot serve must still work at the machine.
func TestAServerWhoseRemoteAccessDoesNotStartStillServesAtTheMachine(t *testing.T) {
	leftover := &fakeTailscale{serve: `{"Web":{"` + remoteTestName + `:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3000"}}}}}`}
	for name, test := range map[string]struct {
		fake    *fakeTailscale
		missing error
		want    string
	}{
		"a preflight that fails": {fake: leftover, want: "already has a serve handler"},
		"no Tailscale CLI":       {fake: &fakeTailscale{}, missing: errors.New("the Tailscale CLI was not found"), want: "was not found"},
	} {
		audit, state := &recordedAudit{}, &remote.State{}
		server := &Server{
			content:        http.NewServeMux(),
			runtimeConfig:  system.RuntimeConfig{TailscaleUsers: []string{"owner@example.com"}},
			remoteRefusals: &remote.Refusals{},
			remote:         &remoteServices{cli: tailscale.CLI{Exec: test.fake.exec}, cliPath: "tailscale", state: state, record: audit.record, start: test.fake.start, missing: test.missing},
		}
		stop := server.startRemoteAccess()
		stop()
		snapshot := state.Snapshot()
		if snapshot.On || !strings.Contains(snapshot.Closed, test.want) {
			t.Errorf("%s: state = %+v, want closed for %q", name, snapshot, test.want)
		}
		if !audit.has(auditRemoteClosed) || audit.has(auditRemoteOn) {
			t.Errorf("%s: audit = %v", name, audit.events)
		}
		if len(test.fake.started) != 0 {
			t.Errorf("%s: serve started: %v", name, test.fake.started)
		}
		if test.missing != nil && len(test.fake.calls) != 0 {
			t.Errorf("%s: the server ran a CLI it does not have: %v", name, test.fake.calls)
		}
	}
}

func TestStoppingTheServerEndsServeAndRecordsIt(t *testing.T) {
	fake, audit := &fakeTailscale{}, &recordedAudit{}
	listener, err := startRemote(context.Background(), remoteTestWiring(fake, audit, make(chan time.Time)))
	if err != nil {
		t.Fatal(err)
	}
	asServe(t, listener.target, "/api/state", func(r *http.Request) { r.Header.Set("Tailscale-User-Login", "guest@other.example") })
	listener.Stop()
	select {
	case <-fake.process.Ended():
	default:
		t.Fatal("the serve process outlived the server")
	}
	if !audit.has(auditRemoteOff) || !audit.has(auditRemoteRefused) {
		t.Fatalf("audit = %v", audit.events)
	}
	for _, call := range fake.calls {
		if strings.Contains(call, "funnel") {
			t.Fatalf("the server called %q", call)
		}
	}
}

// remoteTestServer is a server with remote access as NewServer composes it, with a fake Tailscale and a clock the
// test moves. Its content has one API route, which takes over the connection as a terminal's WebSocket does.
type remoteTestServer struct {
	server   *Server
	fake     *fakeTailscale
	audit    *recordedAudit
	mu       sync.Mutex
	now      time.Time
	listener *remoteListener
}

func (r *remoteTestServer) clock() time.Time {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.now
}

func (r *remoteTestServer) advance(d time.Duration) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.now = r.now.Add(d)
}

func startRemoteTestServer(t *testing.T) *remoteTestServer {
	t.Helper()
	r := &remoteTestServer{fake: &fakeTailscale{}, audit: &recordedAudit{}, now: time.Date(2026, 12, 24, 9, 0, 0, 0, time.UTC)}
	devices := map[string]remote.Device{
		"100.101.102.103": {ID: "n-phone", Name: "phone", Login: "owner@example.com"},
		"100.101.102.104": {ID: "n-tablet", Name: "tablet", Login: "owner@example.com"},
	}
	whois := func(_ context.Context, source netip.Addr) (remote.Device, error) {
		device, ok := devices[source.String()]
		if !ok {
			return remote.Device{}, errors.New("no such device")
		}
		return device, nil
	}
	pairings := remote.NewPairings(r.clock, r.audit.record)
	sessions := remote.NewSessions(remote.NewMemoryStore(), pairings, whois, r.clock, r.audit.record)
	activity := &remote.Activity{}
	attempts := remote.NewAttempts(r.clock, sessions.Device, r.audit.record, activity)
	attempts.Paired = sessions.Paired
	content := http.NewServeMux()
	content.HandleFunc("/api/terminal", func(w http.ResponseWriter, _ *http.Request) {
		connection, _, err := w.(http.Hijacker).Hijack()
		if err != nil {
			return
		}
		defer connection.Close()
		_, _ = io.WriteString(connection, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n")
		_, _ = io.Copy(io.Discard, connection)
	})
	r.server = &Server{
		content:        content,
		runtimeConfig:  system.RuntimeConfig{TailscaleUsers: []string{"owner@example.com"}},
		remoteRefusals: &remote.Refusals{},
		remote:         &remoteServices{cli: tailscale.CLI{Exec: r.fake.exec}, cliPath: "tailscale", state: &remote.State{}, pairings: pairings, sessions: sessions, attempts: attempts, activity: activity, record: r.audit.record, start: r.fake.start},
	}
	// Only Tailscale is replaced. The listener is the one the server opens, with its handler, its state and its sweep.
	listener, err := r.server.openRemote()
	if err != nil {
		t.Fatal(err)
	}
	r.listener = listener
	t.Cleanup(listener.Stop)
	return r
}

// pair pairs a browser on the device at source and returns its session with the cookie value.
func (r *remoteTestServer) pair(t *testing.T, source string) (remote.Session, string) {
	t.Helper()
	code, _, err := r.server.remote.pairings.Create()
	if err != nil {
		t.Fatal(err)
	}
	value, session, err := r.server.remote.sessions.Pair(context.Background(), code, remote.Identity{Login: "owner@example.com", Source: netip.MustParseAddr(source)})
	if err != nil {
		t.Fatal(err)
	}
	return session, value
}

// openTerminal sends the upgrade of a paired browser the way Tailscale serve forwards it, and returns the connection
// once the server took it over.
func (r *remoteTestServer) openTerminal(t *testing.T, source, cookie string) net.Conn {
	t.Helper()
	connection, err := net.Dial("tcp", strings.TrimPrefix(r.listener.target, "http://"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = connection.Close() })
	request := "GET /api/terminal HTTP/1.1\r\nHost: " + remoteTestName + "\r\nX-Forwarded-Proto: https\r\nX-Forwarded-For: " + source + "\r\nTailscale-User-Login: owner@example.com\r\nCookie: " + remote.SessionCookie + "=" + cookie + "\r\n\r\n"
	if _, err := io.WriteString(connection, request); err != nil {
		t.Fatal(err)
	}
	_ = connection.SetReadDeadline(time.Now().Add(5 * time.Second))
	reader := bufio.NewReader(connection)
	status, err := reader.ReadString('\n')
	if err != nil || !strings.Contains(status, "101") {
		t.Fatalf("the upgrade: %q %v", status, err)
	}
	for line := status; line != "\r\n"; {
		if line, err = reader.ReadString('\n'); err != nil {
			t.Fatal(err)
		}
	}
	return connection
}

// open reports whether the server still holds its end of a connection. A closed one answers a read at once, and an
// open one says nothing until the deadline.
func open(connection net.Conn, wait time.Duration) bool {
	_ = connection.SetReadDeadline(time.Now().Add(wait))
	_, err := connection.Read(make([]byte, 1))
	return errors.Is(err, os.ErrDeadlineExceeded)
}

func TestEndingASessionClosesTheTerminalItLeftOpen(t *testing.T) {
	r := startRemoteTestServer(t)
	phone, phoneCookie := r.pair(t, "100.101.102.103")
	_, tabletCookie := r.pair(t, "100.101.102.104")
	phoneTerminal := r.openTerminal(t, "100.101.102.103", phoneCookie)
	tabletTerminal := r.openTerminal(t, "100.101.102.104", tabletCookie)

	if removed, err := r.server.remote.sessions.End(context.Background(), phone.ID, "at the machine"); err != nil || !removed {
		t.Fatalf("end: removed = %v err = %v", removed, err)
	}
	if open(phoneTerminal, 3*time.Second) {
		t.Fatal("the terminal of the ended session is still open")
	}
	if !open(tabletTerminal, 200*time.Millisecond) {
		t.Fatal("the end of one session closed the terminal of another")
	}
	if response, _ := asServe(t, r.listener.target, "/api/terminal", func(request *http.Request) {
		request.Header.Set("Cookie", remote.SessionCookie+"="+phoneCookie)
	}); response.StatusCode != http.StatusUnauthorized {
		t.Fatalf("the ended session opened a new terminal: %d", response.StatusCode)
	}
}

func TestTheMinuteSweepEndsASessionPastItsLimitWithItsTerminal(t *testing.T) {
	r := startRemoteTestServer(t)
	_, cookie := r.pair(t, "100.101.102.103")
	terminal := r.openTerminal(t, "100.101.102.103", cookie)
	r.advance(remote.SessionTotalLimit)
	r.listener.wiring.sweep()
	if open(terminal, 3*time.Second) {
		t.Fatal("the terminal of a session past its limit is still open")
	}
	if sessions, _ := r.server.remote.sessions.List(context.Background()); len(sessions) != 0 || !r.audit.has(remote.AuditSessionEnded) {
		t.Fatalf("sessions = %+v audit = %v", sessions, r.audit.events)
	}
}

// The HTTP server no longer knows a connection a handler took over, so closing the server alone leaves it open.
func TestTheWatchdogClosesTheTerminalsWithTheRemoteListener(t *testing.T) {
	r := startRemoteTestServer(t)
	_, cookie := r.pair(t, "100.101.102.103")
	terminal := r.openTerminal(t, "100.101.102.103", cookie)
	r.fake.process.Stop()
	waitForAudit(t, r.audit, auditRemoteClosed)
	if open(terminal, 3*time.Second) {
		t.Fatal("a terminal outlived the remote listener")
	}
	r.listener.listener.mu.Lock()
	left := len(r.listener.listener.open)
	r.listener.listener.mu.Unlock()
	if left != 0 {
		t.Fatalf("the closed listener still remembers %d connections", left)
	}
}
