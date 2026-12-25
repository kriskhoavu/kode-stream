// Package tailscale reads and drives the Tailscale CLI for remote access. Every call goes through one Exec function,
// so no test runs the real CLI. The package never calls Funnel and never writes the tailnet policy.
package tailscale

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"sort"
	"strconv"
	"strings"
	"time"
)

// MinimumVersion is the oldest Tailscale client remote access runs on.
const MinimumVersion = "1.104.4"

// ServePort is the port of the machine's MagicDNS name that serve answers on.
const ServePort = "443"

// macOSAppCLI is where the macOS app keeps its CLI when none is on PATH.
const macOSAppCLI = "/Applications/Tailscale.app/Contents/MacOS/Tailscale"

// Exec runs the Tailscale CLI with these arguments and returns its standard output.
type Exec func(ctx context.Context, args ...string) ([]byte, error)

// Find returns the path of the Tailscale CLI: PATH first, then the macOS app.
func Find() (string, error) {
	if path, err := exec.LookPath("tailscale"); err == nil {
		return path, nil
	}
	if info, err := os.Stat(macOSAppCLI); err == nil && !info.IsDir() {
		return macOSAppCLI, nil
	}
	return "", errors.New("the Tailscale CLI was not found on PATH or in the macOS app: install Tailscale, sign this machine in to your tailnet, then start again")
}

// NewExec makes the Exec that runs the CLI at path. Each call ends after ten seconds.
func NewExec(path string) Exec {
	return func(ctx context.Context, args ...string) ([]byte, error) {
		ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		output, err := exec.CommandContext(ctx, path, args...).Output()
		if err != nil {
			var exit *exec.ExitError
			if errors.As(err, &exit) && len(exit.Stderr) > 0 {
				return nil, fmt.Errorf("tailscale %s: %s", strings.Join(args, " "), strings.TrimSpace(string(exit.Stderr)))
			}
			return nil, fmt.Errorf("tailscale %s: %w", strings.Join(args, " "), err)
		}
		return output, nil
	}
}

// CLI reads the Tailscale client's state.
type CLI struct{ Exec Exec }

// Node is this machine as the tailnet knows it.
type Node struct {
	// Name is the machine's MagicDNS name, lower-case, with no dot at the end.
	Name string
}

// URL is the address serve answers on.
func (n Node) URL() string { return "https://" + n.Name }

// hostPort is the key serve's configuration uses for the machine's HTTPS handler.
func (n Node) hostPort() string { return n.Name + ":" + ServePort }

type clientVersion struct {
	Short           string `json:"short"`
	MajorMinorPatch string `json:"majorMinorPatch"`
}

// Version returns the client's version, such as 1.104.4.
func (c CLI) Version(ctx context.Context) (string, error) {
	output, err := c.Exec(ctx, "version", "--json")
	if err != nil {
		return "", err
	}
	var version clientVersion
	if err := json.Unmarshal(output, &version); err != nil {
		return "", fmt.Errorf("tailscale version --json gave no JSON: %w", err)
	}
	if version.MajorMinorPatch != "" {
		return version.MajorMinorPatch, nil
	}
	return version.Short, nil
}

// atLeast reports whether version is minimum or newer. A version it cannot read is too old.
func atLeast(version, minimum string) bool {
	have, ok := versionNumbers(version)
	want, _ := versionNumbers(minimum)
	if !ok {
		return false
	}
	for i := range want {
		if have[i] != want[i] {
			return have[i] > want[i]
		}
	}
	return true
}

func versionNumbers(version string) ([3]int, bool) {
	var numbers [3]int
	core, _, _ := strings.Cut(strings.TrimSpace(version), "-")
	parts := strings.Split(core, ".")
	if len(parts) != 3 {
		return numbers, false
	}
	for i, part := range parts {
		number, err := strconv.Atoi(part)
		if err != nil || number < 0 {
			return numbers, false
		}
		numbers[i] = number
	}
	return numbers, true
}

type status struct {
	BackendState string
	Self         *struct {
		DNSName string
	}
	CurrentTailnet *struct {
		MagicDNSEnabled bool
	}
	CertDomains []string
}

// ServeConfig is the part of `tailscale serve status --json` that remote access reads. A serve started in the
// foreground appears under Foreground, keyed by its session.
type ServeConfig struct {
	TCP         map[string]json.RawMessage
	Web         map[string]webServer
	AllowFunnel map[string]bool
	Foreground  map[string]*ServeConfig
}

type webServer struct {
	Handlers map[string]struct {
		Proxy string
		Path  string
		Text  string
	}
}

// ServeStatus reads the node's serve configuration.
func (c CLI) ServeStatus(ctx context.Context) (ServeConfig, error) {
	output, err := c.Exec(ctx, "serve", "status", "--json")
	if err != nil {
		return ServeConfig{}, err
	}
	var config ServeConfig
	if err := json.Unmarshal(output, &config); err != nil {
		return ServeConfig{}, fmt.Errorf("tailscale serve status --json gave no JSON: %w", err)
	}
	return config, nil
}

// all returns the configuration and every foreground one below it.
func (s ServeConfig) all() []ServeConfig {
	configs := []ServeConfig{s}
	for _, foreground := range s.Foreground {
		if foreground != nil {
			configs = append(configs, foreground.all()...)
		}
	}
	return configs
}

// FunnelPorts lists every host and port Funnel is on for, at the top level and under Foreground.
func (s ServeConfig) FunnelPorts() []string {
	ports := []string{}
	for _, config := range s.all() {
		for hostPort, on := range config.AllowFunnel {
			if on {
				ports = append(ports, hostPort)
			}
		}
	}
	sort.Strings(ports)
	return ports
}

// handlers lists what answers on the serve port: a TCP handler of the port, or a web handler of any name on it.
func (s ServeConfig) handlers() []string {
	found := []string{}
	for _, config := range s.all() {
		if _, ok := config.TCP[ServePort]; ok {
			found = append(found, "tcp:"+ServePort)
		}
		for hostPort, web := range config.Web {
			if !strings.HasSuffix(hostPort, ":"+ServePort) {
				continue
			}
			for path, handler := range web.Handlers {
				found = append(found, hostPort+path+" -> "+handler.Proxy)
			}
			if len(web.Handlers) == 0 {
				found = append(found, hostPort)
			}
		}
	}
	sort.Strings(found)
	return found
}

// Ours reports whether the serve port holds exactly the handler Kode Stream started: one web handler, for the
// machine's own name, at the root, that forwards to target, and no TCP forward. Anything more or anything else is not
// ours.
func (s ServeConfig) Ours(node Node, target string) bool {
	web := 0
	for _, config := range s.all() {
		// The port's TCP entry may only say that the web handler answers it over HTTPS. A forward of the raw
		// connection is another handler, and it would pass a caller's own headers.
		if raw, ok := config.TCP[ServePort]; ok {
			var tcp struct {
				HTTPS        bool
				TCPForward   string
				TerminateTLS string
			}
			if err := json.Unmarshal(raw, &tcp); err != nil || !tcp.HTTPS || tcp.TCPForward != "" || tcp.TerminateTLS != "" {
				return false
			}
		}
		for hostPort, server := range config.Web {
			if !strings.HasSuffix(hostPort, ":"+ServePort) {
				continue
			}
			if hostPort != node.hostPort() || len(server.Handlers) != 1 {
				return false
			}
			handler, ok := server.Handlers["/"]
			if !ok || handler.Proxy != target || handler.Path != "" || handler.Text != "" {
				return false
			}
			web++
		}
	}
	return web == 1
}

// Preflight checks the Tailscale client before remote access starts, and returns this machine's name. Each refusal
// says what to do next. It changes nothing.
func (c CLI) Preflight(ctx context.Context) (Node, error) {
	version, err := c.Version(ctx)
	if err != nil {
		return Node{}, fmt.Errorf("cannot read the Tailscale client's version: %w. Check that Tailscale is installed and running", err)
	}
	if !atLeast(version, MinimumVersion) {
		return Node{}, fmt.Errorf("the Tailscale client is %s, and remote access needs %s or newer: update Tailscale, then start again", version, MinimumVersion)
	}
	output, err := c.Exec(ctx, "status", "--json")
	if err != nil {
		return Node{}, fmt.Errorf("cannot read the Tailscale status: %w. Check that Tailscale is running", err)
	}
	var state status
	if err := json.Unmarshal(output, &state); err != nil {
		return Node{}, fmt.Errorf("tailscale status --json gave no JSON: %w", err)
	}
	if state.BackendState != "Running" {
		return Node{}, fmt.Errorf("Tailscale is %q, not Running: connect this machine to your tailnet, then start again", state.BackendState)
	}
	if state.CurrentTailnet == nil || !state.CurrentTailnet.MagicDNSEnabled {
		return Node{}, errors.New("MagicDNS is off for your tailnet: turn it on in the admin console under DNS, then start again")
	}
	node := Node{}
	if state.Self != nil {
		node.Name = strings.ToLower(strings.TrimSuffix(strings.TrimSpace(state.Self.DNSName), "."))
	}
	if node.Name == "" || !strings.Contains(node.Name, ".") {
		return Node{}, errors.New("Tailscale gave this machine no MagicDNS name: check `tailscale status`, then start again")
	}
	certificate := false
	for _, domain := range state.CertDomains {
		certificate = certificate || strings.EqualFold(strings.TrimSuffix(domain, "."), node.Name)
	}
	if !certificate {
		return Node{}, fmt.Errorf("HTTPS certificates are off for %s: turn them on in the admin console under DNS, then start again. Turning them on publishes the machine's name in the public certificate ledger", node.Name)
	}
	serve, err := c.ServeStatus(ctx)
	if err != nil {
		return Node{}, fmt.Errorf("cannot read the serve configuration: %w", err)
	}
	if ports := serve.FunnelPorts(); len(ports) > 0 {
		return Node{}, fmt.Errorf("Funnel is on for %s, and Kode Stream never serves beside Funnel: turn it off with `tailscale funnel reset`, then start again", strings.Join(ports, ", "))
	}
	if handlers := serve.handlers(); len(handlers) > 0 {
		return Node{}, fmt.Errorf("port %s of %s already has a serve handler (%s), and Kode Stream never reuses or replaces one: remove it with `tailscale serve --https=%s off`, or `tailscale serve reset` to clear every handler, then start again", ServePort, node.Name, strings.Join(handlers, "; "), ServePort)
	}
	return node, nil
}

// ServeArgs are the arguments of the serve that forwards the machine's HTTPS port to the remote listener. It runs in
// the foreground, so its configuration ends with its process.
func ServeArgs(target string) []string {
	return []string{"serve", "--https=" + ServePort, target}
}

// Device is what `tailscale whois --json` says about an address of the tailnet.
type Device struct {
	ID     string
	Name   string
	Login  string
	Tagged bool
}

type whois struct {
	Node *struct {
		ID           json.Number
		StableID     string
		Name         string
		ComputedName string
		Tags         []string
	}
	UserProfile *struct {
		LoginName string
	}
}

// Whois asks which device holds an address of the tailnet and whose it is. A tagged device belongs to no person.
func (c CLI) Whois(ctx context.Context, address string) (Device, error) {
	output, err := c.Exec(ctx, "whois", "--json", address)
	if err != nil {
		return Device{}, err
	}
	var answer whois
	if err := json.Unmarshal(output, &answer); err != nil {
		return Device{}, fmt.Errorf("tailscale whois --json gave no JSON: %w", err)
	}
	if answer.Node == nil {
		return Device{}, errors.New("tailscale whois named no device")
	}
	device := Device{ID: answer.Node.StableID, Name: answer.Node.ComputedName, Tagged: len(answer.Node.Tags) > 0}
	if device.ID == "" {
		device.ID = answer.Node.ID.String()
	}
	if device.Name == "" {
		device.Name, _, _ = strings.Cut(strings.TrimSuffix(answer.Node.Name, "."), ".")
	}
	if answer.UserProfile != nil {
		device.Login = strings.ToLower(strings.TrimSpace(answer.UserProfile.LoginName))
	}
	return device, nil
}
