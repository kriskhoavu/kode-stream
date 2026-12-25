package storage

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"kode-stream/internal/remote"
)

// A remote session's row holds the digest of its cookie value, never the value, and no pairing code.
const remoteSessionsSQL = `CREATE TABLE IF NOT EXISTS remote_sessions (id TEXT PRIMARY KEY, digest TEXT NOT NULL UNIQUE, login TEXT NOT NULL, device_id TEXT NOT NULL, device_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, last_seen_at TEXT NOT NULL);`

// SQLiteRemoteSessionRepository keeps the remote sessions: the browsers that paired through remote access.
type SQLiteRemoteSessionRepository struct{ db *sql.DB }

func (r *SQLiteRemoteSessionRepository) InsertRemoteSession(ctx context.Context, session remote.Session) error {
	_, err := r.db.ExecContext(ctx, `INSERT INTO remote_sessions (id, digest, login, device_id, device_name, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		session.ID, session.Digest, session.Login, session.DeviceID, session.DeviceName, formatTime(session.CreatedAt), formatTime(session.LastSeenAt))
	return err
}

func (r *SQLiteRemoteSessionRepository) RemoteSessionByDigest(ctx context.Context, digest string) (remote.Session, bool, error) {
	row := r.db.QueryRowContext(ctx, `SELECT id, digest, login, device_id, device_name, created_at, last_seen_at FROM remote_sessions WHERE digest = ?`, digest)
	session, err := scanRemoteSession(row)
	if errors.Is(err, sql.ErrNoRows) {
		return remote.Session{}, false, nil
	}
	return session, err == nil, err
}

func (r *SQLiteRemoteSessionRepository) TouchRemoteSession(ctx context.Context, id string, at time.Time) error {
	_, err := r.db.ExecContext(ctx, `UPDATE remote_sessions SET last_seen_at = ? WHERE id = ?`, formatTime(at), id)
	return err
}

func (r *SQLiteRemoteSessionRepository) DeleteRemoteSession(ctx context.Context, id string) (bool, error) {
	result, err := r.db.ExecContext(ctx, `DELETE FROM remote_sessions WHERE id = ?`, id)
	if err != nil {
		return false, err
	}
	count, err := result.RowsAffected()
	return count > 0, err
}

func (r *SQLiteRemoteSessionRepository) DeleteRemoteSessions(ctx context.Context) (int, error) {
	result, err := r.db.ExecContext(ctx, `DELETE FROM remote_sessions`)
	if err != nil {
		return 0, err
	}
	count, err := result.RowsAffected()
	return int(count), err
}

func (r *SQLiteRemoteSessionRepository) RemoteSessions(ctx context.Context) ([]remote.Session, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT id, digest, login, device_id, device_name, created_at, last_seen_at FROM remote_sessions ORDER BY created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	sessions := []remote.Session{}
	for rows.Next() {
		session, err := scanRemoteSession(rows)
		if err != nil {
			return nil, err
		}
		sessions = append(sessions, session)
	}
	return sessions, rows.Err()
}

func scanRemoteSession(row interface{ Scan(...any) error }) (remote.Session, error) {
	var session remote.Session
	var createdAt, lastSeenAt string
	if err := row.Scan(&session.ID, &session.Digest, &session.Login, &session.DeviceID, &session.DeviceName, &createdAt, &lastSeenAt); err != nil {
		return remote.Session{}, err
	}
	session.CreatedAt, session.LastSeenAt = parseTime(createdAt), parseTime(lastSeenAt)
	return session, nil
}
