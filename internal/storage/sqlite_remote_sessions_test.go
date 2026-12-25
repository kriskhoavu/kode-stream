package storage

import (
	"context"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kode-stream/internal/remote"
)

func TestTheStoreKeepsARemoteSessionAsADigestWithItsLoginDeviceAndTimes(t *testing.T) {
	store, err := openSQLStore(filepath.Join(t.TempDir(), "kode-stream.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	repository := &SQLiteRemoteSessionRepository{db: store.db}
	ctx := context.Background()
	created := time.Date(2026, 12, 24, 9, 0, 0, 0, time.UTC)
	session := remote.Session{ID: "s1", Digest: strings.Repeat("ab", 32), Login: "owner@example.com", DeviceID: "n-phone", DeviceName: "phone", CreatedAt: created, LastSeenAt: created}
	if err := repository.InsertRemoteSession(ctx, session); err != nil {
		t.Fatal(err)
	}
	if err := repository.InsertRemoteSession(ctx, remote.Session{ID: "s2", Digest: session.Digest, Login: "x@example.com", DeviceID: "n", CreatedAt: created, LastSeenAt: created}); err == nil {
		t.Fatal("two sessions share one digest")
	}
	found, ok, err := repository.RemoteSessionByDigest(ctx, session.Digest)
	if err != nil || !ok || found != session {
		t.Fatalf("found = %+v ok = %v err = %v", found, ok, err)
	}
	if _, ok, err := repository.RemoteSessionByDigest(ctx, strings.Repeat("cd", 32)); err != nil || ok {
		t.Fatalf("an unknown digest: ok = %v err = %v", ok, err)
	}
	seen := created.Add(time.Hour)
	if err := repository.TouchRemoteSession(ctx, "s1", seen); err != nil {
		t.Fatal(err)
	}
	listed, err := repository.RemoteSessions(ctx)
	if err != nil || len(listed) != 1 || !listed[0].LastSeenAt.Equal(seen) || !listed[0].CreatedAt.Equal(created) {
		t.Fatalf("listed = %+v err = %v", listed, err)
	}

	// The table has a column for the digest and none for a code or a cookie value.
	rows, err := store.db.Query(`SELECT name FROM pragma_table_info('remote_sessions')`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	columns := []string{}
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			t.Fatal(err)
		}
		columns = append(columns, name)
	}
	if strings.Join(columns, ",") != "id,digest,login,device_id,device_name,created_at,last_seen_at" {
		t.Fatalf("columns = %v", columns)
	}

	if removed, err := repository.DeleteRemoteSession(ctx, "s1"); err != nil || !removed {
		t.Fatalf("delete: %v %v", removed, err)
	}
	if removed, _ := repository.DeleteRemoteSession(ctx, "s1"); removed {
		t.Fatal("deleted twice")
	}
	_ = repository.InsertRemoteSession(ctx, session)
	if count, err := repository.DeleteRemoteSessions(ctx); err != nil || count != 1 {
		t.Fatalf("delete all: %d %v", count, err)
	}
}
