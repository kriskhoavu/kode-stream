package remote

import (
	"context"
	"errors"
	"net/netip"
	"sync/atomic"
	"testing"
	"time"
)

// testConnection stands for the connection of a running request.
type testConnection struct{ closed atomic.Bool }

func (c *testConnection) Close() error {
	c.closed.Store(true)
	return nil
}

// hold makes a request of a session run on a new connection.
func (f *fixture) hold(t *testing.T, session Session) (*testConnection, func()) {
	t.Helper()
	connection := &testConnection{}
	release, err := f.sessions.Hold(WithConnection(context.Background(), connection), session)
	if err != nil {
		t.Fatal(err)
	}
	return connection, release
}

func (f *fixture) held() int {
	f.sessions.mu.Lock()
	defer f.sessions.mu.Unlock()
	return len(f.sessions.held)
}

func TestEndingASessionClosesTheConnectionsItsRequestsStillUse(t *testing.T) {
	f := newFixture()
	_, phoneSession := f.pair(t)
	_, laptopSession, err := f.sessions.Pair(context.Background(), f.code(t), Identity{Login: owner.Login, Source: laptop})
	if err != nil {
		t.Fatal(err)
	}
	terminal, _ := f.hold(t, phoneSession)
	stream, _ := f.hold(t, phoneSession)
	other, _ := f.hold(t, laptopSession)

	if removed, err := f.sessions.End(context.Background(), phoneSession.ID, "at the machine"); err != nil || !removed {
		t.Fatalf("end: removed = %v err = %v", removed, err)
	}
	if !terminal.closed.Load() || !stream.closed.Load() {
		t.Fatal("a connection of the ended session is still open")
	}
	if other.closed.Load() {
		t.Fatal("the end of one session closed a connection of another")
	}
	if _, err := f.sessions.EndAll(context.Background()); err != nil {
		t.Fatal(err)
	}
	if !other.closed.Load() {
		t.Fatal("ending every session left a connection open")
	}
}

func TestASessionThatEndsItselfKeepsTheConnectionOfItsOwnRequest(t *testing.T) {
	f := newFixture()
	_, session := f.pair(t)
	asking, _ := f.hold(t, session)
	terminal, _ := f.hold(t, session)
	if _, err := f.sessions.End(WithConnection(context.Background(), asking), session.ID, "from its own browser"); err != nil {
		t.Fatal(err)
	}
	if asking.closed.Load() {
		t.Fatal("the request that ended the session lost the connection its answer needs")
	}
	if !terminal.closed.Load() {
		t.Fatal("the session's other connection is still open")
	}
}

func TestAFinishedRequestIsNoLongerHeld(t *testing.T) {
	f := newFixture()
	_, session := f.pair(t)
	connection, release := f.hold(t, session)
	release()
	if f.held() != 0 {
		t.Fatalf("a finished request is still held: %d sessions", f.held())
	}
	// The connection may now carry another browser's request, so the end of this session leaves it open.
	if _, err := f.sessions.End(context.Background(), session.ID, "at the machine"); err != nil {
		t.Fatal(err)
	}
	if connection.closed.Load() {
		t.Fatal("the end of a session closed a connection that no request of it uses")
	}
	// A request with no recorded connection holds nothing.
	if _, err := f.sessions.Hold(context.Background(), session); err != nil || f.held() != 0 {
		t.Fatalf("a request with no connection: err = %v held = %d", err, f.held())
	}
}

// Gate 4 reads the session, then holds the connection. A session that ends between the two closes nothing, so the
// hold must refuse the request.
func TestARequestIsRefusedWhenItsSessionEndedWhileGate4CheckedIt(t *testing.T) {
	f := newFixture()
	value, _ := f.pair(t)
	session, err := f.sessions.Authenticate(context.Background(), value, owner)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.sessions.End(context.Background(), session.ID, "at the machine"); err != nil {
		t.Fatal(err)
	}
	connection := &testConnection{}
	if _, err := f.sessions.Hold(WithConnection(context.Background(), connection), session); !errors.Is(err, ErrNoSession) {
		t.Fatalf("a hold after the end: err = %v", err)
	}
	if f.held() != 0 {
		t.Fatal("the refused request is still held")
	}
}

func TestTheSweepEndsASessionPastATimeLimitWithItsConnections(t *testing.T) {
	f := newFixture()
	_, old := f.pair(t)
	idle, _ := f.hold(t, old)
	f.clock.Add(SessionIdleLimit - time.Hour)
	_, fresh, err := f.sessions.Pair(context.Background(), f.code(t), Identity{Login: owner.Login, Source: laptop})
	if err != nil {
		t.Fatal(err)
	}
	used, _ := f.hold(t, fresh)

	f.sessions.Sweep(context.Background())
	if idle.closed.Load() || f.audit.count(AuditSessionEnded) != 0 {
		t.Fatal("the sweep ended a session inside its limits")
	}
	f.clock.Add(time.Hour)
	f.sessions.Sweep(context.Background())
	sessions, _ := f.sessions.List(context.Background())
	if len(sessions) != 1 || sessions[0].ID != fresh.ID || f.audit.count(AuditSessionEnded) != 1 {
		t.Fatalf("sessions = %+v audit = %v", sessions, f.audit.events)
	}
	if !idle.closed.Load() || used.closed.Load() {
		t.Fatalf("idle closed = %v, used closed = %v", idle.closed.Load(), used.closed.Load())
	}
}

// failingStore is a store that gives no answer while down is set.
type failingStore struct {
	*MemoryStore
	down atomic.Bool
}

func (s *failingStore) RemoteSessionByDigest(ctx context.Context, digest string) (Session, bool, error) {
	if s.down.Load() {
		return Session{}, false, errors.New("the database is busy")
	}
	return s.MemoryStore.RemoteSessionByDigest(ctx, digest)
}

func TestGate4DoesNotTakeAFailedLookupForTheEndOfASession(t *testing.T) {
	f := newFixture()
	store := &failingStore{MemoryStore: f.store}
	f.sessions.store = store
	value, session := f.pair(t)

	store.down.Store(true)
	if _, err := f.sessions.Authenticate(context.Background(), value, owner); !errors.Is(err, ErrSessionUnchecked) {
		t.Fatalf("a store that gave no answer: err = %v", err)
	}
	if _, err := f.sessions.Hold(WithConnection(context.Background(), &testConnection{}), session); !errors.Is(err, ErrSessionUnchecked) || f.held() != 0 {
		t.Fatalf("a hold with no answer from the store: err = %v held = %d", err, f.held())
	}
	store.down.Store(false)

	// Tailscale gives no answer about the address once the cached one is five minutes old.
	device := f.devices[phone]
	delete(f.devices, phone)
	f.clock.Add(deviceCacheLifetime)
	if _, err := f.sessions.Authenticate(context.Background(), value, owner); !errors.Is(err, ErrSessionUnchecked) {
		t.Fatalf("a Tailscale that gave no answer: err = %v", err)
	}
	if _, err := f.sessions.Authenticate(context.Background(), value, Identity{Login: owner.Login, Source: netip.MustParseAddr("100.64.9.9")}); !errors.Is(err, ErrSessionUnchecked) {
		t.Fatalf("an address Tailscale does not name: err = %v", err)
	}
	// Neither failure ended the session: it answers again once the lookups do.
	f.devices[phone] = device
	if got, err := f.sessions.Authenticate(context.Background(), value, owner); err != nil || got.ID != session.ID {
		t.Fatalf("after the lookups came back: err = %v", err)
	}
}
