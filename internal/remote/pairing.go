package remote

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"net/netip"
	"sync"
	"time"
)

const (
	// PairingLifetime is how long a pairing stays open.
	PairingLifetime = 5 * time.Minute
	// pairingWrongLimit is the number of wrong codes that cancels the open pairing.
	pairingWrongLimit = 5
	// pairingTriesPerMinute is how many codes one source address may send in a minute.
	pairingTriesPerMinute = 5
	secretBytes           = 32
)

var (
	// ErrPairingRefused answers every code that opens no session: wrong, used, expired, or sent with no pairing open.
	// One answer for all of them tells a guesser nothing.
	ErrPairingRefused = errors.New("the pairing code is not valid: start a new pairing in Settings at the machine")
	// ErrTooManyTries answers a source address that sent too many codes.
	ErrTooManyTries = errors.New("too many pairing tries: wait a minute, then start a new pairing")
)

// Pairings holds the one open pairing. A pairing is one single-use code that lets one browser open a remote session.
// Only its SHA-256 digest is kept, and only in memory, so a restart ends it.
type Pairings struct {
	mu   sync.Mutex
	now  func() time.Time
	open *pairing
	// tries holds the times of the codes each source address sent in the last minute.
	tries  map[netip.Addr][]time.Time
	record func(operation, message string)
}

type pairing struct {
	digest  [sha256.Size]byte
	expires time.Time
	wrong   int
}

// NewPairings makes the pairings. record writes one audit event, and it never gets a code.
func NewPairings(now func() time.Time, record func(operation, message string)) *Pairings {
	if record == nil {
		record = func(string, string) {}
	}
	return &Pairings{now: now, tries: map[netip.Addr][]time.Time{}, record: record}
}

// newSecret returns 32 random bytes as text for a URL fragment or a cookie, and their digest.
func newSecret() (string, [sha256.Size]byte, error) {
	raw := make([]byte, secretBytes)
	if _, err := rand.Read(raw); err != nil {
		return "", [sha256.Size]byte{}, err
	}
	text := base64.RawURLEncoding.EncodeToString(raw)
	return text, sha256.Sum256([]byte(text)), nil
}

// Create opens a pairing and returns its code. An earlier open pairing ends: one is open at a time.
func (p *Pairings) Create() (code string, expires time.Time, err error) {
	code, digest, err := newSecret()
	if err != nil {
		return "", time.Time{}, err
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.open != nil {
		p.record(AuditPairingExpired, "A new pairing replaced the open one")
	}
	expires = p.now().Add(PairingLifetime)
	p.open = &pairing{digest: digest, expires: expires}
	p.record(AuditPairingCreated, "A pairing was created at the machine")
	return code, expires, nil
}

// Open reports when the open pairing ends, if one is open.
func (p *Pairings) Open() (time.Time, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.sweep()
	if p.open == nil {
		return time.Time{}, false
	}
	return p.open.expires, true
}

// Sweep ends the open pairing when its time is over.
func (p *Pairings) Sweep() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.sweep()
}

func (p *Pairings) sweep() {
	if p.open != nil && !p.now().Before(p.open.expires) {
		p.open = nil
		p.record(AuditPairingExpired, "The pairing expired unused")
	}
}

// Redeem takes a code from a source address. It returns nil once for the open pairing's code, and the pairing is then
// used. The comparison is in constant time. Five wrong codes cancel the open pairing.
func (p *Pairings) Redeem(code string, source netip.Addr) error {
	presented := sha256.Sum256([]byte(code))
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.allow(source) {
		p.record(AuditPairingFailed, "A pairing try from "+source.String()+" was refused: too many tries")
		return ErrTooManyTries
	}
	p.sweep()
	if p.open == nil {
		p.record(AuditPairingFailed, "A pairing try from "+source.String()+" found no open pairing")
		return ErrPairingRefused
	}
	if subtle.ConstantTimeCompare(presented[:], p.open.digest[:]) != 1 {
		p.open.wrong++
		if p.open.wrong >= pairingWrongLimit {
			p.open = nil
			p.record(AuditPairingFailed, "A wrong code from "+source.String()+" cancelled the pairing")
			return ErrPairingRefused
		}
		p.record(AuditPairingFailed, "A wrong code came from "+source.String())
		return ErrPairingRefused
	}
	p.open = nil
	return nil
}

// allow counts one try of a source address and reports whether it is within the limit.
func (p *Pairings) allow(source netip.Addr) bool {
	now := p.now()
	recent := p.tries[source][:0]
	for _, at := range p.tries[source] {
		if now.Sub(at) < time.Minute {
			recent = append(recent, at)
		}
	}
	if len(recent) >= pairingTriesPerMinute {
		p.tries[source] = recent
		return false
	}
	p.tries[source] = append(recent, now)
	// Addresses that stopped trying are forgotten, so the map stays small.
	for address, times := range p.tries {
		if len(times) == 0 || now.Sub(times[len(times)-1]) >= time.Minute {
			delete(p.tries, address)
		}
	}
	return true
}
