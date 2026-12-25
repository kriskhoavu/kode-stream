package remote

import (
	"context"
	"errors"
	"net/netip"
	"strings"
	"sync"
	"testing"
	"time"
)

type testClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *testClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *testClock) Add(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

type testAudit struct {
	mu     sync.Mutex
	events []string
}

func (a *testAudit) record(operation, message string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.events = append(a.events, operation+": "+message)
}

func (a *testAudit) count(operation string) int {
	a.mu.Lock()
	defer a.mu.Unlock()
	count := 0
	for _, event := range a.events {
		if strings.HasPrefix(event, operation+": ") {
			count++
		}
	}
	return count
}

var (
	phone  = netip.MustParseAddr("100.101.102.103")
	laptop = netip.MustParseAddr("100.101.102.104")
	owner  = Identity{Login: "owner@example.com", Source: phone}
)

type fixture struct {
	clock    *testClock
	audit    *testAudit
	store    *MemoryStore
	pairings *Pairings
	sessions *Sessions
	devices  map[netip.Addr]Device
	asked    int
}

func newFixture() *fixture {
	f := &fixture{clock: &testClock{now: time.Date(2026, 12, 24, 9, 0, 0, 0, time.UTC)}, audit: &testAudit{}, store: NewMemoryStore()}
	f.devices = map[netip.Addr]Device{
		phone:  {ID: "n-phone", Name: "phone", Login: "owner@example.com"},
		laptop: {ID: "n-laptop", Name: "laptop-2", Login: "owner@example.com"},
	}
	f.pairings = NewPairings(f.clock.Now, f.audit.record)
	f.sessions = NewSessions(f.store, f.pairings, func(_ context.Context, source netip.Addr) (Device, error) {
		f.asked++
		device, ok := f.devices[source]
		if !ok {
			return Device{}, errors.New("no such device")
		}
		return device, nil
	}, f.clock.Now, f.audit.record)
	return f
}

func (f *fixture) code(t *testing.T) string {
	t.Helper()
	code, _, err := f.pairings.Create()
	if err != nil {
		t.Fatal(err)
	}
	return code
}

func (f *fixture) pair(t *testing.T) (string, Session) {
	t.Helper()
	value, session, err := f.sessions.Pair(context.Background(), f.code(t), owner)
	if err != nil {
		t.Fatal(err)
	}
	return value, session
}

func TestAPairingCodeOpensOneSessionAndIsThenUsed(t *testing.T) {
	f := newFixture()
	code := f.code(t)
	if len(code) != 43 {
		t.Fatalf("the code is %d characters, want 32 bytes as 43", len(code))
	}
	value, session, err := f.sessions.Pair(context.Background(), code, owner)
	if err != nil {
		t.Fatal(err)
	}
	if len(value) != 43 || value == code || session.Login != owner.Login || session.DeviceID != "n-phone" || session.DeviceName != "phone" {
		t.Fatalf("value = %d characters, session = %+v", len(value), session)
	}
	stored, _ := f.store.RemoteSessions(context.Background())
	if len(stored) != 1 || stored[0].Digest == value || strings.Contains(stored[0].Digest, value) || len(stored[0].Digest) != 64 {
		t.Fatalf("stored = %+v", stored)
	}
	// A code used twice.
	if _, _, err := f.sessions.Pair(context.Background(), code, owner); !errors.Is(err, ErrPairingRefused) {
		t.Fatalf("the second use: err = %v", err)
	}
	if f.audit.count(AuditPairingCreated) != 1 || f.audit.count(AuditPairingRedeemed) != 1 || f.audit.count(AuditPairingFailed) != 1 {
		t.Fatalf("audit = %v", f.audit.events)
	}
}

func TestAPairingCodeAfterFiveMinutesOpensNothing(t *testing.T) {
	f := newFixture()
	code := f.code(t)
	f.clock.Add(PairingLifetime - time.Second)
	if _, open := f.pairings.Open(); !open {
		t.Fatal("the pairing closed early")
	}
	f.clock.Add(time.Second)
	if _, _, err := f.sessions.Pair(context.Background(), code, owner); !errors.Is(err, ErrPairingRefused) {
		t.Fatalf("err = %v", err)
	}
	if f.audit.count(AuditPairingExpired) != 1 {
		t.Fatalf("audit = %v", f.audit.events)
	}
}

func TestOnePairingIsOpenAtATime(t *testing.T) {
	f := newFixture()
	first := f.code(t)
	second := f.code(t)
	if _, _, err := f.sessions.Pair(context.Background(), first, owner); !errors.Is(err, ErrPairingRefused) {
		t.Fatalf("the replaced code: err = %v", err)
	}
	if _, _, err := f.sessions.Pair(context.Background(), second, owner); err != nil {
		t.Fatalf("the open code: %v", err)
	}
}

func TestFiveWrongCodesCancelThePairingSoTheSixthTryFailsWithTheRightCode(t *testing.T) {
	f := newFixture()
	code := f.code(t)
	// Each wrong code comes from another address, so the limit of one address does not hide this rule.
	for i := range 5 {
		source := netip.AddrFrom4([4]byte{100, 64, 0, byte(i + 1)})
		if err := f.pairings.Redeem("wrong-code", source); !errors.Is(err, ErrPairingRefused) {
			t.Fatalf("wrong code %d: err = %v", i+1, err)
		}
	}
	if _, open := f.pairings.Open(); open {
		t.Fatal("the pairing is still open after five wrong codes")
	}
	if _, _, err := f.sessions.Pair(context.Background(), code, owner); !errors.Is(err, ErrPairingRefused) {
		t.Fatalf("the right code as the sixth try: err = %v", err)
	}
}

func TestASourceAddressGetsFiveTriesAMinute(t *testing.T) {
	f := newFixture()
	for i := range 5 {
		// A new pairing each time, so five wrong codes do not cancel what the limit is tested against.
		f.code(t)
		if err := f.pairings.Redeem("wrong", phone); !errors.Is(err, ErrPairingRefused) {
			t.Fatalf("try %d: err = %v", i+1, err)
		}
	}
	code := f.code(t)
	if err := f.pairings.Redeem(code, phone); !errors.Is(err, ErrTooManyTries) {
		t.Fatalf("the sixth try in a minute: err = %v", err)
	}
	// The refused try did not use the code, and another address is not limited.
	if err := f.pairings.Redeem(code, laptop); err != nil {
		t.Fatalf("another address: %v", err)
	}
	f.clock.Add(time.Minute)
	if err := f.pairings.Redeem(f.code(t), phone); err != nil {
		t.Fatalf("after a minute: %v", err)
	}
}

func TestPairingAsksTailscaleWhoHoldsTheSourceAddress(t *testing.T) {
	cases := map[string]Device{
		"a tagged device":       {ID: "n-ci", Name: "ci", Login: "owner@example.com", Tagged: true},
		"another login":         {ID: "n-other", Name: "other", Login: "colleague@example.com"},
		"a device with no id":   {Name: "phone", Login: "owner@example.com"},
		"a device with no user": {ID: "n-x", Name: "x"},
	}
	for name, device := range cases {
		f := newFixture()
		f.devices[phone] = device
		if _, _, err := f.sessions.Pair(context.Background(), f.code(t), owner); !errors.Is(err, ErrPairingRefused) {
			t.Errorf("%s: err = %v", name, err)
		}
		if sessions, _ := f.store.RemoteSessions(context.Background()); len(sessions) != 0 {
			t.Errorf("%s: a session was stored", name)
		}
	}
	f := newFixture()
	delete(f.devices, phone)
	if _, _, err := f.sessions.Pair(context.Background(), f.code(t), owner); !errors.Is(err, ErrPairingRefused) {
		t.Errorf("Tailscale does not know the address: err = %v", err)
	}
}

func TestGate4TakesTheCookieOnlyForItsLoginAndItsDevice(t *testing.T) {
	f := newFixture()
	value, session := f.pair(t)
	if got, err := f.sessions.Authenticate(context.Background(), value, owner); err != nil || got.ID != session.ID {
		t.Fatalf("the paired browser: %v", err)
	}
	refused := map[string]struct {
		value    string
		identity Identity
	}{
		"no cookie":                    {"", owner},
		"another value":                {value + "x", owner},
		"the digest as the cookie":     {session.Digest, owner},
		"a cookie from another login":  {value, Identity{Login: "colleague@example.com", Source: phone}},
		"a cookie from another device": {value, Identity{Login: owner.Login, Source: laptop}},
		"no login":                     {value, Identity{Source: phone}},
	}
	for name, test := range refused {
		if _, err := f.sessions.Authenticate(context.Background(), test.value, test.identity); !errors.Is(err, ErrNoSession) {
			t.Errorf("%s: err = %v", name, err)
		}
	}
}

func TestGate4FollowsTheDeviceTailscaleNamesForTheAddress(t *testing.T) {
	f := newFixture()
	value, _ := f.pair(t)
	asked := f.asked
	for range 3 {
		if _, err := f.sessions.Authenticate(context.Background(), value, owner); err != nil {
			t.Fatal(err)
		}
	}
	if f.asked != asked {
		t.Fatalf("Tailscale was asked %d more times inside five minutes", f.asked-asked)
	}
	// The address goes to another device of the same person. After five minutes the cookie no longer fits it.
	f.devices[phone] = Device{ID: "n-tablet", Name: "tablet", Login: owner.Login}
	f.clock.Add(deviceCacheLifetime)
	if _, err := f.sessions.Authenticate(context.Background(), value, owner); !errors.Is(err, ErrNoSession) {
		t.Fatalf("the address now belongs to another device: err = %v", err)
	}
	f.devices[phone] = Device{ID: "n-phone", Name: "phone", Login: owner.Login, Tagged: true}
	f.clock.Add(deviceCacheLifetime)
	if _, err := f.sessions.Authenticate(context.Background(), value, owner); !errors.Is(err, ErrNoSession) {
		t.Fatalf("the device is now tagged: err = %v", err)
	}
}

func TestARemoteSessionEndsAfterSevenDaysIdle(t *testing.T) {
	f := newFixture()
	value, _ := f.pair(t)
	f.clock.Add(SessionIdleLimit - time.Minute)
	if _, err := f.sessions.Authenticate(context.Background(), value, owner); err != nil {
		t.Fatalf("inside the idle limit: %v", err)
	}
	// That use counts: the idle time starts again.
	f.clock.Add(SessionIdleLimit - time.Minute)
	if _, err := f.sessions.Authenticate(context.Background(), value, owner); err != nil {
		t.Fatalf("used again inside the idle limit: %v", err)
	}
	f.clock.Add(SessionIdleLimit)
	if _, err := f.sessions.Authenticate(context.Background(), value, owner); !errors.Is(err, ErrNoSession) {
		t.Fatalf("after seven idle days: err = %v", err)
	}
	if sessions, _ := f.sessions.List(context.Background()); len(sessions) != 0 || f.audit.count(AuditSessionEnded) != 1 {
		t.Fatalf("sessions = %v audit = %v", sessions, f.audit.events)
	}
}

func TestARemoteSessionEndsAfterThirtyDaysHoweverMuchItIsUsed(t *testing.T) {
	f := newFixture()
	value, _ := f.pair(t)
	for day := 1; day < 30; day++ {
		f.clock.Add(24 * time.Hour)
		if _, err := f.sessions.Authenticate(context.Background(), value, owner); err != nil {
			t.Fatalf("day %d: %v", day, err)
		}
	}
	f.clock.Add(24 * time.Hour)
	if _, err := f.sessions.Authenticate(context.Background(), value, owner); !errors.Is(err, ErrNoSession) {
		t.Fatalf("day 30: err = %v", err)
	}
}

func TestEndingOneSessionLeavesTheOthersAndEndingAllLeavesNone(t *testing.T) {
	f := newFixture()
	phoneValue, phoneSession := f.pair(t)
	laptopIdentity := Identity{Login: owner.Login, Source: laptop}
	laptopValue, _, err := f.sessions.Pair(context.Background(), f.code(t), laptopIdentity)
	if err != nil {
		t.Fatal(err)
	}
	if removed, err := f.sessions.End(context.Background(), phoneSession.ID, "at the machine"); err != nil || !removed {
		t.Fatalf("end one: %v %v", removed, err)
	}
	if _, err := f.sessions.Authenticate(context.Background(), phoneValue, owner); !errors.Is(err, ErrNoSession) {
		t.Fatalf("the ended session: err = %v", err)
	}
	if _, err := f.sessions.Authenticate(context.Background(), laptopValue, laptopIdentity); err != nil {
		t.Fatalf("the other session: %v", err)
	}
	if removed, _ := f.sessions.End(context.Background(), phoneSession.ID, "at the machine"); removed {
		t.Fatal("a session ended twice")
	}
	if count, err := f.sessions.EndAll(context.Background()); err != nil || count != 1 {
		t.Fatalf("end all: %d %v", count, err)
	}
	if _, err := f.sessions.Authenticate(context.Background(), laptopValue, laptopIdentity); !errors.Is(err, ErrNoSession) {
		t.Fatalf("after end all: err = %v", err)
	}
}

func TestNoAuditEventHoldsACodeACookieOrAWholeDigest(t *testing.T) {
	f := newFixture()
	code := f.code(t)
	_ = f.pairings.Redeem("a-wrong-code-value", laptop)
	value, session, err := f.sessions.Pair(context.Background(), code, owner)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = f.sessions.End(context.Background(), session.ID, "at the machine")
	for _, event := range f.audit.events {
		for name, secret := range map[string]string{"the code": code, "the cookie": value, "the digest": session.Digest, "a wrong code": "a-wrong-code-value"} {
			if strings.Contains(event, secret) {
				t.Errorf("an audit event holds %s: %s", name, event)
			}
		}
	}
}
