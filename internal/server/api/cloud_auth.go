package api

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net"
	"net/http"
	"net/netip"
	"slices"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"kode-stream/internal/common/models"
)

const (
	cloudSessionCookie = "kode_stream_session"
	csrfHeader         = "X-CSRF-Token"
)

type cloudSession struct {
	User      models.CloudUser `json:"user"`
	CSRFToken string           `json:"csrfToken"`
	ExpiresAt time.Time        `json:"expiresAt"`
}

type cloudSessionContextKey struct{}

func (a *cloudController) cloudAuthMiddleware(policy routePolicy) gin.HandlerFunc {
	return func(c *gin.Context) {
		if a.runtimeConfig.Mode != models.RuntimeModeCloud {
			c.Next()
			return
		}
		session, ok := a.readCloudSession(c.Request)
		if !ok {
			ginJSON(c, http.StatusUnauthorized, map[string]string{"error": "Cloud session is required", "code": "unauthorized"})
			c.Abort()
			return
		}
		if a.runtimeConfig.AuthMode != "oauth2_proxy" && policy.csrf && c.GetHeader(csrfHeader) != session.CSRFToken {
			ginJSON(c, http.StatusForbidden, map[string]string{"error": "CSRF token is required", "code": "forbidden"})
			c.Abort()
			return
		}
		if !roleCanAccess(session.User.Role, policy) {
			ginJSON(c, http.StatusForbidden, map[string]string{"error": "role cannot access this route", "code": "forbidden"})
			c.Abort()
			return
		}
		if cloudHostedExecutionRoute(c.Request.Method, c.FullPath()) {
			ginJSON(c, http.StatusServiceUnavailable, map[string]string{"error": "a Cloud server runs only Headless in its hosted workspaces", "code": "unavailable"})
			c.Abort()
			return
		}
		c.Request = c.Request.WithContext(context.WithValue(c.Request.Context(), cloudSessionContextKey{}, session))
		c.Next()
	}
}

func (a *cloudController) cloudLogin(w http.ResponseWriter, r *http.Request) {
	if a.runtimeConfig.AuthMode == "oauth2_proxy" {
		writeError(w, http.StatusUnauthorized, "login is handled by oauth2-proxy")
		return
	}
	writeError(w, http.StatusUnauthorized, "Cloud login is unavailable")
}

func (a *cloudController) cloudCallback(w http.ResponseWriter, r *http.Request) {
	session, ok := a.sessionFromTrustedHeaders(r)
	if !ok {
		writeError(w, http.StatusUnauthorized, "Cloud identity headers are required")
		return
	}
	a.writeCloudSession(w, session)
	writeJSON(w, http.StatusOK, map[string]any{"user": session.User, "csrfToken": session.CSRFToken})
}

func (a *cloudController) cloudLogout(w http.ResponseWriter, r *http.Request) {
	if a.runtimeConfig.AuthMode == "oauth2_proxy" {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "logoutUrl": "/oauth2/sign_out"})
		return
	}
	session, ok := a.readCloudSession(r)
	if !ok || r.Header.Get(csrfHeader) != session.CSRFToken {
		writeError(w, http.StatusForbidden, "CSRF token is required")
		return
	}
	http.SetCookie(w, &http.Cookie{Name: cloudSessionCookie, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, SameSite: http.SameSiteLaxMode})
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (a *cloudController) sessionFromTrustedHeaders(r *http.Request) (cloudSession, bool) {
	if a.runtimeConfig.AuthMode != "oauth2_proxy" || !a.requestFromTrustedProxy(r) {
		return cloudSession{}, false
	}
	subject := firstHeader(r,
		"X-Kode-Stream-Subject",
		"X-Auth-Request-User",
		"X-Forwarded-User",
		"X-Forwarded-Preferred-Username",
	)
	email := firstHeader(r,
		"X-Kode-Stream-Email",
		"X-Auth-Request-Email",
		"X-Forwarded-Email",
	)
	if subject == "" {
		subject = email
	}
	if subject == "" {
		return cloudSession{}, false
	}
	role := models.CloudRole(strings.TrimSpace(r.Header.Get("X-Kode-Stream-Role")))
	if role != models.CloudRoleAdmin && role != models.CloudRoleEditor && role != models.CloudRoleViewer {
		role = models.CloudRoleViewer
	}
	if slices.Contains(a.runtimeConfig.AdminUsers, email) || slices.Contains(a.runtimeConfig.AdminUsers, subject) {
		role = models.CloudRoleAdmin
	}
	user := models.CloudUser{
		ID:      stableCloudUserID(subject),
		Email:   email,
		Name:    firstHeader(r, "X-Kode-Stream-Name", "X-Auth-Request-Preferred-Username", "X-Forwarded-Preferred-Username"),
		Role:    role,
		Subject: subject,
	}
	return cloudSession{User: user, CSRFToken: stableCloudUserID(subject + ":csrf"), ExpiresAt: time.Now().UTC().Add(12 * time.Hour)}, true
}

func (a *cloudController) requestFromTrustedProxy(r *http.Request) bool {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	address, err := netip.ParseAddr(host)
	if err != nil {
		return false
	}
	for _, raw := range a.runtimeConfig.TrustedProxyCIDRs {
		prefix, err := netip.ParsePrefix(raw)
		if err == nil && prefix.Contains(address) {
			return true
		}
	}
	return false
}

func firstHeader(r *http.Request, names ...string) string {
	for _, name := range names {
		if value := strings.TrimSpace(r.Header.Get(name)); value != "" {
			return value
		}
	}
	return ""
}

func (a *cloudController) writeCloudSession(w http.ResponseWriter, session cloudSession) {
	value := a.signCloudSession(session)
	http.SetCookie(w, &http.Cookie{Name: cloudSessionCookie, Value: value, Path: "/", Expires: session.ExpiresAt, HttpOnly: true, SameSite: http.SameSiteLaxMode})
}

func (a *cloudController) readCloudSession(r *http.Request) (cloudSession, bool) {
	if session, ok := a.sessionFromTrustedHeaders(r); ok {
		return session, true
	}
	cookie, err := r.Cookie(cloudSessionCookie)
	if err != nil {
		return cloudSession{}, false
	}
	return a.verifyCloudSession(cookie.Value)
}

func (a *cloudController) signCloudSession(session cloudSession) string {
	data, _ := json.Marshal(session)
	payload := base64.RawURLEncoding.EncodeToString(data)
	mac := hmac.New(sha256.New, []byte(a.runtimeConfig.CookieSecret))
	mac.Write([]byte(payload))
	signature := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return payload + "." + signature
}

func (a *cloudController) verifyCloudSession(value string) (cloudSession, bool) {
	payload, signature, ok := strings.Cut(value, ".")
	if !ok || payload == "" || signature == "" || a.runtimeConfig.CookieSecret == "" {
		return cloudSession{}, false
	}
	mac := hmac.New(sha256.New, []byte(a.runtimeConfig.CookieSecret))
	mac.Write([]byte(payload))
	expected := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	if !hmac.Equal([]byte(signature), []byte(expected)) {
		return cloudSession{}, false
	}
	data, err := base64.RawURLEncoding.DecodeString(payload)
	if err != nil {
		return cloudSession{}, false
	}
	var session cloudSession
	if err := json.Unmarshal(data, &session); err != nil || time.Now().UTC().After(session.ExpiresAt) {
		return cloudSession{}, false
	}
	return session, true
}

func cloudSessionFromContext(ctx context.Context) (cloudSession, bool) {
	session, ok := ctx.Value(cloudSessionContextKey{}).(cloudSession)
	return session, ok
}

func stableCloudUserID(input string) string {
	sum := sha256.Sum256([]byte(input))
	return base64.RawURLEncoding.EncodeToString(sum[:])[:22]
}

func isMutatingMethod(method string) bool {
	return method != http.MethodGet && method != http.MethodHead && method != http.MethodOptions
}

func roleCanAccess(role models.CloudRole, policy routePolicy) bool {
	return roleCapabilities(role)[policy.capability]
}

// The server enforces these grants on every route; hiding a control in the UI is not the check.
// A Cloud server holds a model credential and a push token, so nobody gets a shell, a session, Git or a file write.
func roleCapabilities(role models.CloudRole) map[models.Capability]bool {
	admin := role == models.CloudRoleAdmin
	editor := admin || role == models.CloudRoleEditor
	return map[models.Capability]bool{
		models.CapabilityRead:                  true,
		models.CapabilityHarness:               editor,
		models.CapabilitySystem:                admin,
		models.CapabilityGit:                   false,
		models.CapabilityWorkspaceRegistration: false,
		models.CapabilityWrite:                 false,
		models.CapabilityTerminal:              false,
		models.CapabilityAI:                    false,
		models.CapabilityRuntime:               false,
		models.CapabilityVerification:          false,
	}
}

func cloudHostedExecutionRoute(method, path string) bool {
	if method == http.MethodGet || method == http.MethodHead || method == http.MethodOptions {
		return false
	}
	// A Cloud server runs the harness itself, in the hosted workspaces it cloned.
	if strings.HasPrefix(path, "/api/harness/") {
		return false
	}
	if strings.Contains(path, "/auth/") {
		return false
	}
	return strings.Contains(path, "/git/") ||
		strings.Contains(path, "/files") ||
		strings.Contains(path, "/ai-sessions") ||
		strings.Contains(path, "/verification-") ||
		strings.Contains(path, "/runtime") ||
		strings.HasSuffix(path, "/scan") ||
		strings.Contains(path, "/harness/") ||
		strings.Contains(path, "/system/")
}
