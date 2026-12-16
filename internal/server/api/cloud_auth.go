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

// The gate on every protected route, with and without sign-in: the route's capability must be on for this person on
// this server, and in a hosted workspace it must be one a hosted workspace takes.
func (a *cloudController) cloudAuthMiddleware(policy routePolicy) gin.HandlerFunc {
	return func(c *gin.Context) {
		role := models.CloudRoleAdmin
		if a.runtimeConfig.SignIn() {
			session, ok := a.readCloudSession(c.Request)
			if !ok {
				ginJSON(c, http.StatusUnauthorized, map[string]string{"error": "sign-in is required", "code": "unauthorized"})
				c.Abort()
				return
			}
			role = session.User.Role
			c.Request = c.Request.WithContext(context.WithValue(c.Request.Context(), cloudSessionContextKey{}, session))
		}
		if !a.runtimeConfig.Capabilities(role)[policy.capability] {
			ginJSON(c, http.StatusForbidden, map[string]string{"error": string(policy.capability) + " is off for you on this server", "code": "forbidden"})
			c.Abort()
			return
		}
		if !a.runtimeConfig.HostedCapabilities(role)[policy.capability] && a.hostedRouteWorkspace(c) {
			ginJSON(c, http.StatusForbidden, map[string]string{"error": "a hosted workspace takes no " + string(policy.capability) + " action", "code": "forbidden"})
			c.Abort()
			return
		}
		c.Next()
	}
}

// hostedRouteWorkspace reports whether the route acts on a hosted workspace, named in its path or through an item.
func (a *cloudController) hostedRouteWorkspace(c *gin.Context) bool {
	path := c.FullPath()
	switch {
	case strings.HasPrefix(path, "/api/workspaces/:id"):
		return a.hostedWorkspace(c.Param("id"))
	case strings.HasPrefix(path, "/api/knowledge/") && c.Param("workspaceID") != "":
		return a.hostedWorkspace(c.Param("workspaceID"))
	case strings.HasPrefix(path, "/api/items/:id") && a.items != nil:
		item, found, err := a.items.Get(c.Param("id"))
		return err == nil && found && a.hostedWorkspace(item.WorkspaceID)
	}
	return false
}

func (a *cloudController) hostedWorkspace(id string) bool {
	if a.workspaces == nil {
		return false
	}
	workspace, found, err := a.workspaces.Get(strings.TrimSpace(id))
	return err == nil && found && workspace.AccessMode == models.WorkspaceAccessModeHosted
}

func (a *cloudController) cloudLogin(w http.ResponseWriter, r *http.Request) {
	if a.runtimeConfig.AuthMode == "oauth2_proxy" {
		writeError(w, http.StatusUnauthorized, "login is handled by oauth2-proxy")
		return
	}
	writeError(w, http.StatusUnauthorized, "sign-in is unavailable")
}

func (a *cloudController) cloudCallback(w http.ResponseWriter, r *http.Request) {
	session, ok := a.sessionFromTrustedHeaders(r)
	if !ok {
		writeError(w, http.StatusUnauthorized, "identity headers are required")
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

// The identity comes from the two headers the proxy sets itself and signs. A header a browser or an agent can send,
// such as a role, decides nothing.
func (a *cloudController) sessionFromTrustedHeaders(r *http.Request) (cloudSession, bool) {
	if a.runtimeConfig.AuthMode != "oauth2_proxy" || !a.requestFromTrustedProxy(r) || !proxySigned(r, a.runtimeConfig.ProxySignatureKey) {
		return cloudSession{}, false
	}
	subject := firstHeader(r, "X-Forwarded-User")
	email := firstHeader(r, "X-Forwarded-Email")
	if subject == "" {
		subject = email
	}
	if subject == "" {
		return cloudSession{}, false
	}
	listed := func(users []string) bool {
		return (email != "" && slices.Contains(users, email)) || slices.Contains(users, subject)
	}
	role := models.CloudRoleViewer
	switch {
	case listed(a.runtimeConfig.AdminUsers):
		role = models.CloudRoleAdmin
	case listed(a.runtimeConfig.EditorUsers):
		role = models.CloudRoleEditor
	}
	user := models.CloudUser{
		ID:      stableCloudUserID(subject),
		Email:   email,
		Name:    firstHeader(r, "X-Forwarded-Preferred-Username"),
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
