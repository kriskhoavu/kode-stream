package system

import (
	"fmt"
	"kode-stream/internal/common/environ"
	"net/netip"
	"slices"
	"strings"

	"kode-stream/internal/common/models"
)

const (
	EnvAuthMode          = "KODE_STREAM_AUTH_MODE"
	EnvDisable           = "KODE_STREAM_DISABLE"
	EnvBindAddress       = "KODE_STREAM_BIND_ADDR"
	EnvCookieSecret      = "KODE_STREAM_COOKIE_SECRET"
	EnvOIDCIssuer        = "KODE_STREAM_OIDC_ISSUER"
	EnvOIDCClientID      = "KODE_STREAM_OIDC_CLIENT_ID"
	EnvOIDCClientSecret  = "KODE_STREAM_OIDC_CLIENT_SECRET"
	EnvPublicURL         = "KODE_STREAM_PUBLIC_URL"
	EnvAdminUsers        = "KODE_STREAM_ADMIN_USERS"
	EnvEditorUsers       = "KODE_STREAM_EDITOR_USERS"
	EnvTrustedProxyCIDRs = "KODE_STREAM_TRUSTED_PROXY_CIDRS"
	// EnvProxySignatureKey is OAuth2 Proxy's signature_key, in the proxy's own form: sha256:<key>.
	EnvProxySignatureKey = "KODE_STREAM_PROXY_SIGNATURE_KEY"
	EnvWorkspacesFile    = "KODE_STREAM_WORKSPACES_FILE"
	// EnvProvidersFile names the providers file: the values of the provider profiles the deployment uses.
	EnvProvidersFile = "KODE_STREAM_PROVIDERS_FILE"
)

const (
	// AuthModeNone is a server nobody signs in to. Whoever reaches it acts as an admin.
	AuthModeNone = "none"
	// AuthModeOAuth2Proxy is a shared server: OAuth2 Proxy signs each person in and the server reads the identity.
	AuthModeOAuth2Proxy = "oauth2_proxy"
)

// Start refuses these variables so that a stale setting is not ignored.
const (
	envRemovedMode  = "KODE_STREAM_MODE"
	envCloudProfile = "KODE_STREAM_CLOUD_PROFILE"
)

// A shared server holds a model credential and a push token for everyone who signs in, so these capabilities are off
// for every role there. KODE_STREAM_DISABLE turns more off. It never turns one of these on.
var sharedServerOff = []models.Capability{
	models.CapabilityTerminal,
	models.CapabilityAI,
	models.CapabilityGit,
	models.CapabilityWrite,
	models.CapabilityHost,
	models.CapabilityVerification,
	models.CapabilityWorkspaceRegistration,
}

// Disableable lists the capabilities KODE_STREAM_DISABLE may name. Read and system stay on: a role limits them.
var Disableable = []models.Capability{
	models.CapabilityTerminal,
	models.CapabilityAI,
	models.CapabilityGit,
	models.CapabilityWrite,
	models.CapabilityHost,
	models.CapabilityVerification,
	models.CapabilityWorkspaceRegistration,
	models.CapabilityHarness,
}

// AllCapabilities lists every capability a route can declare.
var AllCapabilities = append([]models.Capability{models.CapabilityRead, models.CapabilitySystem}, Disableable...)

type RuntimeConfig struct {
	// AuthMode is AuthModeNone or AuthModeOAuth2Proxy.
	AuthMode string `json:"-"`
	// Disabled holds the capabilities KODE_STREAM_DISABLE turns off.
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
}

// SignIn reports a shared server: people sign in through OAuth2 Proxy.
func (c RuntimeConfig) SignIn() bool { return c.AuthMode == AuthModeOAuth2Proxy }

// Capabilities is what a person with this role may do on this server: every capability, minus a shared server's
// fixed set, minus KODE_STREAM_DISABLE, then the role. Where nobody signs in, everyone is an admin.
func (c RuntimeConfig) Capabilities(role models.CloudRole) map[models.Capability]bool {
	result := make(map[models.Capability]bool, len(AllCapabilities))
	for _, capability := range AllCapabilities {
		result[capability] = true
	}
	if c.SignIn() {
		for _, capability := range sharedServerOff {
			result[capability] = false
		}
	} else {
		role = models.CloudRoleAdmin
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

// HostedCapabilities is what a person may do in a hosted workspace: a hosted workspace takes what a shared server
// takes, on every server.
func (c RuntimeConfig) HostedCapabilities(role models.CloudRole) map[models.Capability]bool {
	return Hosted(c.Capabilities(role))
}

// Hosted turns off, in a copy of granted, every capability a shared server keeps off.
func Hosted(granted map[models.Capability]bool) map[models.Capability]bool {
	result := make(map[models.Capability]bool, len(granted))
	for capability, allowed := range granted {
		result[capability] = allowed
	}
	for _, capability := range sharedServerOff {
		result[capability] = false
	}
	return result
}

// A viewer reads. An editor also changes, and an admin also reaches the server's own settings.
func roleGrants(role models.CloudRole, capability models.Capability) bool {
	switch role {
	case models.CloudRoleAdmin:
		return true
	case models.CloudRoleEditor:
		return capability != models.CapabilitySystem
	default:
		return capability == models.CapabilityRead
	}
}

func ResolveRuntimeConfig() (RuntimeConfig, error) {
	return ResolveRuntimeConfigFromEnv(environ.Get)
}

func ResolveRuntimeConfigFromEnv(getenv func(string) string) (RuntimeConfig, error) {
	if strings.TrimSpace(getenv(envRemovedMode)) != "" {
		return RuntimeConfig{}, fmt.Errorf("%s is not a setting: unset it. A server is described by %s (none or oauth2_proxy), %s (a list of capabilities to turn off) and %s", envRemovedMode, EnvAuthMode, EnvDisable, EnvWorkspacesFile)
	}
	if strings.TrimSpace(getenv(envCloudProfile)) != "" {
		return RuntimeConfig{}, fmt.Errorf("%s is not a setting: unset it. %s=oauth2_proxy is a shared server", envCloudProfile, EnvAuthMode)
	}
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

// ValidateSignInConfig checks the settings a shared server needs. A server nobody signs in to needs none of them.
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
	// Nobody registers a workspace on a shared server, so its workspaces come from the file.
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
