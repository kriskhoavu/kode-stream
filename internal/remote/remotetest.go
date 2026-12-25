package remote

import (
	"context"
	"sort"
	"sync"
	"time"
)

// MemoryStore keeps remote sessions in memory. Tests of the gates use it in place of the store.
type MemoryStore struct {
	mu       sync.Mutex
	sessions map[string]Session
}

func NewMemoryStore() *MemoryStore { return &MemoryStore{sessions: map[string]Session{}} }

func (m *MemoryStore) InsertRemoteSession(_ context.Context, session Session) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.sessions[session.ID] = session
	return nil
}

func (m *MemoryStore) RemoteSessionByDigest(_ context.Context, digest string) (Session, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, session := range m.sessions {
		if session.Digest == digest {
			return session, true, nil
		}
	}
	return Session{}, false, nil
}

func (m *MemoryStore) TouchRemoteSession(_ context.Context, id string, at time.Time) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if session, ok := m.sessions[id]; ok {
		session.LastSeenAt = at
		m.sessions[id] = session
	}
	return nil
}

func (m *MemoryStore) DeleteRemoteSession(_ context.Context, id string) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	_, ok := m.sessions[id]
	delete(m.sessions, id)
	return ok, nil
}

func (m *MemoryStore) DeleteRemoteSessions(context.Context) (int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	count := len(m.sessions)
	m.sessions = map[string]Session{}
	return count, nil
}

func (m *MemoryStore) RemoteSessions(context.Context) ([]Session, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	sessions := make([]Session, 0, len(m.sessions))
	for _, session := range m.sessions {
		sessions = append(sessions, session)
	}
	sort.Slice(sessions, func(i, j int) bool { return sessions[i].CreatedAt.After(sessions[j].CreatedAt) })
	return sessions, nil
}
