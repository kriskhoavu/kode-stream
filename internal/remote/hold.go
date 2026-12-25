package remote

import (
	"context"
	"io"
)

type connectionKey struct{}

// WithConnection records the connection a request arrived on. Only the remote listener calls it, so the end of a
// session can close the connections its requests still use.
func WithConnection(ctx context.Context, connection io.Closer) context.Context {
	return context.WithValue(ctx, connectionKey{}, connection)
}

func connectionOf(ctx context.Context) io.Closer {
	connection, _ := ctx.Value(connectionKey{}).(io.Closer)
	return connection
}

// hold is one running request of a session, by the connection it arrived on.
type hold struct{ connection io.Closer }

// Hold ties the connection of a running request to its session until release is called. The end of the session closes
// the connection, so a terminal or an event stream that gate 4 let in does not outlive it. A request with no recorded
// connection holds nothing. It returns ErrNoSession when the session ended while gate 4 checked the request.
func (s *Sessions) Hold(ctx context.Context, session Session) (release func(), err error) {
	connection := connectionOf(ctx)
	if connection == nil {
		return func() {}, nil
	}
	held := &hold{connection: connection}
	s.mu.Lock()
	if s.held[session.ID] == nil {
		s.held[session.ID] = map[*hold]struct{}{}
	}
	s.held[session.ID][held] = struct{}{}
	s.mu.Unlock()
	release = func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		delete(s.held[session.ID], held)
		if len(s.held[session.ID]) == 0 {
			delete(s.held, session.ID)
		}
	}
	// An end closes only what is held. One that came after gate 4 read the session and before this hold closed nothing,
	// so the store is read again: the session is still there, or the request is refused.
	_, found, err := s.store.RemoteSessionByDigest(ctx, session.Digest)
	switch {
	case err != nil:
		release()
		return func() {}, ErrSessionUnchecked
	case !found:
		release()
		return func() {}, ErrNoSession
	}
	return release, nil
}

// cut closes the connections held for one session. It leaves keep open: the connection of the request that ends its
// own session still carries the answer.
func (s *Sessions) cut(id string, keep io.Closer) {
	s.mu.Lock()
	connections := make([]io.Closer, 0, len(s.held[id]))
	for held := range s.held[id] {
		if held.connection != keep {
			connections = append(connections, held.connection)
		}
	}
	s.mu.Unlock()
	for _, connection := range connections {
		_ = connection.Close()
	}
}

// cutAll closes the connections held for every session.
func (s *Sessions) cutAll() {
	s.mu.Lock()
	connections := []io.Closer{}
	for _, holds := range s.held {
		for held := range holds {
			connections = append(connections, held.connection)
		}
	}
	s.mu.Unlock()
	for _, connection := range connections {
		_ = connection.Close()
	}
}
