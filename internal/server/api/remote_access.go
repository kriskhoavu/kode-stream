package api

import (
	"errors"
	"net/http"

	"kode-stream/internal/remote"
)

// RemoteAccess is what stands in front of the server on the remote listener, the loopback port only Tailscale serve
// forwards to. Every request it lets through is marked as remote, and no header can take the mark off.
type RemoteAccess struct {
	// Gates holds the machine's MagicDNS name and the allowed logins.
	Gates remote.Gates
	// Refusals counts the refused requests by gate.
	Refusals *remote.Refusals
	// Sessions is gate 4. Without it no API route but the health check answers.
	Sessions *remote.Sessions
	// Attempts lists, for the machine, who was refused at gate 3 or gate 4.
	Attempts *remote.Attempts
}

const remoteTransport = "max-age=31536000"

// remoteOriginRules are the origin rules behind gate 1: the browser sees the machine's MagicDNS name over HTTPS.
func (a *RemoteAccess) remoteOriginRules() OriginRules {
	return OriginRules{Hosts: []string{a.Gates.Host}, Scheme: "https", Transport: remoteTransport}
}

// Handler runs the gates in order in front of next. Gates 1 to 3 answer 403. After them the app's own pages,
// /api/health and the pairing route are served. Every other API route needs gate 4, a remote session of this login
// and this device. It answers 401 without one, and 503 when the session could not be checked. Gate 5 is the route
// policy behind next.
func (a *RemoteAccess) Handler(next http.Handler) http.Handler {
	rules := a.remoteOriginRules()
	writes := http.NewCrossOriginProtection()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r = r.WithContext(remote.WithMark(r.Context()))
		rules.setResponseHeaders(w, r)
		gate, identity := a.Gates.Check(remote.Request{Host: r.Host, Header: r.Header.Values})
		if gate != remote.GatePassed {
			// Gates 1 and 2 passed, so serve forwarded this request for a login the owner did not allow.
			if gate == remote.GateLogin {
				if source, login, ok := remote.Caller(remote.Request{Host: r.Host, Header: r.Header.Values}); ok {
					a.Attempts.Note(r.Context(), source, login, remote.ReasonLogin)
				}
			}
			a.refuse(w, gate, http.StatusForbidden, "remote access refused this request", "forbidden")
			return
		}
		if rule, message := rules.originRefusal(writes, r); rule != "" {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": message, "code": "forbidden"})
			return
		}
		ctx := remote.WithIdentity(r.Context(), identity)
		if needsRemoteSession(r) {
			session, release, err := a.session(r, identity)
			if errors.Is(err, remote.ErrSessionUnchecked) {
				// Nothing says the session is over or the device unknown, so the cookie stays and no attempt is listed.
				a.refuse(w, remote.GateSession, http.StatusServiceUnavailable, "remote access could not check this browser's session: try again", "unavailable")
				return
			}
			if err != nil {
				clearRemoteSessionCookie(w)
				a.Attempts.Note(r.Context(), identity.Source, identity.Login, remote.ReasonSession)
				a.refuse(w, remote.GateSession, http.StatusUnauthorized, "this browser is not paired: start a pairing in Settings at the machine", remotePairingRequired)
				return
			}
			// The session holds the request's connection while the request runs, so the session's end closes it.
			defer release()
			ctx = remote.WithSession(r.Context(), identity, session)
		}
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// remotePairingRequired is the code of gate 4's answer. The app shows how to pair when it reads it.
const remotePairingRequired = "remote_pairing_required"

// needsRemoteSession reports whether a request must pass gate 4: every API route but the health check and the route
// that redeems a pairing code.
func needsRemoteSession(r *http.Request) bool {
	if !isAPIPath(r.URL.Path) || r.URL.Path == "/api/health" {
		return false
	}
	return !(r.Method == http.MethodPost && r.URL.Path == "/api/remote/pair")
}

// session is gate 4. Exactly one session cookie must arrive. The session then holds the request's connection until
// release is called.
func (a *RemoteAccess) session(r *http.Request, identity remote.Identity) (session remote.Session, release func(), err error) {
	if a.Sessions == nil {
		return remote.Session{}, nil, remote.ErrNoSession
	}
	cookies := r.CookiesNamed(remote.SessionCookie)
	if len(cookies) != 1 {
		return remote.Session{}, nil, remote.ErrNoSession
	}
	session, err = a.Sessions.Authenticate(r.Context(), cookies[0].Value, identity)
	if err != nil {
		return remote.Session{}, nil, err
	}
	release, err = a.Sessions.Hold(r.Context(), session)
	if err != nil {
		return remote.Session{}, nil, err
	}
	return session, release, nil
}

func (a *RemoteAccess) refuse(w http.ResponseWriter, gate remote.Gate, status int, message, code string) {
	a.Refusals.Add(gate)
	writeJSON(w, status, map[string]string{"error": message, "code": code})
}

// refuseRemote answers 403 to a remote request. A route that only this machine's own processes or a token holder
// calls takes it.
func refuseRemote(w http.ResponseWriter, refusals *remote.Refusals) {
	refusals.Add(remote.GatePolicy)
	writeJSON(w, http.StatusForbidden, map[string]string{"error": "this route answers the machine only, not a remote session", "code": "forbidden"})
}
