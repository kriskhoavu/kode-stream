package tailscale

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

const (
	testName   = "laptop.tail1234.ts.net"
	testTarget = "http://127.0.0.1:53124"
)

// These are the shapes the Tailscale client prints, cut to the fields remote access reads.
const (
	versionJSON = `{"majorMinorPatch":"1.104.4","short":"1.104.4","long":"1.104.4-tabc","unstableBranch":false,"cap":130}`
	statusJSON  = `{"Version":"1.104.4-tabc","BackendState":"Running","Self":{"ID":"n1","HostName":"laptop","DNSName":"Laptop.tail1234.ts.net.","TailscaleIPs":["100.100.1.1"]},"MagicDNSSuffix":"tail1234.ts.net","CurrentTailnet":{"Name":"example","MagicDNSSuffix":"tail1234.ts.net","MagicDNSEnabled":true},"CertDomains":["laptop.tail1234.ts.net"]}`
	serveEmpty  = `{}`
	serveOurs   = `{"Foreground":{"session-1":{"TCP":{"443":{"HTTPS":true}},"Web":{"laptop.tail1234.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:53124"}}}}}}}`
)

// fakeCLI answers each command from a table, and counts the calls. A command it does not know fails the test.
type fakeCLI struct {
	t       *testing.T
	outputs map[string]string
	errors  map[string]error
	calls   []string
}

func (f *fakeCLI) exec(_ context.Context, args ...string) ([]byte, error) {
	command := strings.Join(args, " ")
	f.calls = append(f.calls, command)
	if err := f.errors[command]; err != nil {
		return nil, err
	}
	output, ok := f.outputs[command]
	if !ok {
		f.t.Errorf("unexpected Tailscale command: %s", command)
		return nil, errors.New("unexpected command")
	}
	return []byte(output), nil
}

func healthyCLI(t *testing.T) *fakeCLI {
	return &fakeCLI{t: t, outputs: map[string]string{"version --json": versionJSON, "status --json": statusJSON, "serve status --json": serveEmpty}, errors: map[string]error{}}
}

func TestPreflightPassesAHealthyClientAndChangesNothing(t *testing.T) {
	fake := healthyCLI(t)
	node, err := CLI{Exec: fake.exec}.Preflight(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if node.Name != testName || node.URL() != "https://"+testName {
		t.Fatalf("node = %+v", node)
	}
	for _, call := range fake.calls {
		if call != "version --json" && call != "status --json" && call != "serve status --json" {
			t.Errorf("the preflight ran %q, which is no read", call)
		}
	}
}

func TestPreflightRefusesAndSaysWhatToDoNext(t *testing.T) {
	cases := []struct {
		name    string
		change  func(*fakeCLI)
		refusal string
		next    string
	}{
		{"no client", func(f *fakeCLI) { f.errors["version --json"] = errors.New("not running") }, "version", "installed and running"},
		{"an old client", func(f *fakeCLI) { f.outputs["version --json"] = `{"majorMinorPatch":"1.104.3","short":"1.104.3"}` }, "1.104.3", "update Tailscale"},
		{"an older minor", func(f *fakeCLI) { f.outputs["version --json"] = `{"short":"1.96.9"}` }, "1.96.9", "update Tailscale"},
		{"an unreadable version", func(f *fakeCLI) { f.outputs["version --json"] = `{"short":"unknown"}` }, "unknown", "update Tailscale"},
		{"a stopped backend", func(f *fakeCLI) {
			f.outputs["status --json"] = strings.Replace(statusJSON, `"Running"`, `"Stopped"`, 1)
		}, "Stopped", "connect this machine"},
		{"signed out", func(f *fakeCLI) {
			f.outputs["status --json"] = strings.Replace(statusJSON, `"Running"`, `"NeedsLogin"`, 1)
		}, "NeedsLogin", "connect this machine"},
		{"MagicDNS off", func(f *fakeCLI) {
			f.outputs["status --json"] = strings.Replace(statusJSON, `"MagicDNSEnabled":true`, `"MagicDNSEnabled":false`, 1)
		}, "MagicDNS is off", "admin console"},
		{"no tailnet", func(f *fakeCLI) {
			f.outputs["status --json"] = `{"BackendState":"Running","Self":{"DNSName":"laptop.tail1234.ts.net."}}`
		}, "MagicDNS is off", "admin console"},
		{"no name", func(f *fakeCLI) {
			f.outputs["status --json"] = strings.Replace(statusJSON, `"DNSName":"Laptop.tail1234.ts.net."`, `"DNSName":""`, 1)
		}, "no MagicDNS name", "tailscale status"},
		{"HTTPS certificates off", func(f *fakeCLI) {
			f.outputs["status --json"] = strings.Replace(statusJSON, `"CertDomains":["laptop.tail1234.ts.net"]`, `"CertDomains":null`, 1)
		}, "HTTPS certificates are off", "admin console"},
		{"a certificate for another name", func(f *fakeCLI) {
			f.outputs["status --json"] = strings.Replace(statusJSON, `"CertDomains":["laptop.tail1234.ts.net"]`, `"CertDomains":["other.tail1234.ts.net"]`, 1)
		}, "HTTPS certificates are off", "admin console"},
		{"Funnel at the top level", func(f *fakeCLI) {
			f.outputs["serve status --json"] = `{"TCP":{"8443":{"HTTPS":true}},"Web":{"laptop.tail1234.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3000"}}}},"AllowFunnel":{"laptop.tail1234.ts.net:8443":true}}`
		}, "Funnel is on for laptop.tail1234.ts.net:8443", "tailscale funnel reset"},
		{"Funnel under Foreground", func(f *fakeCLI) {
			f.outputs["serve status --json"] = `{"Foreground":{"s9":{"TCP":{"10000":{"HTTPS":true}},"AllowFunnel":{"laptop.tail1234.ts.net:10000":true}}}}`
		}, "Funnel is on for laptop.tail1234.ts.net:10000", "tailscale funnel reset"},
		{"a handler on 443", func(f *fakeCLI) {
			f.outputs["serve status --json"] = `{"TCP":{"443":{"HTTPS":true}},"Web":{"laptop.tail1234.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3000"}}}}}`
		}, "already has a serve handler", "tailscale serve --https=443 off"},
		{"a foreground handler on 443", func(f *fakeCLI) { f.outputs["serve status --json"] = serveOurs }, "already has a serve handler", "tailscale serve reset"},
		{"a TCP forward on 443", func(f *fakeCLI) {
			f.outputs["serve status --json"] = `{"TCP":{"443":{"TCPForward":"127.0.0.1:22"}}}`
		}, "already has a serve handler", "tailscale serve --https=443 off"},
		{"an unreadable serve configuration", func(f *fakeCLI) { f.outputs["serve status --json"] = `not json` }, "serve configuration", "JSON"},
	}
	for _, test := range cases {
		fake := healthyCLI(t)
		test.change(fake)
		_, err := CLI{Exec: fake.exec}.Preflight(context.Background())
		if err == nil || !strings.Contains(err.Error(), test.refusal) || !strings.Contains(err.Error(), test.next) {
			t.Errorf("%s: err = %v, want %q and %q", test.name, err, test.refusal, test.next)
		}
	}
}

func TestAHandlerOnAnotherPortDoesNotStopThePreflight(t *testing.T) {
	fake := healthyCLI(t)
	fake.outputs["serve status --json"] = `{"TCP":{"8443":{"HTTPS":true}},"Web":{"laptop.tail1234.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3000"}}}},"AllowFunnel":{"laptop.tail1234.ts.net:8443":false}}`
	if _, err := (CLI{Exec: fake.exec}).Preflight(context.Background()); err != nil {
		t.Fatal(err)
	}
}

func TestTheWatchdogsCheckNamesWhyTheListenerMustClose(t *testing.T) {
	node := Node{Name: testName}
	cases := map[string]struct{ serve, reason string }{
		"ours":                         {serveOurs, ""},
		"Funnel appears":               {`{"Foreground":{"session-1":{"TCP":{"443":{"HTTPS":true}},"Web":{"laptop.tail1234.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:53124"}}}},"AllowFunnel":{"laptop.tail1234.ts.net:443":true}}}}`, "Funnel is on"},
		"Funnel on another port":       {`{"AllowFunnel":{"laptop.tail1234.ts.net:8443":true},"Foreground":{"session-1":{"Web":{"laptop.tail1234.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:53124"}}}}}}}`, "Funnel is on"},
		"the handler is gone":          {`{}`, "does not hold the handler"},
		"another target":               {strings.Replace(serveOurs, "53124", "4317", 1), "does not hold the handler"},
		"a second path":                {`{"Foreground":{"session-1":{"Web":{"laptop.tail1234.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:53124"},"/x":{"Proxy":"http://127.0.0.1:9"}}}}}}}`, "does not hold the handler"},
		"a second handler beside it":   {`{"Web":{"laptop.tail1234.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:9"}}}},"Foreground":{"session-1":{"Web":{"laptop.tail1234.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:53124"}}}}}}}`, "does not hold the handler"},
		"another name on the port":     {strings.Replace(serveOurs, "laptop.tail1234", "svc.tail1234", 1), "does not hold the handler"},
		"an unreadable configuration":  {`not json`, "cannot be read"},
		"a TCP forward on the port":    {`{"TCP":{"443":{"TCPForward":"127.0.0.1:53124"}},"Foreground":{"session-1":{"TCP":{"443":{"HTTPS":true}},"Web":{"laptop.tail1234.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:53124"}}}}}}}`, "does not hold the handler"},
		"a forward that ends TLS":      {`{"Foreground":{"session-1":{"TCP":{"443":{"TCPForward":"127.0.0.1:53124","TerminateTLS":"laptop.tail1234.ts.net"}},"Web":{"laptop.tail1234.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:53124"}}}}}}}`, "does not hold the handler"},
		"a TCP entry that is no HTTPS": {`{"Foreground":{"session-1":{"TCP":{"443":{"HTTP":true}},"Web":{"laptop.tail1234.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:53124"}}}}}}}`, "does not hold the handler"},
	}
	for name, test := range cases {
		fake := &fakeCLI{t: t, outputs: map[string]string{"serve status --json": test.serve}}
		reason := CLI{Exec: fake.exec}.Check(context.Background(), node, testTarget)
		if (test.reason == "") != (reason == "") || !strings.Contains(reason, test.reason) {
			t.Errorf("%s: reason = %q, want %q", name, reason, test.reason)
		}
	}
}

func TestTheWatchdogClosesOnceWhenFunnelAppears(t *testing.T) {
	// Each tick is answered from this channel, so the test decides what every check reads.
	answers := make(chan string)
	exec := func(context.Context, ...string) ([]byte, error) { return []byte(<-answers), nil }
	ticks := make(chan time.Time)
	closed := make(chan string, 2)
	done := make(chan struct{})
	go func() {
		CLI{Exec: exec}.Watch(context.Background(), Node{Name: testName}, testTarget, make(chan struct{}), ticks, func(reason string) { closed <- reason })
		close(done)
	}()
	for range 2 {
		ticks <- time.Now()
		answers <- serveOurs
	}
	ticks <- time.Now()
	answers <- `{"AllowFunnel":{"laptop.tail1234.ts.net:443":true}}`
	<-done
	if len(closed) != 1 {
		t.Fatalf("closed %d times, want once and only for Funnel", len(closed))
	}
	if reason := <-closed; !strings.Contains(reason, "Funnel") {
		t.Fatalf("reason = %q", reason)
	}
}

func TestTheWatchdogClosesAtOnceWhenTheServeProcessEnds(t *testing.T) {
	fake := &fakeCLI{t: t}
	ended := make(chan struct{})
	closed := make(chan string, 1)
	go CLI{Exec: fake.exec}.Watch(context.Background(), Node{Name: testName}, testTarget, ended, make(chan time.Time), func(reason string) { closed <- reason })
	close(ended)
	select {
	case reason := <-closed:
		if !strings.Contains(reason, "serve process ended") {
			t.Fatalf("reason = %q", reason)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("the watchdog waited for a tick")
	}
	if len(fake.calls) != 0 {
		t.Fatalf("calls = %v", fake.calls)
	}
}

func TestAStoppedWatchdogClosesNothing(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		CLI{Exec: (&fakeCLI{t: t}).exec}.Watch(ctx, Node{Name: testName}, testTarget, make(chan struct{}), make(chan time.Time), func(string) { t.Error("closed after the server stopped") })
		close(done)
	}()
	cancel()
	<-done
}

func TestServeRunsInTheForegroundOnHTTPSAndNeverNamesFunnel(t *testing.T) {
	args := ServeArgs(testTarget)
	if strings.Join(args, " ") != "serve --https=443 http://127.0.0.1:53124" {
		t.Fatalf("args = %v", args)
	}
	for _, arg := range args {
		if strings.Contains(arg, "funnel") || arg == "--bg" {
			t.Fatalf("args = %v", args)
		}
	}
}

func TestVersionsCompareByNumber(t *testing.T) {
	for version, want := range map[string]bool{"1.104.4": true, "1.104.10": true, "1.105.0": true, "2.0.0": true, "1.104.4-t1234": true, "1.104.3": false, "1.99.9": false, "0.200.0": false, "1.104": false, "": false, "v1.104.4": false} {
		if got := atLeast(version, MinimumVersion); got != want {
			t.Errorf("atLeast(%q) = %v", version, got)
		}
	}
}

func TestWhoisNamesTheDeviceItsLoginAndItsTags(t *testing.T) {
	cases := map[string]struct {
		output string
		want   Device
	}{
		"a person's phone": {`{"Node":{"ID":4711,"StableID":"nPhone1","Name":"phone.tail1234.ts.net.","ComputedName":"phone","Tags":null},"UserProfile":{"ID":7,"LoginName":"Owner@Example.com","DisplayName":"Owner"},"CapMap":null}`, Device{ID: "nPhone1", Name: "phone", Login: "owner@example.com"}},
		"a tagged device":  {`{"Node":{"ID":4712,"StableID":"nCI1","Name":"ci.tail1234.ts.net.","Tags":["tag:ci"]},"UserProfile":{"LoginName":"tagged-devices"}}`, Device{ID: "nCI1", Name: "ci", Login: "tagged-devices", Tagged: true}},
		"no stable id":     {`{"Node":{"ID":4713,"Name":"old.tail1234.ts.net."},"UserProfile":{"LoginName":"owner@example.com"}}`, Device{ID: "4713", Name: "old", Login: "owner@example.com"}},
	}
	for name, test := range cases {
		fake := &fakeCLI{t: t, outputs: map[string]string{"whois --json 100.101.102.103": test.output}}
		device, err := CLI{Exec: fake.exec}.Whois(context.Background(), "100.101.102.103")
		if err != nil || device != test.want {
			t.Errorf("%s: device = %+v err = %v", name, device, err)
		}
	}
	for name, output := range map[string]string{"no node": `{"UserProfile":{"LoginName":"owner@example.com"}}`, "no JSON": `peer not found`} {
		fake := &fakeCLI{t: t, outputs: map[string]string{"whois --json 100.64.0.1": output}}
		if _, err := (CLI{Exec: fake.exec}).Whois(context.Background(), "100.64.0.1"); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
}
