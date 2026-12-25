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

type attemptsFixture struct {
	clock    *testClock
	audit    *testAudit
	activity *Activity
	attempts *Attempts

	mu      sync.Mutex
	lookups map[netip.Addr]int
	devices map[netip.Addr]Device
}

func newAttemptsFixture() *attemptsFixture {
	f := &attemptsFixture{clock: &testClock{now: time.Date(2026, 12, 24, 9, 0, 0, 0, time.UTC)}, audit: &testAudit{}, activity: &Activity{}, lookups: map[netip.Addr]int{}}
	f.devices = map[netip.Addr]Device{phone: {ID: "n-phone", Name: "phone", Login: "owner@example.com"}}
	f.attempts = NewAttempts(f.clock.Now, func(_ context.Context, source netip.Addr) (Device, error) {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.lookups[source]++
		device, ok := f.devices[source]
		if !ok {
			return Device{}, errors.New("tailscale does not know the address")
		}
		return device, nil
	}, f.audit.record, f.activity)
	return f
}

func (f *attemptsFixture) lookedUp(source netip.Addr) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.lookups[source]
}

func tailnetAddress(n int) netip.Addr {
	return netip.AddrFrom4([4]byte{100, 64, byte(n >> 8), byte(n)})
}

func TestAnAttemptOfEachReasonIsRecordedOncePerSourceAddress(t *testing.T) {
	f := newAttemptsFixture()
	ctx := context.Background()
	f.attempts.Note(ctx, laptop, "stranger@example.com", ReasonLogin)
	f.clock.Add(time.Minute)
	f.attempts.Note(ctx, laptop, "stranger@example.com", ReasonLogin)
	f.clock.Add(time.Minute)
	f.attempts.Note(ctx, phone, "owner@example.com", ReasonSession)
	f.attempts.Note(ctx, phone, "owner@example.com", ReasonSession)
	f.attempts.Note(ctx, phone, "owner@example.com", ReasonSession)

	list := f.attempts.List()
	if len(list) != 2 {
		t.Fatalf("attempts = %+v, want one for each source address", list)
	}
	// The newest comes first. Tailscale names the phone, and it does not know the other address.
	first, second := list[0], list[1]
	if first.Address != phone.String() || first.Reason != ReasonSession || first.Count != 3 || first.DeviceName != "phone" || first.DeviceID != "n-phone" || first.Login != "owner@example.com" {
		t.Errorf("the phone's attempt = %+v", first)
	}
	if second.Address != laptop.String() || second.Reason != ReasonLogin || second.Count != 2 || second.DeviceName != "" || second.DeviceID != "" || second.Login != "stranger@example.com" {
		t.Errorf("the stranger's attempt = %+v", second)
	}
	if !second.LastSeenAt.Equal(second.FirstSeenAt.Add(time.Minute)) || !first.FirstSeenAt.Equal(first.LastSeenAt) {
		t.Errorf("times: %+v %+v", first, second)
	}
	if got := f.audit.count(AuditDeviceUnknown); got != 2 {
		t.Errorf("audit rows = %d, want one for each source address", got)
	}
	if !f.activity.At().Equal(first.FirstSeenAt) {
		t.Errorf("activity at %s, want the newest first attempt %s", f.activity.At(), first.FirstSeenAt)
	}

	f.attempts.Clear()
	if left := f.attempts.List(); len(left) != 0 {
		t.Fatalf("after clear: %+v", left)
	}
	// Clearing forgets no mark: the same address gets no second row within the hour.
	f.attempts.Note(ctx, phone, "owner@example.com", ReasonSession)
	if got := f.audit.count(AuditDeviceUnknown); got != 2 {
		t.Errorf("audit rows after clear = %d", got)
	}
}

func TestAFloodOfRequestsWritesOneRowAnHourAndAsksTailscaleOnceInFiveMinutes(t *testing.T) {
	f := newAttemptsFixture()
	ctx := context.Background()
	// Ten thousand requests in fifty minutes from an address Tailscale cannot name, so no lookup is ever cached.
	var wait sync.WaitGroup
	for minute := 0; minute < 50; minute++ {
		for worker := 0; worker < 4; worker++ {
			wait.Add(1)
			go func() {
				defer wait.Done()
				for i := 0; i < 50; i++ {
					f.attempts.Note(ctx, laptop, "stranger@example.com", ReasonLogin)
				}
			}()
		}
		wait.Wait()
		f.clock.Add(time.Minute)
	}
	if got := f.audit.count(AuditDeviceUnknown); got != 1 {
		t.Errorf("audit rows in the first hour = %d, want 1", got)
	}
	if got := f.lookedUp(laptop); got != 10 {
		t.Errorf("lookups in fifty minutes = %d, want one in five minutes", got)
	}
	if list := f.attempts.List(); len(list) != 1 || list[0].Count != 10000 {
		t.Fatalf("attempts = %+v", list)
	}
	f.clock.Add(10 * time.Minute)
	for i := 0; i < 500; i++ {
		f.attempts.Note(ctx, laptop, "stranger@example.com", ReasonLogin)
	}
	if got := f.audit.count(AuditDeviceUnknown); got != 2 {
		t.Errorf("audit rows after an hour = %d, want one more", got)
	}
}

func TestTheListKeepsTheNewestFiftySourceAddresses(t *testing.T) {
	f := newAttemptsFixture()
	ctx := context.Background()
	for n := 1; n <= 60; n++ {
		f.attempts.Note(ctx, tailnetAddress(n), "stranger@example.com", ReasonLogin)
		f.clock.Add(time.Second)
	}
	list := f.attempts.List()
	if len(list) != 50 {
		t.Fatalf("the list holds %d addresses", len(list))
	}
	if list[0].Address != tailnetAddress(60).String() || list[49].Address != tailnetAddress(11).String() {
		t.Errorf("the list runs from %s to %s", list[0].Address, list[49].Address)
	}
	// An address that left the list comes back with no second row and no second lookup inside the limits.
	f.attempts.Note(ctx, tailnetAddress(1), "stranger@example.com", ReasonLogin)
	if got := f.audit.count(AuditDeviceUnknown); got != 60 {
		t.Errorf("audit rows = %d, want 60", got)
	}
	if got := f.lookedUp(tailnetAddress(1)); got != 1 {
		t.Errorf("lookups of the first address = %d", got)
	}
}

func TestMoreAddressesThanTheServerTracksGetOneRowTogether(t *testing.T) {
	f := newAttemptsFixture()
	ctx := context.Background()
	for round := 0; round < 3; round++ {
		for n := 1; n <= attemptMarksKept+200; n++ {
			f.attempts.Note(ctx, tailnetAddress(n), "stranger@example.com", ReasonLogin)
		}
	}
	if got := f.audit.count(AuditDeviceUnknown); got != attemptMarksKept+1 {
		t.Errorf("audit rows = %d, want %d and one for the rest", got, attemptMarksKept+1)
	}
	lookups := 0
	for n := 1; n <= attemptMarksKept+200; n++ {
		if got := f.lookedUp(tailnetAddress(n)); got > 1 {
			t.Fatalf("address %d was looked up %d times", n, got)
		} else {
			lookups += got
		}
	}
	if lookups != attemptMarksKept {
		t.Errorf("lookups = %d", lookups)
	}
	if len(f.attempts.List()) != attemptsKept {
		t.Errorf("the list holds %d", len(f.attempts.List()))
	}
}

func TestAnAttemptKeepsTheHeadersLoginShortAndPrintable(t *testing.T) {
	f := newAttemptsFixture()
	f.attempts.Note(context.Background(), laptop, "evil\r\nline@example.com"+strings.Repeat("x", 500), ReasonLogin)
	login := f.attempts.List()[0].Login
	if strings.ContainsAny(login, "\r\n") || len(login) > attemptLoginMax {
		t.Fatalf("login = %q", login)
	}
	for _, event := range f.audit.events {
		if strings.ContainsAny(event, "\r\n") {
			t.Fatalf("audit row = %q", event)
		}
	}
	var none *Attempts
	none.Note(context.Background(), laptop, "x", ReasonLogin)
	none.Clear()
	if len(none.List()) != 0 || !(*Activity)(nil).At().IsZero() {
		t.Fatal("a server without remote access lists an attempt")
	}
}

// A device with a live session is the owner's. A request of another browser on it is no attempt: no entry, no audit
// row and no notice. A login that is not allowed is still an attempt.
func TestADeviceWithALiveSessionIsNoAttempt(t *testing.T) {
	f := newAttemptsFixture()
	ctx := context.Background()
	paired := false
	f.attempts.Paired = func(_ context.Context, deviceID, login string) bool {
		return paired && deviceID == "n-phone" && login == "owner@example.com"
	}

	f.attempts.Note(ctx, phone, "owner@example.com", ReasonSession)
	if list := f.attempts.List(); len(list) != 1 || list[0].DeviceID != "n-phone" {
		t.Fatalf("before the device paired: %+v", list)
	}
	rows, seen := f.audit.count(AuditDeviceUnknown), f.activity.At()

	paired = true
	f.clock.Add(2 * time.Hour)
	for i := 0; i < 5; i++ {
		f.attempts.Note(ctx, phone, "owner@example.com", ReasonSession)
	}
	if list := f.attempts.List(); len(list) != 0 {
		t.Fatalf("a paired device is listed: %+v", list)
	}
	if got := f.audit.count(AuditDeviceUnknown); got != rows {
		t.Errorf("audit rows = %d, want %d: a paired device wrote one", got, rows)
	}
	if !f.activity.At().Equal(seen) {
		t.Error("a paired device raised the notice")
	}
	if got := f.lookedUp(phone); got != 2 {
		t.Errorf("Tailscale was asked %d times for the phone, want 2: once at first, once after five minutes", got)
	}

	f.attempts.Note(ctx, phone, "stranger@example.com", ReasonLogin)
	if list := f.attempts.List(); len(list) != 1 || list[0].Reason != ReasonLogin {
		t.Fatalf("a login that is not allowed on a paired device: %+v", list)
	}

	// The owner ended the session at the machine: the device holds none, so its next request is an attempt again.
	paired = false
	f.attempts.Note(ctx, phone, "owner@example.com", ReasonSession)
	if list := f.attempts.List(); len(list) != 1 || list[0].Reason != ReasonSession {
		t.Fatalf("after the session ended: %+v", list)
	}
}

func TestForgetDropsOneSourceAddress(t *testing.T) {
	f := newAttemptsFixture()
	ctx := context.Background()
	f.attempts.Note(ctx, phone, "owner@example.com", ReasonSession)
	f.attempts.Note(ctx, laptop, "stranger@example.com", ReasonLogin)
	f.attempts.Forget(phone)
	if list := f.attempts.List(); len(list) != 1 || list[0].Address != laptop.String() {
		t.Fatalf("after Forget: %+v", list)
	}
}
