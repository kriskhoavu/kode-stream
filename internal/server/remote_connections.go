package server

import (
	"net"
	"sync"
)

// connectionListener remembers each connection it accepted until that connection closes. Closing the listener closes
// them all.
type connectionListener struct {
	net.Listener
	mu     sync.Mutex
	open   map[*listenedConnection]struct{}
	closed bool
}

type listenedConnection struct {
	net.Conn
	listener *connectionListener
	once     sync.Once
}

func newConnectionListener(listener net.Listener) *connectionListener {
	return &connectionListener{Listener: listener, open: map[*listenedConnection]struct{}{}}
}

func (l *connectionListener) Accept() (net.Conn, error) {
	accepted, err := l.Listener.Accept()
	if err != nil {
		return nil, err
	}
	connection := &listenedConnection{Conn: accepted, listener: l}
	l.mu.Lock()
	closed := l.closed
	if !closed {
		l.open[connection] = struct{}{}
	}
	l.mu.Unlock()
	if closed {
		_ = accepted.Close()
		return nil, net.ErrClosed
	}
	return connection, nil
}

// Close stops accepting and closes every connection that is still open.
func (l *connectionListener) Close() error {
	l.mu.Lock()
	l.closed = true
	open := make([]*listenedConnection, 0, len(l.open))
	for connection := range l.open {
		open = append(open, connection)
	}
	l.mu.Unlock()
	err := l.Listener.Close()
	for _, connection := range open {
		_ = connection.Close()
	}
	return err
}

func (c *listenedConnection) Close() error {
	c.once.Do(func() {
		c.listener.mu.Lock()
		delete(c.listener.open, c)
		c.listener.mu.Unlock()
	})
	return c.Conn.Close()
}
