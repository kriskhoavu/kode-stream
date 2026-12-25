package server

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/netip"
	"sort"
	"strings"
	"sync"
	"time"

	"kode-stream/internal/audit"
	"kode-stream/internal/common/models"
	"kode-stream/internal/remote"
	"kode-stream/internal/remote/tailscale"
	"kode-stream/internal/server/api"
	"kode-stream/internal/system"
)

// The audit operations of remote access.
const (
	auditRemoteOn      = "remote.access.on"
	auditRemoteOff     = "remote.access.off"
	auditRemoteClosed  = "remote.listener.closed"
	auditRemoteRefused = "remote.requests.refused"
)

// remoteWiring is what the remote listener is made of. A test replaces the Tailscale CLI and the serve process.
type remoteWiring struct {
	cli     tailscale.CLI
	cliPath string
	start   tailscale.Start
	// handler makes what the remote listener serves, once the machine's name is known.
	handler func(tailscale.Node) http.Handler
	// record writes one audit event.
	record   func(operation, message string)
	refusals *remote.Refusals
	// state is told where remote access answers and why it closed. sweep ends a pairing whose time is over.
	state *remote.State
	sweep func()
	// ticks drives the watchdog, and confirm is how long the serve handler may take to appear.
	ticks   <-chan time.Time
	confirm time.Duration
}

// remoteListener is the second loopback listener, the one only Tailscale serve forwards to, with the serve process and
// the watchdog that close it.
type remoteListener struct {
	wiring   remoteWiring
	node     tailscale.Node
	target   string
	listener *connectionListener
	server   *http.Server
	child    tailscale.Process
	stop     context.CancelFunc
	watching sync.WaitGroup
	once     sync.Once
}

// startRemote checks Tailscale, opens the remote listener on a port the operating system picks, starts serve in front
// of it and waits until the serve handler is the one it started. Any failure leaves nothing open.
func startRemote(ctx context.Context, wiring remoteWiring) (*remoteListener, error) {
	node, err := wiring.cli.Preflight(ctx)
	if err != nil {
		return nil, err
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, fmt.Errorf("cannot open the remote listener: %w", err)
	}
	watchContext, stop := context.WithCancel(context.Background())
	r := &remoteListener{wiring: wiring, node: node, target: "http://" + listener.Addr().String(), listener: newConnectionListener(listener), stop: stop}
	r.server = &http.Server{
		Handler:           wiring.handler(node),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
		// Every request of this listener is remote, whatever it says about itself.
		BaseContext: func(net.Listener) context.Context { return remote.WithMark(context.Background()) },
		// A session's end closes the connections its requests still use, so each request knows its own.
		ConnContext: func(ctx context.Context, connection net.Conn) context.Context {
			return remote.WithConnection(ctx, connection)
		},
	}
	go func() { _ = r.server.Serve(r.listener) }()
	r.child, err = wiring.start(wiring.cliPath, tailscale.ServeArgs(r.target)...)
	if err != nil {
		r.end()
		return nil, fmt.Errorf("cannot start tailscale serve: %w", err)
	}
	if err := r.confirmServe(ctx); err != nil {
		r.end()
		return nil, err
	}
	ticks := wiring.ticks
	if ticks == nil {
		ticker := time.NewTicker(tailscale.WatchInterval)
		ticks = ticker.C
		context.AfterFunc(watchContext, ticker.Stop)
	}
	r.watching.Add(2)
	go func() {
		defer r.watching.Done()
		wiring.cli.Watch(watchContext, node, r.target, r.child.Ended(), ticks, r.closeFor)
	}()
	go func() {
		defer r.watching.Done()
		r.reportRefusals(watchContext)
	}()
	wiring.state.Open(node.URL())
	wiring.record(auditRemoteOn, "Remote access is on at "+node.URL())
	return r, nil
}

// confirmServe waits until the serve configuration holds the handler this server started, and nothing else on its port.
func (r *remoteListener) confirmServe(ctx context.Context) error {
	deadline := time.Now().Add(r.wiring.confirm)
	for {
		reason := r.wiring.cli.Check(ctx, r.node, r.target)
		if reason == "" {
			return nil
		}
		select {
		case <-r.child.Ended():
			return errors.New("tailscale serve ended before it answered: run `tailscale serve --https=" + tailscale.ServePort + " " + r.target + "` by hand to see why")
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(250 * time.Millisecond):
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("tailscale serve did not come up: %s", reason)
		}
	}
}

// closeFor is the watchdog's close. The remote listener stays closed until the server starts again, and the local
// listener keeps running.
func (r *remoteListener) closeFor(reason string) {
	r.once.Do(func() {
		r.end()
		r.wiring.state.Close(reason)
		log.Printf("remote access closed: %s. Restart Kode Stream to open it again", reason)
		r.wiring.record(auditRemoteClosed, "The remote listener closed: "+reason)
	})
}

// Stop ends remote access with the server.
func (r *remoteListener) Stop() {
	r.stop()
	r.watching.Wait()
	r.once.Do(func() {
		r.end()
		r.wiring.state.Close("the server stopped")
		r.wiring.record(auditRemoteOff, "Remote access is off")
	})
	r.flushRefusals()
}

// end closes the listener with every connection on it, then ends serve, whose configuration goes with its process.
// The HTTP server closes only the connections it still serves. The listener closes the rest: a WebSocket that a
// handler took over.
func (r *remoteListener) end() {
	r.stop()
	_ = r.server.Close()
	_ = r.listener.Close()
	if r.child != nil {
		r.child.Stop()
	}
}

// reportRefusals writes the refused requests to the audit once a minute, as counts by gate.
func (r *remoteListener) reportRefusals(ctx context.Context) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			r.flushRefusals()
			if r.wiring.sweep != nil {
				r.wiring.sweep()
			}
		}
	}
}

func (r *remoteListener) flushRefusals() {
	counts := r.wiring.refusals.Take()
	if len(counts) == 0 {
		return
	}
	parts := make([]string, 0, len(counts))
	for gate, count := range counts {
		parts = append(parts, fmt.Sprintf("gate %d: %d", gate, count))
	}
	sort.Strings(parts)
	r.wiring.record(auditRemoteRefused, "Remote requests refused, "+strings.Join(parts, ", "))
}

// remoteServices is what a server with remote access holds from start: the Tailscale CLI, where remote access
// answers, the open pairing and the remote sessions.
type remoteServices struct {
	cli      tailscale.CLI
	cliPath  string
	state    *remote.State
	pairings *remote.Pairings
	sessions *remote.Sessions
	attempts *remote.Attempts
	activity *remote.Activity
	record   func(operation, message string)
	// start runs tailscale serve. A test replaces it.
	start tailscale.Start
	// missing says why this machine has no Tailscale CLI. Remote access then does not start.
	missing error
}

// newRemoteServices finds the Tailscale CLI and composes pairing and the sessions. A server without remote access
// gets none.
func newRemoteServices(config system.RuntimeConfig, store remote.Store, auditStore audit.Repository) *remoteServices {
	if !config.RemoteAccess() {
		return nil
	}
	path, missing := tailscale.Find()
	record := func(operation, message string) {
		if auditStore == nil {
			return
		}
		_, _ = auditStore.Append(models.AuditEvent{Operation: operation, Status: models.AuditStatusSuccess, Message: message, Time: time.Now().UTC(), Paths: []string{}})
	}
	cli := tailscale.CLI{Exec: tailscale.NewExec(path)}
	pairings := remote.NewPairings(time.Now, record)
	whois := func(ctx context.Context, source netip.Addr) (remote.Device, error) {
		device, err := cli.Whois(ctx, source.String())
		return remote.Device{ID: device.ID, Name: device.Name, Login: device.Login, Tagged: device.Tagged}, err
	}
	// A new pairing and an unknown device also reach the server's own output, where the owner at the machine reads.
	announce := func(operation, message string) {
		record(operation, message)
		if operation == remote.AuditPairingRedeemed || operation == remote.AuditDeviceUnknown {
			fmt.Printf("Remote access: %s\n", message)
		}
	}
	sessions := remote.NewSessions(store, pairings, whois, time.Now, announce)
	activity := &remote.Activity{}
	attempts := remote.NewAttempts(time.Now, sessions.Device, announce, activity)
	attempts.Paired = sessions.Paired
	return &remoteServices{cli: cli, cliPath: path, state: &remote.State{}, pairings: pairings, sessions: sessions, attempts: attempts, activity: activity, record: record, start: tailscale.StartGuarded, missing: missing}
}

// api is what the API reads of remote access. A server without it passes nothing.
func (r *remoteServices) api() *api.RemoteServices {
	if r == nil {
		return nil
	}
	return &api.RemoteServices{State: r.state, Pairings: r.pairings, Sessions: r.sessions, Attempts: r.attempts, Activity: r.activity}
}

// sweep ends what reached its time: the open pairing and the remote sessions. The remote listener calls it once a
// minute.
func (r *remoteServices) sweep() {
	r.pairings.Sweep()
	r.sessions.Sweep(context.Background())
}
