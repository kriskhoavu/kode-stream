package api

import (
	"net"
	"net/http"
	"slices"
	"strings"

	"kode-stream/internal/remote"
	"kode-stream/internal/system"
)

// OriginRules are the Host, origin and response rules of one listener of a server nobody signs in to. Such a server
// trusts whoever reaches it, so a page in the owner's browser must not reach it under another name or from another
// site.
type OriginRules struct {
	// Hosts are the names the listener answers to, lower-case and without a port.
	Hosts []string
	// LocalhostNames takes every name under .localhost, such as kode-stream.localhost. A browser resolves such a name to
	// loopback itself, so no other site can hold one.
	LocalhostNames bool
	// AnyPort lets a Host carry a port. The local listener takes one, because a mapped or proxied port is still this machine.
	AnyPort bool
	// Scheme is the scheme of the listener's own origin as the browser sees it.
	Scheme string
	// RefuseProxyHeaders refuses a request a proxy forwarded. Nothing stands in front of the local listener.
	RefuseProxyHeaders bool
	// HealthExempt lets /api/health answer under any Host, for a probe that names the server its own way.
	HealthExempt bool
	// Transport is the Strict-Transport-Security value, empty on a listener that speaks plain HTTP.
	Transport string
	// Refused is told the rule that refused a request.
	Refused func(rule string)
}

var loopbackHosts = []string{"localhost", "127.0.0.1", "::1"}

// LocalOriginRules are the rules of the local listener: the loopback names, every name under .localhost and
// KS_ALLOWED_HOSTS.
func LocalOriginRules(config system.RuntimeConfig) OriginRules {
	return OriginRules{Hosts: append(slices.Clone(loopbackHosts), config.AllowedHosts...), LocalhostNames: true, AnyPort: true, Scheme: "http", RefuseProxyHeaders: true, HealthExempt: true}
}

// LocalOriginChecks guards the local listener of a server nobody signs in to. A server with sign-in stands behind its
// proxy and is served as it is.
func LocalOriginChecks(config system.RuntimeConfig, next http.Handler) http.Handler {
	if config.SignIn() {
		return next
	}
	return LocalOriginRules(config).Handler(next)
}

// Handler applies the rules in order: the response headers, the Host, the proxy headers, the write rule and the read
// rule. Each one that fails answers 403.
func (rules OriginRules) Handler(next http.Handler) http.Handler {
	writes := http.NewCrossOriginProtection()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rules.setResponseHeaders(w, r)
		if !rules.hostAllowed(r) {
			rules.refuse(w, "host", "this server does not answer to the Host "+strings.TrimSpace(r.Host)+": open it by localhost, a name under .localhost or a loopback address, or add the name to "+system.EnvAllowedHosts)
			return
		}
		if rule, message := rules.originRefusal(writes, r); rule != "" {
			rules.refuse(w, rule, message)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// originRefusal names the rule that refuses a request whose Host already passed, or nothing.
func (rules OriginRules) originRefusal(writes *http.CrossOriginProtection, r *http.Request) (rule, message string) {
	switch {
	case rules.RefuseProxyHeaders && forwardedByProxy(r.Header) != "":
		return "proxy", "a server nobody signs in to takes no forwarded request: remove the proxy in front of it (" + forwardedByProxy(r.Header) + ")"
	case writes.Check(r) != nil:
		return "cross-origin write", "a request from another site changes nothing here"
	case !rules.readAllowed(r):
		return "cross-origin read", "a request from another site reads nothing here"
	}
	return "", ""
}

func (rules OriginRules) refuse(w http.ResponseWriter, rule, message string) {
	if rules.Refused != nil {
		rules.Refused(rule)
	}
	writeJSON(w, http.StatusForbidden, map[string]string{"error": message, "code": "forbidden"})
}

func (rules OriginRules) setResponseHeaders(w http.ResponseWriter, r *http.Request) {
	header := w.Header()
	header.Set("X-Content-Type-Options", "nosniff")
	header.Set("Referrer-Policy", "no-referrer")
	header.Set("X-Frame-Options", "DENY")
	header.Set("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'self'; object-src 'none'")
	header.Set("Cross-Origin-Opener-Policy", "same-origin")
	if isAPIPath(r.URL.Path) {
		header.Set("Cache-Control", "no-store")
	}
	if rules.Transport != "" {
		header.Set("Strict-Transport-Security", rules.Transport)
	}
}

func isAPIPath(path string) bool { return path == "/api" || strings.HasPrefix(path, "/api/") }

func (rules OriginRules) hostAllowed(r *http.Request) bool {
	if rules.HealthExempt && r.URL.Path == "/api/health" {
		return true
	}
	name, port := splitHost(r.Host)
	if port != "" && !rules.AnyPort {
		return false
	}
	if name == "" {
		return false
	}
	return slices.Contains(rules.Hosts, name) || (rules.LocalhostNames && underLocalhost(name))
}

// underLocalhost reports whether a lower-case host name is a name under the top-level name localhost.
func underLocalhost(name string) bool {
	label, found := strings.CutSuffix(name, ".localhost")
	return found && label != "" && !strings.HasSuffix(label, ".") && !strings.HasPrefix(label, ".")
}

// splitHost reads a Host header into its lower-case name and its port. A value that is no host gives an empty name.
func splitHost(value string) (name, port string) {
	value = strings.ToLower(strings.TrimSpace(value))
	if value == "" || strings.ContainsAny(value, " \t/@?#\\") {
		return "", ""
	}
	if host, hostPort, err := net.SplitHostPort(value); err == nil {
		return host, hostPort
	}
	if strings.HasPrefix(value, "[") && strings.HasSuffix(value, "]") {
		return value[1 : len(value)-1], ""
	}
	if strings.Contains(value, ":") {
		return "", ""
	}
	return value, ""
}

// forwardedByProxy names the first header that only a proxy sets, or nothing.
func forwardedByProxy(header http.Header) string {
	for name := range header {
		lower := strings.ToLower(name)
		if lower == "forwarded" || lower == "x-real-ip" || strings.HasPrefix(lower, "x-forwarded-") || strings.HasPrefix(lower, "tailscale-") {
			return name
		}
	}
	return ""
}

// readAllowed is the rule for what CrossOriginProtection lets through unchecked: every API read, event stream and
// WebSocket. A browser says where a request comes from, and a caller that is no browser says nothing.
func (rules OriginRules) readAllowed(r *http.Request) bool {
	socket := isWebSocket(r)
	if !socket && !isAPIPath(r.URL.Path) {
		return true
	}
	return sameOriginRead(r, socket, rules.Scheme)
}

// sameOriginRead reports whether a read comes from the listener's own origin: Sec-Fetch-Site, when present, is
// same-origin or none, and Origin, when present, is one of the schemes with the request's Host. A WebSocket must carry
// Origin, because a browser always sends it there.
func sameOriginRead(r *http.Request, needsOrigin bool, schemes ...string) bool {
	if site := strings.ToLower(strings.TrimSpace(r.Header.Get("Sec-Fetch-Site"))); site != "" && site != "same-origin" && site != "none" {
		return false
	}
	origins := r.Header.Values("Origin")
	if len(origins) == 0 {
		return !needsOrigin
	}
	if len(origins) != 1 || r.Host == "" {
		return false
	}
	for _, scheme := range schemes {
		if strings.EqualFold(origins[0], scheme+"://"+r.Host) {
			return true
		}
	}
	return false
}

func isWebSocket(r *http.Request) bool {
	return strings.EqualFold(strings.TrimSpace(r.Header.Get("Upgrade")), "websocket")
}

// websocketOriginAllowed is the terminal's own check of its upgrade. Behind a proxy that ends TLS the browser's origin
// is https, so a server with sign-in takes both schemes. A remote request came through Tailscale serve, which ends TLS.
func websocketOriginAllowed(r *http.Request, signIn bool) bool {
	if remote.Is(r.Context()) {
		return sameOriginRead(r, true, "https")
	}
	if signIn {
		return sameOriginRead(r, true, "http", "https")
	}
	return sameOriginRead(r, true, "http")
}
