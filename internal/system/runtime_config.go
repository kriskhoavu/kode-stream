package system

import (
	"fmt"
	"kode-stream/internal/common/environ"
	"net/netip"
	"strings"

	"kode-stream/internal/common/models"
)

const (
	EnvRuntimeMode       = "KODE_STREAM_MODE"
	EnvAuthMode          = "KODE_STREAM_AUTH_MODE"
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

// A Cloud server is the headless server. Start refuses this variable so that a stale setting is not ignored.
const envCloudProfile = "KODE_STREAM_CLOUD_PROFILE"

type RuntimeConfig struct {
	Mode              models.RuntimeMode         `json:"mode"`
	AuthMode          string                     `json:"-"`
	BindAddress       string                     `json:"bindAddress"`
	CookieSecret      string                     `json:"-"`
	OIDCIssuer        string                     `json:"-"`
	OIDCClientID      string                     `json:"-"`
	OIDCClientSecret  string                     `json:"-"`
	PublicURL         string                     `json:"-"`
	AdminUsers        []string                   `json:"-"`
	EditorUsers       []string                   `json:"-"`
	TrustedProxyCIDRs []string                   `json:"-"`
	ProxySignatureKey string                     `json:"-"`
	WorkspacesFile    string                     `json:"-"`
	ProvidersFile     string                     `json:"-"`
	User              *models.CloudUser          `json:"user,omitempty"`
	Role              models.CloudRole           `json:"role"`
	Capabilities      map[models.Capability]bool `json:"capabilities"`
}

func ResolveRuntimeConfig() (RuntimeConfig, error) {
	return ResolveRuntimeConfigFromEnv(environ.Get)
}

func ResolveRuntimeConfigFromEnv(getenv func(string) string) (RuntimeConfig, error) {
	mode := models.RuntimeMode(strings.ToLower(strings.TrimSpace(getenv(EnvRuntimeMode))))
	if mode == "" {
		mode = models.RuntimeModeLocal
	}
	if mode != models.RuntimeModeLocal && mode != models.RuntimeModeCloud {
		return RuntimeConfig{}, fmt.Errorf("%s must be local or cloud", EnvRuntimeMode)
	}

	bindAddress := strings.TrimSpace(getenv(EnvBindAddress))
	if bindAddress == "" {
		if mode == models.RuntimeModeCloud {
			bindAddress = "0.0.0.0"
		} else {
			bindAddress = "127.0.0.1"
		}
	}

	if strings.TrimSpace(getenv(envCloudProfile)) != "" {
		return RuntimeConfig{}, fmt.Errorf("%s is not a setting: unset it. %s=cloud is the headless server", envCloudProfile, EnvRuntimeMode)
	}

	config := RuntimeConfig{
		Mode:              mode,
		AuthMode:          strings.TrimSpace(getenv(EnvAuthMode)),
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
		Role:              models.CloudRoleAdmin,
		Capabilities:      defaultCapabilities(mode),
	}
	if mode == models.RuntimeModeLocal {
		if config.WorkspacesFile != "" {
			return RuntimeConfig{}, fmt.Errorf("%s requires %s=cloud", EnvWorkspacesFile, EnvRuntimeMode)
		}
		config.AuthMode = "local"
		return config, nil
	}
	if config.AuthMode == "" {
		config.AuthMode = "oauth2_proxy"
	}
	config.Role = ""
	return config, nil
}

func ValidateCloudRuntimeConfig(config RuntimeConfig) error {
	if config.Mode != models.RuntimeModeCloud {
		return nil
	}
	missing := []string{}
	if config.PublicURL == "" {
		missing = append(missing, EnvPublicURL)
	}
	if config.CookieSecret == "" {
		missing = append(missing, EnvCookieSecret)
	}
	switch config.AuthMode {
	case "oauth2_proxy":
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
	default:
		return fmt.Errorf("cloud mode %s must be oauth2_proxy; app_oidc is not implemented", EnvAuthMode)
	}
	if len(config.AdminUsers) == 0 {
		missing = append(missing, EnvAdminUsers)
	}
	if config.WorkspacesFile == "" {
		missing = append(missing, EnvWorkspacesFile)
	}
	if len(missing) > 0 {
		return fmt.Errorf("cloud mode requires %s", strings.Join(missing, ", "))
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

func defaultCapabilities(mode models.RuntimeMode) map[models.Capability]bool {
	capabilities := map[models.Capability]bool{
		models.CapabilityRead:                  true,
		models.CapabilityWrite:                 true,
		models.CapabilityWorkspaceRegistration: true,
		models.CapabilityGit:                   true,
		models.CapabilitySystem:                true,
		models.CapabilityTerminal:              true,
		models.CapabilityAI:                    true,
		models.CapabilityRuntime:               true,
		models.CapabilityVerification:          true,
		models.CapabilityHarness:               true,
	}
	if mode == models.RuntimeModeCloud {
		capabilities[models.CapabilitySystem] = false
		capabilities[models.CapabilityTerminal] = false
		capabilities[models.CapabilityAI] = false
		capabilities[models.CapabilityRuntime] = false
		capabilities[models.CapabilityVerification] = false
		capabilities[models.CapabilityHarness] = false
		capabilities[models.CapabilityGit] = false
		capabilities[models.CapabilityWrite] = false
	}
	return capabilities
}
