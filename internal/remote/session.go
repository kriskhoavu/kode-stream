package remote

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/netip"
	"strings"
	"sync"
	"time"
)

const (
	// SessionCookie is the cookie of a remote session. The __Host- prefix binds it to the machine's name: a browser
	// takes it only with Secure, Path=/ and no Domain.
	SessionCookie = "__Host-ks_remote"
	// SessionIdleLimit ends a remote session nobody used.
	SessionIdleLimit = 7 * 24 * time.Hour
	// SessionTotalLimit ends a remote session however much it is used.
	SessionTotalLimit = 30 * 24 * time.Hour
	// deviceCacheLifetime is how long the device behind a source address is remembered.
	deviceCacheLifetime = 5 * time.Minute
	// touchInterval keeps a busy session from writing its last use on every request.
	touchInterval = time.Minute
)

// The audit operations of pairing and remote sessions.
const (
	AuditPairingCreated  = "remote.pairing.created"
	AuditPairingRedeemed = "remote.pairing.redeemed"
	AuditPairingFailed   = "remote.pairing.failed"
	AuditPairingExpired  = "remote.pairing.expired"
	AuditSessionEnded    = "remote.session.ended"
)

// ErrNoSession answers gate 4 for every cookie that is no valid remote session of this login and this device.
var ErrNoSession = errors.New("this browser is not paired")

// Session is one paired browser. It holds no code and no cookie value: the digest is what a cookie is checked against.
type Session struct {
	// ID names the session in lists and in the audit. It opens nothing.
	ID string `json:"id"`
	// Digest is the SHA-256 digest of the cookie value, in hex.
	Digest     string    `json:"-"`
	Login      string    `json:"login"`
	DeviceID   string    `json:"deviceId"`
	DeviceName string    `json:"deviceName"`
	CreatedAt  time.Time `json:"createdAt"`
	LastSeenAt time.Time `json:"lastSeenAt"`
}

// Store keeps the remote sessions.
type Store interface {
	InsertRemoteSession(ctx context.Context, session Session) error
	RemoteSessionByDigest(ctx context.Context, digest string) (Session, bool, error)
	TouchRemoteSession(ctx context.Context, id string, at time.Time) error
	DeleteRemoteSession(ctx context.Context, id string) (bool, error)
	DeleteRemoteSessions(ctx context.Context) (int, error)
	RemoteSessions(ctx context.Context) ([]Session, error)
}

// Device is the Tailscale device behind a source address.
type Device struct {
	ID    string
	Name  string
	Login string
	// Tagged says the device belongs to a tag, not to a person.
	Tagged bool
}

// Whois asks Tailscale which device holds a source address.
type Whois func(ctx context.Context, source netip.Addr) (Device, error)

// Sessions pairs browsers and checks their sessions. It is gate 4.
type Sessions struct {
	store    Store
	pairings *Pairings
	whois    Whois
	now      func() time.Time
	record   func(operation, message string)

	mu      sync.Mutex
	devices map[netip.Addr]cachedDevice
	// held are the connections of the running requests, by session, so a session's end closes them.
	held map[string]map[*hold]struct{}
}

type cachedDevice struct {
	device Device
	at     time.Time
}

func NewSessions(store Store, pairings *Pairings, whois Whois, now func() time.Time, record func(operation, message string)) *Sessions {
	if record == nil {
		record = func(string, string) {}
	}
	return &Sessions{store: store, pairings: pairings, whois: whois, now: now, record: record, devices: map[netip.Addr]cachedDevice{}, held: map[string]map[*hold]struct{}{}}
}

// Pair redeems a pairing code for the browser of this identity and returns the cookie value of its new session.
// Tailscale is asked again who holds the source address: the login must be the one serve named, and the device must
// belong to a person. A code is used even when that check fails.
func (s *Sessions) Pair(ctx context.Context, code string, identity Identity) (string, Session, error) {
	if err := s.pairings.Redeem(code, identity.Source); err != nil {
		return "", Session{}, err
	}
	device, err := s.whois(ctx, identity.Source)
	if err != nil {
		s.record(AuditPairingFailed, "Tailscale did not name the device at "+identity.Source.String())
		return "", Session{}, ErrPairingRefused
	}
	if device.Tagged || device.ID == "" || !strings.EqualFold(device.Login, identity.Login) {
		s.record(AuditPairingFailed, "The device at "+identity.Source.String()+" is tagged or belongs to another login")
		return "", Session{}, ErrPairingRefused
	}
	value, digest, err := newSecret()
	if err != nil {
		return "", Session{}, err
	}
	id := make([]byte, 8)
	if _, err := rand.Read(id); err != nil {
		return "", Session{}, err
	}
	now := s.now().UTC()
	session := Session{ID: hex.EncodeToString(id), Digest: hex.EncodeToString(digest[:]), Login: identity.Login, DeviceID: device.ID, DeviceName: device.Name, CreatedAt: now, LastSeenAt: now}
	if err := s.store.InsertRemoteSession(ctx, session); err != nil {
		return "", Session{}, err
	}
	s.remember(identity.Source, device)
	s.record(AuditPairingRedeemed, "The device "+device.Name+" of "+identity.Login+" paired as session "+session.ID)
	return value, session, nil
}

// Authenticate is gate 4. A cookie value is a session only for the login serve named and for the device Tailscale
// says holds the source address, and only inside both time limits. A cookie that is no such session is ErrNoSession.
// A store or a Tailscale that gave no answer is ErrSessionUnchecked. Both refuse the request.
func (s *Sessions) Authenticate(ctx context.Context, value string, identity Identity) (Session, error) {
	if value == "" || identity.Login == "" {
		return Session{}, ErrNoSession
	}
	digest := sha256.Sum256([]byte(value))
	session, found, err := s.store.RemoteSessionByDigest(ctx, hex.EncodeToString(digest[:]))
	if err != nil {
		return Session{}, ErrSessionUnchecked
	}
	if !found {
		return Session{}, ErrNoSession
	}
	now := s.now()
	if !live(session, now) {
		s.expire(ctx, session)
		return Session{}, ErrNoSession
	}
	if !strings.EqualFold(session.Login, identity.Login) {
		return Session{}, ErrNoSession
	}
	device, err := s.device(ctx, identity.Source)
	if err != nil {
		return Session{}, ErrSessionUnchecked
	}
	if device.Tagged || device.ID != session.DeviceID || !strings.EqualFold(device.Login, identity.Login) {
		return Session{}, ErrNoSession
	}
	if now.Sub(session.LastSeenAt) >= touchInterval {
		if err := s.store.TouchRemoteSession(ctx, session.ID, now.UTC()); err == nil {
			session.LastSeenAt = now.UTC()
		}
	}
	return session, nil
}

// Paired reports whether a device holds a remote session of a login that is inside both time limits.
func (s *Sessions) Paired(ctx context.Context, deviceID, login string) bool {
	if deviceID == "" {
		return false
	}
	sessions, err := s.store.RemoteSessions(ctx)
	if err != nil {
		return false
	}
	now := s.now()
	for _, session := range sessions {
		if session.DeviceID == deviceID && strings.EqualFold(session.Login, login) && live(session, now) {
			return true
		}
	}
	return false
}

// Device names the device behind a source address for the list of attempts, through the same cache as gate 4.
func (s *Sessions) Device(ctx context.Context, source netip.Addr) (Device, error) {
	return s.device(ctx, source)
}

// device returns the device behind a source address, from Tailscale or from the last five minutes.
func (s *Sessions) device(ctx context.Context, source netip.Addr) (Device, error) {
	s.mu.Lock()
	cached, ok := s.devices[source]
	s.mu.Unlock()
	if ok && s.now().Sub(cached.at) < deviceCacheLifetime {
		return cached.device, nil
	}
	device, err := s.whois(ctx, source)
	if err != nil {
		return Device{}, err
	}
	s.remember(source, device)
	return device, nil
}

func (s *Sessions) remember(source netip.Addr, device Device) {
	now := s.now()
	s.mu.Lock()
	defer s.mu.Unlock()
	for address, cached := range s.devices {
		if now.Sub(cached.at) >= deviceCacheLifetime {
			delete(s.devices, address)
		}
	}
	s.devices[source] = cachedDevice{device: device, at: now}
}

// List returns the remote sessions, newest first.
func (s *Sessions) List(ctx context.Context) ([]Session, error) {
	return s.store.RemoteSessions(ctx)
}

// End ends one session and closes the connections its requests still use, but the one this request arrived on. by says
// who ended it, for the audit.
func (s *Sessions) End(ctx context.Context, id, by string) (bool, error) {
	removed, err := s.store.DeleteRemoteSession(ctx, id)
	if err != nil {
		return false, err
	}
	if removed {
		s.record(AuditSessionEnded, "Session "+id+" was ended "+by)
	}
	s.cut(id, connectionOf(ctx))
	return removed, nil
}

// EndAll ends every session and closes the connections their requests still use.
func (s *Sessions) EndAll(ctx context.Context) (int, error) {
	count, err := s.store.DeleteRemoteSessions(ctx)
	if err != nil {
		return 0, err
	}
	if count > 0 {
		s.record(AuditSessionEnded, "Every remote session was ended at the machine")
	}
	s.cutAll()
	return count, nil
}

// ErrSessionUnchecked answers gate 4 when the store or Tailscale gave no answer. The request is refused like any
// other, but nothing says the session is over, so the browser keeps its cookie.
var ErrSessionUnchecked = errors.New("the remote session could not be checked")

// live reports whether a session is inside both time limits.
func live(session Session, now time.Time) bool {
	return now.Sub(session.LastSeenAt) < SessionIdleLimit && now.Sub(session.CreatedAt) < SessionTotalLimit
}

// expire ends a session that reached a time limit, with the connections its requests still use.
func (s *Sessions) expire(ctx context.Context, session Session) {
	if removed, _ := s.store.DeleteRemoteSession(ctx, session.ID); removed {
		s.record(AuditSessionEnded, "Session "+session.ID+" of "+session.DeviceName+" reached its time limit")
	}
	s.cut(session.ID, nil)
}

// Sweep ends every session past a time limit. Without it such a session would wait for its cookie to come back, and
// a terminal it left open would stay open.
func (s *Sessions) Sweep(ctx context.Context) {
	sessions, err := s.store.RemoteSessions(ctx)
	if err != nil {
		return
	}
	now := s.now()
	for _, session := range sessions {
		if !live(session, now) {
			s.expire(ctx, session)
		}
	}
}
