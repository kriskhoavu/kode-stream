package remote

import (
	"net/netip"
	"slices"
	"strings"
	"sync"
)

// Gate numbers one of the five checks between a tailnet device and an API call. GatePassed means none refused.
type Gate int

const (
	GatePassed Gate = iota
	// GateHost is gate 1: the Host is the machine's exact MagicDNS name.
	GateHost
	// GateServe is gate 2: the request carries the marks Tailscale serve sets, and is no Funnel request.
	GateServe
	// GateLogin is gate 3: the Tailscale login is one of the allowed logins.
	GateLogin
	// GateSession is gate 4: the browser paired, and its session belongs to this login and this device.
	GateSession
	// GatePolicy is gate 5: the local-only routes. A remote session holds every capability a local request holds.
	GatePolicy
)

const (
	headerForwardedProto = "X-Forwarded-Proto"
	headerForwardedFor   = "X-Forwarded-For"
	headerFunnel         = "Tailscale-Funnel-Request"
	headerLogin          = "Tailscale-User-Login"
)

// The addresses Tailscale gives its devices: the carrier-grade NAT range and its own unique local prefix.
var tailnetRanges = []netip.Prefix{netip.MustParsePrefix("100.64.0.0/10"), netip.MustParsePrefix("fd7a:115c:a1e0::/48")}

// Request is what the gates read of a request: its Host and its header values, each exactly as it arrived.
type Request struct {
	Host   string
	Header func(name string) []string
}

// Gates holds what gates 1 to 3 compare against.
type Gates struct {
	// Host is the machine's MagicDNS name, lower-case, with no dot at the end and no port.
	Host string
	// Logins are the allowed Tailscale logins, lower-case.
	Logins []string
}

// Check runs gates 1 to 3 in order and returns the first that refuses, or GatePassed with the identity serve gave.
// Every gate fails closed: a missing, repeated or malformed value refuses.
func (g Gates) Check(request Request) (Gate, Identity) {
	if g.Host == "" || !strings.EqualFold(request.Host, g.Host) {
		return GateHost, Identity{}
	}
	source, ok := serveMarks(request)
	if !ok {
		return GateServe, Identity{}
	}
	login, ok := single(request, headerLogin)
	login = strings.ToLower(login)
	if !ok || login == "" || !slices.Contains(g.Logins, login) {
		return GateLogin, Identity{}
	}
	return GatePassed, Identity{Login: login, Source: source}
}

// Caller reads the source address and the login that serve named, for the record of a refused request. It decides
// nothing: Check is the gate. It reports false when the request does not carry serve's marks.
func Caller(request Request) (source netip.Addr, login string, ok bool) {
	source, ok = serveMarks(request)
	if !ok {
		return netip.Addr{}, "", false
	}
	if values := request.Header(headerLogin); len(values) > 0 {
		login = strings.ToLower(strings.TrimSpace(values[0]))
	}
	return source, login, true
}

// serveMarks checks what only Tailscale serve sets on the way to the remote listener: HTTPS in front, one source
// address inside the tailnet, and no Funnel mark. Serve sets no login for Funnel traffic, and the mark alone refuses it.
func serveMarks(request Request) (netip.Addr, bool) {
	if len(request.Header(headerFunnel)) > 0 {
		return netip.Addr{}, false
	}
	if proto, ok := single(request, headerForwardedProto); !ok || proto != "https" {
		return netip.Addr{}, false
	}
	raw, ok := single(request, headerForwardedFor)
	if !ok {
		return netip.Addr{}, false
	}
	source, err := netip.ParseAddr(raw)
	if err != nil {
		return netip.Addr{}, false
	}
	source = source.Unmap()
	for _, prefix := range tailnetRanges {
		if prefix.Contains(source) {
			return source, true
		}
	}
	return netip.Addr{}, false
}

// single returns a header's value when it arrived exactly once and holds one element.
func single(request Request, name string) (string, bool) {
	values := request.Header(name)
	if len(values) != 1 {
		return "", false
	}
	value := strings.TrimSpace(values[0])
	if value == "" || strings.Contains(value, ",") {
		return "", false
	}
	return value, true
}

// Refusals counts refused remote requests by gate. The audit reads the counts, so a flood of refused requests writes
// no flood of rows.
type Refusals struct {
	mu     sync.Mutex
	counts map[Gate]int
}

func (r *Refusals) Add(gate Gate) {
	if r == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.counts == nil {
		r.counts = map[Gate]int{}
	}
	r.counts[gate]++
}

// Take returns the counts since the last call and starts again from zero.
func (r *Refusals) Take() map[Gate]int {
	if r == nil {
		return nil
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	counts := r.counts
	r.counts = nil
	return counts
}
