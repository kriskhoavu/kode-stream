package remote

import (
	"context"
	"fmt"
	"net/netip"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	// AuditDeviceUnknown records a device that tried to connect and is not a paired browser of an allowed login.
	AuditDeviceUnknown = "remote.device.unknown"

	// ReasonLogin is the reason of an attempt that failed gate 3.
	ReasonLogin = "login not allowed"
	// ReasonSession is the reason of an attempt that failed gate 4.
	ReasonSession = "not paired"

	// attemptsKept is how many source addresses the list holds. The one seen longest ago leaves first.
	attemptsKept = 50
	// attemptReportInterval is the least time between two audit rows of one source address.
	attemptReportInterval = time.Hour
	// attemptMarksKept bounds what the server remembers about when it last asked Tailscale and wrote the audit. An
	// address past the bound is listed with no device, and gets no row of its own.
	attemptMarksKept = 1024
	attemptLoginMax  = 128
)

// Attempt is what the machine shows about one source address that tried to connect and was refused.
type Attempt struct {
	Address     string    `json:"address"`
	Login       string    `json:"login"`
	DeviceID    string    `json:"deviceId"`
	DeviceName  string    `json:"deviceName"`
	Reason      string    `json:"reason"`
	FirstSeenAt time.Time `json:"firstSeenAt"`
	LastSeenAt  time.Time `json:"lastSeenAt"`
	Count       int       `json:"count"`
}

// attemptMark is when the server last asked Tailscale about an address and last wrote an audit row for it.
type attemptMark struct {
	lookedUp time.Time
	reported time.Time
	device   Device
}

// Attempts keeps the refused attempts to connect, one entry for each source address, in memory. An attempt is a
// request that Tailscale serve forwarded and that then failed gate 3 or gate 4, from a device that holds no live
// remote session. A flood of requests changes a count:
// it asks Tailscale once in five minutes for an address and writes one audit row an hour for it.
type Attempts struct {
	// Paired reports whether a device holds a live remote session of a login. Such a device is the owner's: a request
	// of another browser on it is no attempt, and the list drops what it held about the device.
	Paired func(ctx context.Context, deviceID, login string) bool

	now      func() time.Time
	device   Whois
	record   func(operation, message string)
	activity *Activity

	mu       sync.Mutex
	entries  map[netip.Addr]*Attempt
	marks    map[netip.Addr]attemptMark
	overflow time.Time
}

// NewAttempts returns an empty list. device names the device behind an address, and record writes the audit row and
// the log line of an attempt.
func NewAttempts(now func() time.Time, device Whois, record func(operation, message string), activity *Activity) *Attempts {
	if record == nil {
		record = func(string, string) {}
	}
	return &Attempts{now: now, device: device, record: record, activity: activity, entries: map[netip.Addr]*Attempt{}, marks: map[netip.Addr]attemptMark{}}
}

// Note records one refused request of a source address. login is what the request's header said.
func (a *Attempts) Note(ctx context.Context, source netip.Addr, login, reason string) {
	if a == nil || !source.IsValid() {
		return
	}
	now := a.now()
	a.mu.Lock()
	a.forget(now)
	mark, known := a.marks[source]
	tracked := known || len(a.marks) < attemptMarksKept
	// The mark is taken before the call, so requests that arrive together ask Tailscale once.
	lookUp := tracked && a.device != nil && (mark.lookedUp.IsZero() || now.Sub(mark.lookedUp) >= deviceCacheLifetime)
	if lookUp {
		mark.lookedUp = now
		a.marks[source] = mark
	}
	a.mu.Unlock()

	var found Device
	if lookUp {
		// A failed lookup leaves the device empty until the next one.
		found, _ = a.device(ctx, source)
	}
	device := mark.device
	if lookUp {
		device = found
	}
	if reason == ReasonSession && device.ID != "" && a.Paired != nil && a.Paired(ctx, device.ID, login) {
		a.mu.Lock()
		defer a.mu.Unlock()
		if tracked {
			mark = a.marks[source]
			mark.device = device
			a.marks[source] = mark
		}
		delete(a.entries, source)
		return
	}

	a.mu.Lock()
	defer a.mu.Unlock()
	if tracked {
		mark = a.marks[source]
		if lookUp {
			mark.device = found
		}
	}
	entry := a.entries[source]
	if entry == nil {
		entry = &Attempt{Address: source.String(), FirstSeenAt: now}
		a.entries[source] = entry
	}
	entry.Login, entry.Reason, entry.LastSeenAt = cleanLogin(login), reason, now
	entry.DeviceID, entry.DeviceName = mark.device.ID, mark.device.Name
	entry.Count++
	a.trim()

	switch {
	case tracked && (mark.reported.IsZero() || now.Sub(mark.reported) >= attemptReportInterval):
		mark.reported = now
		a.record(AuditDeviceUnknown, fmt.Sprintf("An unknown device tried to connect: device %q, login %q, address %s, %s", entry.DeviceName, entry.Login, entry.Address, reason))
		a.activity.Mark(now)
	case !tracked && now.Sub(a.overflow) >= attemptReportInterval:
		a.overflow = now
		a.record(AuditDeviceUnknown, fmt.Sprintf("More than %d addresses tried to connect in an hour. The newest have no audit row of their own", attemptMarksKept))
		a.activity.Mark(now)
	}
	if tracked {
		a.marks[source] = mark
	}
}

// forget drops the marks that no longer hold a call or a row back. The caller holds the lock.
func (a *Attempts) forget(now time.Time) {
	for address, mark := range a.marks {
		if now.Sub(mark.lookedUp) >= deviceCacheLifetime && now.Sub(mark.reported) >= attemptReportInterval {
			delete(a.marks, address)
		}
	}
}

// trim keeps the newest addresses. The caller holds the lock.
func (a *Attempts) trim() {
	for len(a.entries) > attemptsKept {
		var oldest netip.Addr
		var at time.Time
		for address, entry := range a.entries {
			if at.IsZero() || entry.LastSeenAt.Before(at) {
				oldest, at = address, entry.LastSeenAt
			}
		}
		delete(a.entries, oldest)
	}
}

// List returns the attempts, the newest first.
func (a *Attempts) List() []Attempt {
	if a == nil {
		return []Attempt{}
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	list := make([]Attempt, 0, len(a.entries))
	for _, entry := range a.entries {
		list = append(list, *entry)
	}
	sort.Slice(list, func(i, j int) bool {
		if !list[i].LastSeenAt.Equal(list[j].LastSeenAt) {
			return list[i].LastSeenAt.After(list[j].LastSeenAt)
		}
		return list[i].Address < list[j].Address
	})
	return list
}

// Forget drops what the list holds about a source address, once a browser on its device paired.
func (a *Attempts) Forget(source netip.Addr) {
	if a == nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	delete(a.entries, source)
}

// Clear empties the list. It keeps the marks, so clearing brings no second call and no second row.
func (a *Attempts) Clear() {
	if a == nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	a.entries = map[netip.Addr]*Attempt{}
}

// cleanLogin keeps a header's value short and printable, since whoever sent the request chose it.
func cleanLogin(login string) string {
	login = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return -1
		}
		return r
	}, strings.TrimSpace(login))
	if len(login) > attemptLoginMax {
		login = login[:attemptLoginMax]
	}
	return login
}

// Activity is when something last happened that the owner should look at: an unknown device tried to connect, or a
// browser paired. The app at the machine compares it with when the owner last opened Settings, Remote access.
type Activity struct {
	mu sync.Mutex
	at time.Time
}

// Mark records that something happened at t.
func (a *Activity) Mark(t time.Time) {
	if a == nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if t.After(a.at) {
		a.at = t
	}
}

// At returns when something last happened, or the zero time.
func (a *Activity) At() time.Time {
	if a == nil {
		return time.Time{}
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.at
}
