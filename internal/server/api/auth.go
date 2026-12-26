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
	"kode-stream/internal/remote"
	"kode-stream/internal/system"
)

const (
	authSessionCookie = "kode_stream_session"
	csrfHeader        = "X-CSRF-Token"
)

type authSession struct {
	User      models.User `json:"user"`
	CSRFToken string      `json:"csrfToken"`
	ExpiresAt time.Time   `json:"expiresAt"`
}

type authSessionContextKey struct{}

// The gate on every protected route, with and without sign-in: the route's capability must be on for this person on
// this server, and in a hosted workspace it must be one a hosted workspace takes.
func (a *authController) authMiddleware(policy routePolicy) gin.HandlerFunc {
	return func(c *gin.Context) {
		role := models.RoleAdmin
		if a.runtimeConfig.SignIn() {
			session, ok := a.readAuthSession(c.Request)
			if !ok {
				ginJSON(c, http.StatusUnauthorized, map[string]string{"error": "sign-in is required", "code": "unauthorized"})
				c.Abort()
				return
			}
			role = session.User.Role
			c.Request = c.Request.WithContext(context.WithValue(c.Request.Context(), authSessionContextKey{}, session))
		}
		granted := a.runtimeConfig.Capabilities(role)
		// Gate 5. The request is remote because of the listener it arrived on, so no header changes what it may do. A paired
		// browser is the owner, so past the local-only routes it holds what a local request holds.
		if remote.Is(c.Request.Context()) {
			if policy.localOnly {
				refuseRemote(c.Writer, a.remoteRefusals)
				c.Abort()
				return
			}
		}
		for _, needed := range []models.Capability{policy.capability, policy.also} {
			if needed != "" && !granted[needed] {
				ginJSON(c, http.StatusForbidden, map[string]string{"error": string(needed) + " is off for you on this server", "code": "forbidden"})
				c.Abort()
				return
			}
		}
		if !system.Hosted(granted)[policy.capability] && a.hostedRouteWorkspace(c) {
			ginJSON(c, http.StatusForbidden, map[string]string{"error": "a hosted workspace takes no " + string(policy.capability) + " action", "code": "forbidden"})
			c.Abort()
			return
		}
		c.Next()
	}
}

// hostedRouteWorkspace reports whether the route acts on a hosted workspace, named in its path or through an item.
func (a *authController) hostedRouteWorkspace(c *gin.Context) bool {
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

func (a *authController) hostedWorkspace(id string) bool {
	if a.workspaces == nil {
		return false
	}
	workspace, found, err := a.workspaces.Get(strings.TrimSpace(id))
	return err == nil && found && workspace.AccessMode == models.WorkspaceAccessModeHosted
}

func (a *authController) authLogin(w http.ResponseWriter, r *http.Request) {
	if a.runtimeConfig.AuthMode == "oauth2_proxy" {
		writeError(w, http.StatusUnauthorized, "login is handled by oauth2-proxy")
		return
	}
	writeError(w, http.StatusUnauthorized, "sign-in is unavailable")
}

func (a *authController) authCallback(w http.ResponseWriter, r *http.Request) {
	session, ok := a.sessionFromTrustedHeaders(r)
	if !ok {
		writeError(w, http.StatusUnauthorized, "identity headers are required")
		return
	}
	a.writeAuthSession(w, session)
	writeJSON(w, http.StatusOK, map[string]any{"user": session.User, "csrfToken": session.CSRFToken})
}

func (a *authController) authLogout(w http.ResponseWriter, r *http.Request) {
	if a.runtimeConfig.AuthMode == "oauth2_proxy" {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "logoutUrl": "/oauth2/sign_out"})
		return
	}
	session, ok := a.readAuthSession(r)
	if !ok || r.Header.Get(csrfHeader) != session.CSRFToken {
		writeError(w, http.StatusForbidden, "CSRF token is required")
		return
	}
	http.SetCookie(w, &http.Cookie{Name: authSessionCookie, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, SameSite: http.SameSiteLaxMode})
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// The identity comes from the two headers the proxy sets itself and signs. A header a browser or an agent can send,
// such as a role, decides nothing.
func (a *authController) sessionFromTrustedHeaders(r *http.Request) (authSession, bool) {
	if a.runtimeConfig.AuthMode != "oauth2_proxy" || !a.requestFromTrustedProxy(r) || !proxySigned(r, a.runtimeConfig.ProxySignatureKey) {
		return authSession{}, false
	}
	subject := firstHeader(r, "X-Forwarded-User")
	email := firstHeader(r, "X-Forwarded-Email")
	if subject == "" {
		subject = email
	}
	if subject == "" {
		return authSession{}, false
	}
	listed := func(users []string) bool {
		return (email != "" && slices.Contains(users, email)) || slices.Contains(users, subject)
	}
	role := models.RoleViewer
	switch {
	case listed(a.runtimeConfig.AdminUsers):
		role = models.RoleAdmin
	case listed(a.runtimeConfig.EditorUsers):
		role = models.RoleEditor
	}
	user := models.User{
		ID:      stableUserID(subject),
		Email:   email,
		Name:    firstHeader(r, "X-Forwarded-Preferred-Username"),
		Role:    role,
		Subject: subject,
	}
	return authSession{User: user, CSRFToken: stableUserID(subject + ":csrf"), ExpiresAt: time.Now().UTC().Add(12 * time.Hour)}, true
}

func (a *authController) requestFromTrustedProxy(r *http.Request) bool {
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

func (a *authController) writeAuthSession(w http.ResponseWriter, session authSession) {
	value := a.signAuthSession(session)
	http.SetCookie(w, &http.Cookie{Name: authSessionCookie, Value: value, Path: "/", Expires: session.ExpiresAt, HttpOnly: true, SameSite: http.SameSiteLaxMode})
}

func (a *authController) readAuthSession(r *http.Request) (authSession, bool) {
	if session, ok := a.sessionFromTrustedHeaders(r); ok {
		return session, true
	}
	cookie, err := r.Cookie(authSessionCookie)
	if err != nil {
		return authSession{}, false
	}
	return a.verifyAuthSession(cookie.Value)
}

func (a *authController) signAuthSession(session authSession) string {
	data, _ := json.Marshal(session)
	payload := base64.RawURLEncoding.EncodeToString(data)
	mac := hmac.New(sha256.New, []byte(a.runtimeConfig.CookieSecret))
	mac.Write([]byte(payload))
	signature := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return payload + "." + signature
}

func (a *authController) verifyAuthSession(value string) (authSession, bool) {
	payload, signature, ok := strings.Cut(value, ".")
	if !ok || payload == "" || signature == "" || a.runtimeConfig.CookieSecret == "" {
		return authSession{}, false
	}
	mac := hmac.New(sha256.New, []byte(a.runtimeConfig.CookieSecret))
	mac.Write([]byte(payload))
	expected := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	if !hmac.Equal([]byte(signature), []byte(expected)) {
		return authSession{}, false
	}
	data, err := base64.RawURLEncoding.DecodeString(payload)
	if err != nil {
		return authSession{}, false
	}
	var session authSession
	if err := json.Unmarshal(data, &session); err != nil || time.Now().UTC().After(session.ExpiresAt) {
		return authSession{}, false
	}
	return session, true
}

func authSessionFromContext(ctx context.Context) (authSession, bool) {
	session, ok := ctx.Value(authSessionContextKey{}).(authSession)
	return session, ok
}

func stableUserID(input string) string {
	sum := sha256.Sum256([]byte(input))
	return base64.RawURLEncoding.EncodeToString(sum[:])[:22]
}

func isMutatingMethod(method string) bool {
	return method != http.MethodGet && method != http.MethodHead && method != http.MethodOptions
}
