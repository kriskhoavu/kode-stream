package system

import (
	"strings"
	"testing"

	"kode-stream/internal/common/models"
)

func env(values map[string]string) func(string) string {
	return func(key string) string { return values[key] }
}

func TestResolveRuntimeConfigDefaultsToNoSignInOnLoopback(t *testing.T) {
	config, err := ResolveRuntimeConfigFromEnv(env(nil))
	if err != nil {
		t.Fatal(err)
	}
	if config.AuthMode != AuthModeNone || config.SignIn() || config.BindAddress != "127.0.0.1" {
		t.Fatalf("config = %#v", config)
	}
	for _, capability := range AllCapabilities {
		if !config.Capabilities(models.CloudRoleViewer)[capability] {
			t.Errorf("capability %s is off on a server nobody signs in to", capability)
		}
	}
}

func TestResolveRuntimeConfigReadsASharedServer(t *testing.T) {
	config, err := ResolveRuntimeConfigFromEnv(env(map[string]string{
		EnvAuthMode:          "oauth2_proxy",
		EnvCookieSecret:      "secret",
		EnvPublicURL:         "https://kode-stream.example.com/",
		EnvAdminUsers:        "admin@example.com, subject-1",
		EnvEditorUsers:       "editor@example.com",
		EnvTrustedProxyCIDRs: "10.0.0.0/8",
		EnvWorkspacesFile:    "/etc/kode-stream/workspaces.yaml",
		EnvProxySignatureKey: "sha256:fixture-proxy-signature-key-0123456789",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if !config.SignIn() || config.BindAddress != "127.0.0.1" || config.PublicURL != "https://kode-stream.example.com" || len(config.AdminUsers) != 2 || len(config.EditorUsers) != 1 {
		t.Fatalf("config = %#v", config)
	}
	if err := ValidateSignInConfig(config); err != nil {
		t.Fatal(err)
	}
}

// A shared server keeps its fixed set off for every role. The roles grant read, harness and system.
func TestASharedServerGrantsOnlyReadHarnessAndSystem(t *testing.T) {
	config := RuntimeConfig{AuthMode: AuthModeOAuth2Proxy}
	cases := map[models.CloudRole][]models.Capability{
		models.CloudRoleViewer: {models.CapabilityRead},
		models.CloudRoleEditor: {models.CapabilityRead, models.CapabilityHarness},
		models.CloudRoleAdmin:  {models.CapabilityRead, models.CapabilityHarness, models.CapabilitySystem},
	}
	for role, granted := range cases {
		capabilities := config.Capabilities(role)
		for _, capability := range AllCapabilities {
			want := false
			for _, item := range granted {
				want = want || item == capability
			}
			if capabilities[capability] != want {
				t.Errorf("role %s capability %s = %v, want %v", role, capability, capabilities[capability], want)
			}
		}
	}
}

func TestDisableTurnsCapabilitiesOffAndNeverOn(t *testing.T) {
	config, err := ResolveRuntimeConfigFromEnv(env(map[string]string{EnvDisable: "terminal, Git,terminal"}))
	if err != nil {
		t.Fatal(err)
	}
	capabilities := config.Capabilities(models.CloudRoleAdmin)
	if capabilities[models.CapabilityTerminal] || capabilities[models.CapabilityGit] || !capabilities[models.CapabilityAI] || !capabilities[models.CapabilityWrite] {
		t.Fatalf("capabilities = %#v", capabilities)
	}
	if len(config.Disabled) != 2 {
		t.Fatalf("disabled = %#v", config.Disabled)
	}
	shared := RuntimeConfig{AuthMode: AuthModeOAuth2Proxy, Disabled: []models.Capability{models.CapabilityHarness}}
	if got := shared.Capabilities(models.CloudRoleAdmin); got[models.CapabilityHarness] || got[models.CapabilityTerminal] || !got[models.CapabilitySystem] {
		t.Fatalf("shared server with harness disabled = %#v", got)
	}
}

func TestDisableRefusesAnUnknownName(t *testing.T) {
	for _, name := range []string{"terminals", "read", "system", "runtime"} {
		_, err := ResolveRuntimeConfigFromEnv(env(map[string]string{EnvDisable: "ai," + name}))
		if err == nil || !strings.Contains(err.Error(), EnvDisable) || !strings.Contains(err.Error(), name) {
			t.Errorf("%s: err = %v", name, err)
		}
	}
}

// A hosted workspace takes what a shared server takes, on every server.
func TestAHostedWorkspaceTakesWhatASharedServerTakes(t *testing.T) {
	local := RuntimeConfig{AuthMode: AuthModeNone}
	shared := RuntimeConfig{AuthMode: AuthModeOAuth2Proxy}
	hosted := local.HostedCapabilities(models.CloudRoleAdmin)
	want := shared.Capabilities(models.CloudRoleAdmin)
	for _, capability := range AllCapabilities {
		if hosted[capability] != want[capability] {
			t.Errorf("hosted %s = %v, want %v", capability, hosted[capability], want[capability])
		}
	}
}

func TestValidateSignInConfigRejectsIncompleteOrUnsafeSettings(t *testing.T) {
	valid := RuntimeConfig{AuthMode: AuthModeOAuth2Proxy, PublicURL: "https://kode-stream.example.com", CookieSecret: "secret", AdminUsers: []string{"admin@example.com"}, TrustedProxyCIDRs: []string{"10.0.0.0/8"}, ProxySignatureKey: "sha256:fixture-proxy-signature-key-0123456789", WorkspacesFile: "/etc/kode-stream/workspaces.yaml"}
	if err := ValidateSignInConfig(valid); err != nil {
		t.Fatalf("valid config refused: %v", err)
	}
	if err := ValidateSignInConfig(RuntimeConfig{AuthMode: AuthModeNone}); err != nil {
		t.Fatalf("a server nobody signs in to needs no sign-in settings: %v", err)
	}
	without := func(edit func(*RuntimeConfig)) RuntimeConfig { config := valid; edit(&config); return config }
	withKey := func(key string) RuntimeConfig { config := valid; config.ProxySignatureKey = key; return config }
	withProxies := func(cidr string) RuntimeConfig {
		config := valid
		config.TrustedProxyCIDRs = []string{cidr}
		return config
	}
	for name, config := range map[string]RuntimeConfig{
		"missing deployment settings": {AuthMode: AuthModeOAuth2Proxy},
		"catch-all IPv4 proxy":        withProxies("0.0.0.0/0"),
		"catch-all IPv6 proxy":        withProxies("::/0"),
		"a short signature key":       withKey("sha256:short"),
		"another signature algorithm": withKey("sha1:fixture-proxy-signature-key-0123456789"),
	} {
		if err := ValidateSignInConfig(config); err == nil {
			t.Fatalf("%s was accepted", name)
		}
	}
	for want, config := range map[string]RuntimeConfig{
		EnvWorkspacesFile:    without(func(c *RuntimeConfig) { c.WorkspacesFile = "" }),
		EnvTrustedProxyCIDRs: without(func(c *RuntimeConfig) { c.TrustedProxyCIDRs = nil }),
		EnvProxySignatureKey: withKey(""),
	} {
		if err := ValidateSignInConfig(config); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("err = %v, want it to name %s", err, want)
		}
	}
}

func TestResolveRuntimeConfigRefusesAnUnknownAuthMode(t *testing.T) {
	for _, mode := range []string{"app_oidc", "basic", "local"} {
		_, err := ResolveRuntimeConfigFromEnv(env(map[string]string{EnvAuthMode: mode}))
		if err == nil || !strings.Contains(err.Error(), EnvAuthMode) {
			t.Errorf("%s: err = %v", mode, err)
		}
	}
}

func TestResolveRuntimeConfigUsesExplicitBindAddress(t *testing.T) {
	config, err := ResolveRuntimeConfigFromEnv(env(map[string]string{EnvBindAddress: "127.0.0.2"}))
	if err != nil {
		t.Fatal(err)
	}
	if config.BindAddress != "127.0.0.2" {
		t.Fatalf("bind address = %q", config.BindAddress)
	}
}

// A stale KODE_STREAM_MODE fails start and names the three settings that replace it.
func TestResolveRuntimeConfigRefusesKodeStreamMode(t *testing.T) {
	for _, mode := range []string{"local", "cloud"} {
		_, err := ResolveRuntimeConfigFromEnv(env(map[string]string{"KODE_STREAM_MODE": mode}))
		if err == nil {
			t.Fatalf("%s was accepted", mode)
		}
		for _, name := range []string{"KODE_STREAM_MODE", EnvAuthMode, EnvDisable, EnvWorkspacesFile} {
			if !strings.Contains(err.Error(), name) {
				t.Errorf("%s: err = %v, want it to name %s", mode, err, name)
			}
		}
	}
}

func TestResolveRuntimeConfigRefusesTheCloudProfileVariable(t *testing.T) {
	_, err := ResolveRuntimeConfigFromEnv(env(map[string]string{envCloudProfile: "headless"}))
	if err == nil || !strings.Contains(err.Error(), "KODE_STREAM_CLOUD_PROFILE") {
		t.Errorf("err = %v, want it to name KODE_STREAM_CLOUD_PROFILE", err)
	}
}

func TestResolveRuntimeConfigTakesTheWorkspacesFileWithoutSignIn(t *testing.T) {
	config, err := ResolveRuntimeConfigFromEnv(env(map[string]string{EnvWorkspacesFile: "/etc/kode-stream/workspaces.yaml"}))
	if err != nil {
		t.Fatal(err)
	}
	if config.SignIn() || config.WorkspacesFile != "/etc/kode-stream/workspaces.yaml" {
		t.Fatalf("config = %#v", config)
	}
}

// The canvas and the route gate share one hosted rule, and it leaves the granted map alone.
func TestHostedTurnsOffTheSharedServerSetInACopy(t *testing.T) {
	granted := (RuntimeConfig{}).Capabilities(models.CloudRoleAdmin)
	hosted := Hosted(granted)
	for _, capability := range sharedServerOff {
		if hosted[capability] {
			t.Fatalf("hosted keeps %s", capability)
		}
		if !granted[capability] {
			t.Fatalf("Hosted changed the granted map at %s", capability)
		}
	}
	if !hosted[models.CapabilityHarness] || !hosted[models.CapabilityRead] {
		t.Fatalf("hosted = %#v, want harness and read on", hosted)
	}
}
