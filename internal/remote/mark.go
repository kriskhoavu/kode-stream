// Package remote holds what decides a remote request: the gates in front of the API, the pairings and the remote
// sessions. It knows no HTTP framework. The remote listener hands it plain values.
package remote

import (
	"context"
	"net/netip"
)

type markKey struct{}

// Identity is what Tailscale serve said about a remote request, after gates 1 to 3 passed.
type Identity struct {
	// Login is the Tailscale login of the person, lower-case.
	Login string
	// Source is the Tailscale address of the device the request came from.
	Source netip.Addr
}

type mark struct {
	identity Identity
	session  Session
}

// WithMark marks a context as a remote request's. Only the remote listener calls it: a request is remote because of
// the listener it arrived on, and no header decides it.
func WithMark(ctx context.Context) context.Context {
	if Is(ctx) {
		return ctx
	}
	return context.WithValue(ctx, markKey{}, &mark{})
}

// WithIdentity marks a context as a remote request's and records who serve said sent it.
func WithIdentity(ctx context.Context, identity Identity) context.Context {
	return context.WithValue(ctx, markKey{}, &mark{identity: identity})
}

// Is reports whether the request arrived on the remote listener.
func Is(ctx context.Context) bool {
	_, ok := ctx.Value(markKey{}).(*mark)
	return ok
}

// IdentityOf returns who serve said sent a remote request. A local request has none.
func IdentityOf(ctx context.Context) (Identity, bool) {
	m, ok := ctx.Value(markKey{}).(*mark)
	if !ok || m.identity.Login == "" {
		return Identity{}, false
	}
	return m.identity, true
}

// WithSession records the remote session that passed gate 4, beside the identity serve gave.
func WithSession(ctx context.Context, identity Identity, session Session) context.Context {
	return context.WithValue(ctx, markKey{}, &mark{identity: identity, session: session})
}

// SessionOf returns the remote session of a request that passed gate 4.
func SessionOf(ctx context.Context) (Session, bool) {
	m, ok := ctx.Value(markKey{}).(*mark)
	if !ok || m.session.ID == "" {
		return Session{}, false
	}
	return m.session, true
}
