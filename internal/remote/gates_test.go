package remote

import (
	"context"
	"net/http"
	"testing"
)

const testHost = "laptop.tail1234.ts.net"

func testGates() Gates {
	return Gates{Host: testHost, Logins: []string{"owner@example.com"}}
}

// serveRequest is a request as Tailscale serve forwards it for the owner's phone.
func serveRequest(change func(http.Header)) Request {
	header := http.Header{}
	header.Set("X-Forwarded-Proto", "https")
	header.Set("X-Forwarded-For", "100.101.102.103")
	header.Set("X-Forwarded-Host", testHost)
	header.Set("Tailscale-User-Login", "owner@example.com")
	header.Set("Tailscale-User-Name", "Owner")
	if change != nil {
		change(header)
	}
	return Request{Host: testHost, Header: header.Values}
}

func TestGates1To3PassWhatServeForwardsForAnAllowedLogin(t *testing.T) {
	gate, identity := testGates().Check(serveRequest(nil))
	if gate != GatePassed || identity.Login != "owner@example.com" || identity.Source.String() != "100.101.102.103" {
		t.Fatalf("gate = %d identity = %+v", gate, identity)
	}
	gate, identity = testGates().Check(serveRequest(func(h http.Header) {
		h.Set("X-Forwarded-For", "fd7a:115c:a1e0::1234")
		h.Set("Tailscale-User-Login", "Owner@Example.com")
	}))
	if gate != GatePassed || identity.Login != "owner@example.com" {
		t.Fatalf("IPv6 and letter case: gate = %d identity = %+v", gate, identity)
	}
}

func TestGate1RefusesEveryHostButTheMagicDNSName(t *testing.T) {
	for _, host := range []string{"localhost", "localhost:4317", "127.0.0.1", "", "laptop", "laptop.tail1234.ts.net.", "laptop.tail1234.ts.net:443", "laptop.tail1234.ts.net.attacker.example", "other.tail1234.ts.net"} {
		request := serveRequest(nil)
		request.Host = host
		if gate, _ := testGates().Check(request); gate != GateHost {
			t.Errorf("Host %q: gate = %d, want gate 1", host, gate)
		}
	}
	if gate, _ := (Gates{Logins: []string{"owner@example.com"}}).Check(Request{Host: "", Header: http.Header{}.Values}); gate != GateHost {
		t.Errorf("gates with no name: gate = %d, want gate 1", gate)
	}
}

func TestGate2RefusesACallerThatIsNotServeAndFunnelTraffic(t *testing.T) {
	cases := map[string]func(http.Header){
		"no proto":             func(h http.Header) { h.Del("X-Forwarded-Proto") },
		"plain http":           func(h http.Header) { h.Set("X-Forwarded-Proto", "http") },
		"two protos":           func(h http.Header) { h.Add("X-Forwarded-Proto", "https") },
		"no source":            func(h http.Header) { h.Del("X-Forwarded-For") },
		"source outside":       func(h http.Header) { h.Set("X-Forwarded-For", "203.0.113.9") },
		"loopback source":      func(h http.Header) { h.Set("X-Forwarded-For", "127.0.0.1") },
		"private source":       func(h http.Header) { h.Set("X-Forwarded-For", "192.168.1.20") },
		"a chain of sources":   func(h http.Header) { h.Set("X-Forwarded-For", "100.101.102.103, 100.64.0.9") },
		"two source headers":   func(h http.Header) { h.Add("X-Forwarded-For", "100.64.0.9") },
		"source is no address": func(h http.Header) { h.Set("X-Forwarded-For", "phone") },
		"funnel":               func(h http.Header) { h.Set("Tailscale-Funnel-Request", "?1") },
		"funnel, empty value":  func(h http.Header) { h.Set("Tailscale-Funnel-Request", "") },
	}
	for name, change := range cases {
		if gate, _ := testGates().Check(serveRequest(change)); gate != GateServe {
			t.Errorf("%s: gate = %d, want gate 2", name, gate)
		}
	}
}

func TestGate3RefusesEveryLoginThatIsNotListed(t *testing.T) {
	cases := map[string]func(http.Header){
		// Serve sends no login for a tagged device.
		"a tagged device":      func(h http.Header) { h.Del("Tailscale-User-Login") },
		"a shared-in login":    func(h http.Header) { h.Set("Tailscale-User-Login", "guest@other.example") },
		"another tailnet user": func(h http.Header) { h.Set("Tailscale-User-Login", "colleague@example.com") },
		"an empty login":       func(h http.Header) { h.Set("Tailscale-User-Login", " ") },
		"two logins":           func(h http.Header) { h.Add("Tailscale-User-Login", "owner@example.com") },
		"a list of logins":     func(h http.Header) { h.Set("Tailscale-User-Login", "guest@other.example,owner@example.com") },
		"a longer login":       func(h http.Header) { h.Set("Tailscale-User-Login", "owner@example.com.attacker.example") },
	}
	for name, change := range cases {
		if gate, _ := testGates().Check(serveRequest(change)); gate != GateLogin {
			t.Errorf("%s: gate = %d, want gate 3", name, gate)
		}
	}
	if gate, _ := (Gates{Host: testHost}).Check(serveRequest(nil)); gate != GateLogin {
		t.Errorf("no allowed login: gate = %d, want gate 3", gate)
	}
}

func TestOnlyTheRemoteListenerMarksARequest(t *testing.T) {
	if Is(context.Background()) {
		t.Fatal("a plain context is remote")
	}
	marked := WithMark(context.Background())
	if !Is(marked) {
		t.Fatal("the mark is lost")
	}
	if _, ok := IdentityOf(marked); ok {
		t.Fatal("a mark alone names nobody")
	}
	named := WithIdentity(marked, Identity{Login: "owner@example.com"})
	if identity, ok := IdentityOf(named); !ok || identity.Login != "owner@example.com" || !Is(named) {
		t.Fatalf("identity = %+v", identity)
	}
}

func TestRefusalsCountByGateAndStartAgain(t *testing.T) {
	var refusals Refusals
	refusals.Add(GateHost)
	refusals.Add(GateLogin)
	refusals.Add(GateLogin)
	counts := refusals.Take()
	if counts[GateHost] != 1 || counts[GateLogin] != 2 || len(refusals.Take()) != 0 {
		t.Fatalf("counts = %v", counts)
	}
}
