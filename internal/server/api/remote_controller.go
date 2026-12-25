package api

import (
	"errors"
	"net/http"
	"time"

	"kode-stream/internal/remote"
	"kode-stream/internal/system"
)

const maxPairBodyBytes = 1024

// RemoteServices is what remote access gives the API: where it answers, the open pairing, the remote sessions, the
// refused attempts to connect and when the owner last had something to look at. Without them the server has no remote
// access, and the remote routes say so.
type RemoteServices struct {
	State    *remote.State
	Pairings *remote.Pairings
	Sessions *remote.Sessions
	Attempts *remote.Attempts
	Activity *remote.Activity
}

// remoteController serves the remote access routes. A pairing starts only on the local listener, and a code is
// redeemed only on the remote one.
type remoteController struct {
	runtimeConfig system.RuntimeConfig
	services      *RemoteServices
}

func (a *remoteController) available() bool {
	return a.services != nil && a.services.State != nil && a.services.Pairings != nil && a.services.Sessions != nil
}

type remoteAccessView struct {
	// Enabled says the server has a login in KS_TAILSCALE_USERS, so it opens remote access at start.
	Enabled bool `json:"enabled"`
	remote.Snapshot
	Logins []string `json:"logins"`
	// PairingExpiresAt is set while a pairing is open.
	PairingExpiresAt *time.Time `json:"pairingExpiresAt,omitempty"`
	// Attempts are the devices that tried to connect and were refused, the newest first.
	Attempts []remote.Attempt `json:"attempts"`
}

func (a *remoteController) access(w http.ResponseWriter, _ *http.Request) {
	view := remoteAccessView{Enabled: a.runtimeConfig.RemoteAccess(), Logins: a.runtimeConfig.TailscaleUsers, Attempts: []remote.Attempt{}}
	if view.Logins == nil {
		view.Logins = []string{}
	}
	if a.available() {
		view.Snapshot = a.services.State.Snapshot()
		if expires, open := a.services.Pairings.Open(); open {
			view.PairingExpiresAt = &expires
		}
		view.Attempts = a.services.Attempts.List()
	}
	writeJSON(w, http.StatusOK, view)
}

// atTheMachine refuses a change on a server people sign in to. Remote access exists only on a server nobody signs in
// to, where the local listener is the machine's own browser.
func (a *remoteController) atTheMachine(w http.ResponseWriter) bool {
	if a.runtimeConfig.SignIn() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "remote access is managed on a server nobody signs in to", "code": "forbidden"})
		return false
	}
	return true
}

func (a *remoteController) createPairing(w http.ResponseWriter, _ *http.Request) {
	if !a.atTheMachine(w) {
		return
	}
	if !a.available() {
		writeError(w, http.StatusConflict, "remote access is off: name the allowed Tailscale logins in KS_TAILSCALE_USERS, then restart Kode Stream")
		return
	}
	state := a.services.State.Snapshot()
	if !state.On {
		writeError(w, http.StatusConflict, "the remote listener is closed: restart Kode Stream to open it again")
		return
	}
	code, expires, err := a.services.Pairings.Create()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "cannot create a pairing")
		return
	}
	// The code rides in the fragment, which a browser sends to no server and no log receives.
	writeJSON(w, http.StatusCreated, map[string]any{"url": state.URL + "/#pair=" + code, "expiresAt": expires})
}

func (a *remoteController) sessions(w http.ResponseWriter, r *http.Request) {
	if !a.available() {
		writeJSON(w, http.StatusOK, []remote.Session{})
		return
	}
	sessions, err := a.services.Sessions.List(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "cannot list the remote sessions")
		return
	}
	writeJSON(w, http.StatusOK, sessions)
}

func (a *remoteController) endSession(w http.ResponseWriter, r *http.Request) {
	if !a.atTheMachine(w) {
		return
	}
	if !a.available() {
		writeError(w, http.StatusNotFound, "remote session not found")
		return
	}
	removed, err := a.services.Sessions.End(r.Context(), r.PathValue("id"), "at the machine")
	switch {
	case err != nil:
		writeError(w, http.StatusInternalServerError, "cannot end the remote session")
	case !removed:
		writeError(w, http.StatusNotFound, "remote session not found")
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

func (a *remoteController) endSessions(w http.ResponseWriter, r *http.Request) {
	if !a.atTheMachine(w) {
		return
	}
	if a.available() {
		if _, err := a.services.Sessions.EndAll(r.Context()); err != nil {
			writeError(w, http.StatusInternalServerError, "cannot end the remote sessions")
			return
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

// clearAttempts empties the list of refused attempts, once the owner has read it.
func (a *remoteController) clearAttempts(w http.ResponseWriter, _ *http.Request) {
	if !a.atTheMachine(w) {
		return
	}
	if a.available() {
		a.services.Attempts.Clear()
	}
	w.WriteHeader(http.StatusNoContent)
}

// pair redeems a pairing code for the browser that sent it. It answers the remote listener only, after gates 1 to 3:
// the code arrives in the body, and the answer sets the session cookie.
func (a *remoteController) pair(w http.ResponseWriter, r *http.Request) {
	identity, isRemote := remote.IdentityOf(r.Context())
	if !isRemote || !a.available() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "a browser pairs through remote access only", "code": "forbidden"})
		return
	}
	var input struct {
		Code string `json:"code"`
	}
	if !decodeLimitedJSON(w, r, &input, maxPairBodyBytes, true) {
		return
	}
	value, session, err := a.services.Sessions.Pair(r.Context(), input.Code, identity)
	switch {
	case errors.Is(err, remote.ErrTooManyTries):
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": err.Error(), "code": "too_many_tries"})
	case errors.Is(err, remote.ErrPairingRefused):
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error(), "code": "pairing_refused"})
	case err != nil:
		writeError(w, http.StatusInternalServerError, "cannot pair this browser")
	default:
		// A new paired browser is something the owner should see at the machine.
		a.services.Activity.Mark(time.Now())
		// The device is the owner's now, so what it tried before it paired leaves the list.
		a.services.Attempts.Forget(identity.Source)
		setRemoteSessionCookie(w, value)
		writeJSON(w, http.StatusOK, map[string]string{"deviceName": session.DeviceName, "login": session.Login})
	}
}

// endOwnSession ends the session of the browser that asks, and tells it to drop what it keeps for this site.
func (a *remoteController) endOwnSession(w http.ResponseWriter, r *http.Request) {
	session, ok := remote.SessionOf(r.Context())
	if !ok || !a.available() {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "only a remote session ends itself here", "code": "forbidden"})
		return
	}
	if _, err := a.services.Sessions.End(r.Context(), session.ID, "from its own browser"); err != nil {
		writeError(w, http.StatusInternalServerError, "cannot end the remote session")
		return
	}
	clearRemoteSessionCookie(w)
	w.Header().Set("Clear-Site-Data", `"cookies", "storage"`)
	w.WriteHeader(http.StatusNoContent)
}

// The cookie of a remote session: never readable by a script, never sent on a cross-site request, and bound to the
// machine's own name by its prefix. A browser keeps it no longer than a session may live.
func setRemoteSessionCookie(w http.ResponseWriter, value string) {
	http.SetCookie(w, &http.Cookie{Name: remote.SessionCookie, Value: value, Path: "/", Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: int(remote.SessionTotalLimit / time.Second)})
}

func clearRemoteSessionCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{Name: remote.SessionCookie, Value: "", Path: "/", Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: -1})
}
