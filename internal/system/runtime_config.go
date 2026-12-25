package system

import (
	"fmt"
	"kode-stream/internal/common/environ"
	"net/netip"
	"slices"
	"strings"

	"kode-stream/internal/common/models"
	"kode-stream/internal/workspace/settingsfile"
)

const (
	EnvAuthMode          = "KS_AUTH_MODE"
	EnvDisable           = "KS_DISABLE"
	EnvBindAddress       = "KS_BIND_ADDR"
	EnvCookieSecret      = "KS_COOKIE_SECRET"
	EnvOIDCIssuer        = "KS_OIDC_ISSUER"
	EnvOIDCClientID      = "KS_OIDC_CLIENT_ID"
	EnvOIDCClientSecret  = "KS_OIDC_CLIENT_SECRET"
	EnvPublicURL         = "KS_PUBLIC_URL"
	EnvAdminUsers        = "KS_ADMIN_USERS"
	EnvEditorUsers       = "KS_EDITOR_USERS"
	EnvTrustedProxyCIDRs = "KS_TRUSTED_PROXY_CIDRS"
	// EnvProxySignatureKey is OAuth2 Proxy's signature_key, in the proxy's own form: sha256:<key>.
	EnvProxySignatureKey = "KS_PROXY_SIGNATURE_KEY"
	EnvWorkspacesFile    = "KS_WORKSPACES_FILE"
	// EnvProvidersFile names the providers file: the values of the provider profiles the deployment uses.
	EnvProvidersFile = "KS_PROVIDERS_FILE"
	// EnvAllowedRemotes lists the remotes an admin may add as a hosted workspace, beside the workspaces file.
	EnvAllowedRemotes = "KS_ALLOWED_REMOTES"
	// EnvAllowedHosts lists more Host names the local listener of a server nobody signs in to answers to, beside the
	// loopback names.
	EnvAllowedHosts = "KS_ALLOWED_HOSTS"
	// EnvTailscaleUsers lists the Tailscale logins that may pair a browser and use a remote session. A server with a
	// login here opens remote access through Tailscale serve, and a server with none has no remote access.
	EnvTailscaleUsers = "KS_TAILSCALE_USERS"
)

const (
	// AuthModeNone is a server nobody signs in to. Whoever reaches it acts as an admin.
	AuthModeNone = "none"
	// AuthModeOAuth2Proxy is a server with sign-in: OAuth2 Proxy signs each person in and the server reads the identity.
	AuthModeOAuth2Proxy = "oauth2_proxy"
)

// A server with sign-in holds a model credential and a push token for everyone who signs in, so these capabilities are off
// for every role there. KS_DISABLE turns more off. It never turns one of these on.
var signInOff = []models.Capability{
	models.CapabilityTerminal,
	models.CapabilityAI,
	models.CapabilityGit,
	models.CapabilityWrite,
	models.CapabilityHost,
	models.CapabilityVerification,
	models.CapabilityWorkspaceRegistration,
	models.CapabilityChat,
}

// Disableable lists the capabilities KS_DISABLE may name. Read and system stay on: a role limits them.
var Disableable = []models.Capability{
	models.CapabilityTerminal,
	models.CapabilityAI,
	models.CapabilityGit,
	models.CapabilityWrite,
	models.CapabilityHost,
	models.CapabilityVerification,
	models.CapabilityWorkspaceRegistration,
	models.CapabilityHarness,
	models.CapabilityChat,
}

// AllCapabilities lists every capability a route can declare.
var AllCapabilities = append([]models.Capability{models.CapabilityRead, models.CapabilitySystem}, Disableable...)

type RuntimeConfig struct {
	// AuthMode is AuthModeNone or AuthModeOAuth2Proxy.
	AuthMode string `json:"-"`
	// Disabled holds the capabilities KS_DISABLE turns off.
	Disabled          []models.Capability `json:"-"`
	BindAddress       string              `json:"bindAddress"`
	CookieSecret      string              `json:"-"`
	OIDCIssuer        string              `json:"-"`
	OIDCClientID      string              `json:"-"`
	OIDCClientSecret  string              `json:"-"`
	PublicURL         string              `json:"-"`
	AdminUsers        []string            `json:"-"`
	EditorUsers       []string            `json:"-"`
	TrustedProxyCIDRs []string            `json:"-"`
	ProxySignatureKey string              `json:"-"`
	WorkspacesFile    string              `json:"-"`
	ProvidersFile     string              `json:"-"`
	AllowedRemotes    []string            `json:"-"`
	// AllowedHosts holds the names of KS_ALLOWED_HOSTS, lower-case and without a port.
	AllowedHosts []string `json:"-"`
	// TailscaleUsers holds the logins of KS_TAILSCALE_USERS, lower-case. One login or more turns remote access on.
	TailscaleUsers []string `json:"-"`
	// HeldEngines lists the engines that count: those KS_ENGINES names, or every engine of the code.
	HeldEngines []string `json:"-"`
}

// SignIn reports a server with sign-in: people sign in through OAuth2 Proxy.
func (c RuntimeConfig) SignIn() bool { return c.AuthMode == AuthModeOAuth2Proxy }

// RemoteAccess reports a server that opens remote access: a second loopback listener that only Tailscale serve
// forwards to. The login list is the switch, so no server opens it for nobody.
func (c RuntimeConfig) RemoteAccess() bool { return len(c.TailscaleUsers) > 0 }

// Capabilities is what a person with this role may do on this server: every capability, minus the fixed set of a
// server with sign-in, minus KS_DISABLE, then the role. Where nobody signs in, everyone is an admin.
func (c RuntimeConfig) Capabilities(role models.Role) map[models.Capability]bool {
	result := make(map[models.Capability]bool, len(AllCapabilities))
	for _, capability := range AllCapabilities {
		result[capability] = true
	}
	if c.SignIn() {
		for _, capability := range signInOff {
			result[capability] = false
		}
	} else {
		role = models.RoleAdmin
	}
	for _, capability := range c.Disabled {
		result[capability] = false
	}
	for capability := range result {
		if !roleGrants(role, capability) {
			result[capability] = false
		}
	}
	return result
}

// HostedCapabilities is what a person may do in a hosted workspace: a hosted workspace takes what a server with sign-in
// takes, on every server.
func (c RuntimeConfig) HostedCapabilities(role models.Role) map[models.Capability]bool {
	return Hosted(c.Capabilities(role))
}

// Hosted turns off, in a copy of granted, every capability a server with sign-in keeps off.
func Hosted(granted map[models.Capability]bool) map[models.Capability]bool {
	result := make(map[models.Capability]bool, len(granted))
	for capability, allowed := range granted {
		result[capability] = allowed
	}
	for _, capability := range signInOff {
		result[capability] = false
	}
	return result
}

// A viewer reads. An editor also changes, and an admin also reaches the server's own settings.
func roleGrants(role models.Role, capability models.Capability) bool {
	switch role {
	case models.RoleAdmin:
		return true
	case models.RoleEditor:
		return capability != models.CapabilitySystem
	default:
		return capability == models.CapabilityRead
	}
}

func ResolveRuntimeConfig() (RuntimeConfig, error) {
	return ResolveRuntimeConfigFromEnv(environ.Get)
}

func ResolveRuntimeConfigFromEnv(getenv func(string) string) (RuntimeConfig, error) {
	authMode := strings.ToLower(strings.TrimSpace(getenv(EnvAuthMode)))
	if authMode == "" {
		authMode = AuthModeNone
	}
	if authMode != AuthModeNone && authMode != AuthModeOAuth2Proxy {
		return RuntimeConfig{}, fmt.Errorf("%s must be none or oauth2_proxy, not %q", EnvAuthMode, authMode)
	}
	disabled, err := parseDisable(getenv(EnvDisable))
	if err != nil {
		return RuntimeConfig{}, err
	}
	held, err := settingsfile.HeldEngines(getenv)
	if err != nil {
		return RuntimeConfig{}, err
	}
	allowedHosts, err := parseAllowedHosts(getenv(EnvAllowedHosts))
	if err != nil {
		return RuntimeConfig{}, err
	}
	bindAddress := strings.TrimSpace(getenv(EnvBindAddress))
	if bindAddress == "" {
		bindAddress = "127.0.0.1"
	}
	return RuntimeConfig{
		AuthMode:          authMode,
		Disabled:          disabled,
		BindAddress:       bindAddress,
		CookieSecret:      strings.TrimSpace(getenv(EnvCookieSecret)),
		OIDCIssuer:        strings.TrimSpace(getenv(EnvOIDCIssuer)),
		OIDCClientID:      strings.TrimSpace(getenv(EnvOIDCClientID)),
		OIDCClientSecret:  strings.TrimSpace(getenv(EnvOIDCClientSecret)),
		PublicURL:         strings.TrimRight(strings.TrimSpace(getenv(EnvPublicURL)), "/"),
		AdminUsers:        splitList(getenv(EnvAdminUsers)),
		EditorUsers:       splitList(getenv(EnvEditorUsers)),
		TrustedProxyCIDRs: splitList(getenv(EnvTrustedProxyCIDRs)),
		ProxySignatureKey: strings.TrimSpace(getenv(EnvProxySignatureKey)),
		WorkspacesFile:    strings.TrimSpace(getenv(EnvWorkspacesFile)),
		ProvidersFile:     strings.TrimSpace(getenv(EnvProvidersFile)),
		AllowedRemotes:    splitList(getenv(EnvAllowedRemotes)),
		AllowedHosts:      allowedHosts,
		TailscaleUsers:    splitList(strings.ToLower(getenv(EnvTailscaleUsers))),
		HeldEngines:       held,
	}, nil
}

func parseDisable(value string) ([]models.Capability, error) {
	disabled := []models.Capability{}
	for _, name := range splitList(strings.ToLower(value)) {
		capability := models.Capability(name)
		if !slices.Contains(Disableable, capability) {
			names := make([]string, 0, len(Disableable))
			for _, known := range Disableable {
				names = append(names, string(known))
			}
			return nil, fmt.Errorf("%s names %q, which is not a capability: use %s", EnvDisable, name, strings.Join(names, ", "))
		}
		if !slices.Contains(disabled, capability) {
			disabled = append(disabled, capability)
		}
	}
	return disabled, nil
}

// ValidateRemoteConfig checks what remote access needs. Only a server nobody signs in to, bound to loopback, takes it:
// a server with sign-in has its own way in, and a server on another address is already reachable without Tailscale.
// A server with no login in the list has no remote access, and nothing here applies to it.
func ValidateRemoteConfig(config RuntimeConfig) error {
	if !config.RemoteAccess() {
		return nil
	}
	if config.SignIn() {
		return fmt.Errorf("remote access through Tailscale (%s) runs only on a server nobody signs in to: unset it, or set %s=%s", EnvTailscaleUsers, EnvAuthMode, AuthModeNone)
	}
	if !loopbackBind(config.BindAddress) {
		return fmt.Errorf("remote access through Tailscale (%s) needs a loopback %s, and it is %q: unset it or set 127.0.0.1", EnvTailscaleUsers, EnvBindAddress, config.BindAddress)
	}
	for _, login := range config.TailscaleUsers {
		if strings.ContainsAny(login, " \t*") || !strings.Contains(login, "@") {
			return fmt.Errorf("%s names %q, which is not a Tailscale login: give whole logins such as name@example.com", EnvTailscaleUsers, login)
		}
	}
	return nil
}

func loopbackBind(address string) bool {
	host := strings.Trim(strings.TrimSpace(address), "[]")
	if host == "localhost" {
		return true
	}
	ip, err := netip.ParseAddr(host)
	return err == nil && ip.IsLoopback()
}

// parseAllowedHosts reads KS_ALLOWED_HOSTS. Each entry is one host name or one IP address: no scheme, port, path or
// wildcard, because the Host check compares whole names.
func parseAllowedHosts(value string) ([]string, error) {
	hosts := []string{}
	for _, entry := range splitList(strings.ToLower(value)) {
		name := strings.TrimSuffix(strings.TrimPrefix(entry, "["), "]")
		if _, err := netip.ParseAddr(name); err != nil && !validHostName(name) {
			return nil, fmt.Errorf("%s names %q, which is not a host name or an IP address: give names such as kode-stream.test, by comma, with no scheme, port or wildcard", EnvAllowedHosts, entry)
		}
		if !slices.Contains(hosts, name) {
			hosts = append(hosts, name)
		}
	}
	return hosts, nil
}

func validHostName(name string) bool {
	if name == "" || len(name) > 253 {
		return false
	}
	for _, label := range strings.Split(name, ".") {
		if label == "" || len(label) > 63 || strings.HasPrefix(label, "-") || strings.HasSuffix(label, "-") {
			return false
		}
		for _, char := range label {
			if !(char >= 'a' && char <= 'z') && !(char >= '0' && char <= '9') && char != '-' {
				return false
			}
		}
	}
	return true
}

// ValidateSignInConfig checks the settings a server with sign-in needs. A server nobody signs in to needs none of them.
func ValidateSignInConfig(config RuntimeConfig) error {
	if !config.SignIn() {
		return nil
	}
	missing := []string{}
	if config.PublicURL == "" {
		missing = append(missing, EnvPublicURL)
	}
	if config.CookieSecret == "" {
		missing = append(missing, EnvCookieSecret)
	}
	if len(config.TrustedProxyCIDRs) == 0 {
		missing = append(missing, EnvTrustedProxyCIDRs)
	}
	for _, cidr := range config.TrustedProxyCIDRs {
		prefix, err := netip.ParsePrefix(cidr)
		if err != nil {
			return fmt.Errorf("%s contains invalid CIDR %q", EnvTrustedProxyCIDRs, cidr)
		}
		if prefix.Bits() == 0 {
			return fmt.Errorf("%s must not contain catch-all CIDR %q", EnvTrustedProxyCIDRs, cidr)
		}
	}
	// An agent runs beside the server and shares its address, so the address alone proves no proxy.
	if config.ProxySignatureKey == "" {
		missing = append(missing, EnvProxySignatureKey)
	} else if key, ok := strings.CutPrefix(config.ProxySignatureKey, "sha256:"); !ok || len(key) < 32 {
		return fmt.Errorf("%s must be sha256:<key> with a key of 32 characters or more, the same value as the proxy's signature_key", EnvProxySignatureKey)
	}
	if len(config.AdminUsers) == 0 {
		missing = append(missing, EnvAdminUsers)
	}
	// Nobody registers a workspace on a server with sign-in, so its workspaces come from the file. An admin adds more
	// only from KS_ALLOWED_REMOTES.
	if config.WorkspacesFile == "" {
		missing = append(missing, EnvWorkspacesFile)
	}
	if len(missing) > 0 {
		return fmt.Errorf("%s=%s requires %s", EnvAuthMode, AuthModeOAuth2Proxy, strings.Join(missing, ", "))
	}
	return nil
}

func splitList(value string) []string {
	parts := strings.Split(value, ",")
	result := make([]string, 0, len(parts))
	for _, part := range parts {
		item := strings.TrimSpace(part)
		if item != "" {
			result = append(result, item)
		}
	}
	return result
}
