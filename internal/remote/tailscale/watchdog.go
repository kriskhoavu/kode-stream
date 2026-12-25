package tailscale

import (
	"context"
	"fmt"
	"strings"
	"time"
)

// WatchInterval is how often the watchdog reads the serve configuration.
const WatchInterval = 30 * time.Second

// Check reads the serve configuration once and returns why the remote listener must close, or nothing.
func (c CLI) Check(ctx context.Context, node Node, target string) string {
	serve, err := c.ServeStatus(ctx)
	if err != nil {
		return "the serve configuration cannot be read: " + err.Error()
	}
	if ports := serve.FunnelPorts(); len(ports) > 0 {
		return "Funnel is on for " + strings.Join(ports, ", ")
	}
	if !serve.Ours(node, target) {
		return fmt.Sprintf("port %s of %s does not hold the handler Kode Stream started", ServePort, node.Name)
	}
	return ""
}

// Watch checks the serve configuration at every tick, and at once when the serve process ends. It calls closed once
// with the reason and returns. It returns without a call when ctx ends first.
func (c CLI) Watch(ctx context.Context, node Node, target string, ended <-chan struct{}, ticks <-chan time.Time, closed func(reason string)) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-ended:
			closed("the serve process ended")
			return
		case <-ticks:
			if reason := c.Check(ctx, node, target); reason != "" {
				if ctx.Err() != nil {
					return
				}
				closed(reason)
				return
			}
		}
	}
}
