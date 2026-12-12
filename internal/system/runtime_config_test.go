package system

import (
	"strings"
	"testing"

	"kode-stream/internal/common/models"
)

func TestResolveRuntimeConfigDefaultsToLocalLoopback(t *testing.T) {
	config, err := ResolveRuntimeConfigFromEnv(func(string) string { return "" })
	if err != nil {
		t.Fatal(err)
	}
	if config.Mode != models.RuntimeModeLocal || config.BindAddress != "127.0.0.1" {
		t.Fatalf("config = %#v", config)
	}
	if !config.Capabilities[models.CapabilityTerminal] {
		t.Fatalf("local capabilities = %#v", config.Capabilities)
	}
}

func TestResolveRuntimeConfigCloudDefaultsToPublicBind(t *testing.T) {
	config, err := ResolveRuntimeConfigFromEnv(func(key string) string {
		switch key {
		case EnvRuntimeMode:
			return "cloud"
		case EnvCookieSecret:
			return "secret"
		case EnvPublicURL:
			return "https://cloud.example.com/"
		case EnvAdminUsers:
			return "admin@example.com, subject-1"
		case EnvTrustedProxyCIDRs:
			return "10.0.0.0/8"
		case EnvWorkspacesFile:
			return "/etc/kode-stream/workspaces.yaml"
		case EnvProxySignatureKey:
			return "sha256:fixture-proxy-signature-key-0123456789"
		case EnvEditorUsers:
			return "editor@example.com"
		}
		return ""
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(config.EditorUsers) != 1 || config.ProxySignatureKey == "" {
		t.Fatalf("config = %#v", config)
	}
	if config.Mode != models.RuntimeModeCloud || config.BindAddress != "0.0.0.0" {
		t.Fatalf("config = %#v", config)
	}
	if config.Capabilities[models.CapabilityTerminal] || config.Capabilities[models.CapabilityGit] {
		t.Fatalf("cloud capabilities = %#v", config.Capabilities)
	}
	if config.AuthMode != "oauth2_proxy" || config.CookieSecret != "secret" || config.PublicURL != "https://cloud.example.com" || len(config.AdminUsers) != 2 {
		t.Fatalf("cloud auth config = %#v", config)
	}
	if err := ValidateCloudRuntimeConfig(config); err != nil {
		t.Fatal(err)
	}
}

func TestResolveRuntimeConfigCloudRejectsUnimplementedAppOIDC(t *testing.T) {
	config, err := ResolveRuntimeConfigFromEnv(func(key string) string {
		switch key {
		case EnvRuntimeMode:
			return "cloud"
		case EnvAuthMode:
			return "app_oidc"
		case EnvCookieSecret:
			return "secret"
		case EnvOIDCIssuer:
			return "https://issuer.example.com"
		case EnvOIDCClientID:
			return "client-id"
		case EnvOIDCClientSecret:
			return "client-secret"
		case EnvPublicURL:
			return "https://cloud.example.com"
		case EnvAdminUsers:
			return "admin@example.com"
		}
		return ""
	})
	if err != nil {
		t.Fatal(err)
	}
	if config.AuthMode != "app_oidc" || config.OIDCIssuer != "https://issuer.example.com" {
		t.Fatalf("app oidc config = %#v", config)
	}
	if err := ValidateCloudRuntimeConfig(config); err == nil {
		t.Fatal("expected app oidc to be rejected until verified callback support exists")
	}
}

func TestValidateCloudRuntimeConfigRejectsIncompleteOrUnsafeSettings(t *testing.T) {
	valid := RuntimeConfig{Mode: models.RuntimeModeCloud, AuthMode: "oauth2_proxy", PublicURL: "https://cloud.example.com", CookieSecret: "secret", AdminUsers: []string{"admin@example.com"}, TrustedProxyCIDRs: []string{"10.0.0.0/8"}, ProxySignatureKey: "sha256:fixture-proxy-signature-key-0123456789", WorkspacesFile: "/etc/kode-stream/workspaces.yaml"}
	if err := ValidateCloudRuntimeConfig(valid); err != nil {
		t.Fatalf("valid config refused: %v", err)
	}
	without := func(edit func(*RuntimeConfig)) RuntimeConfig { config := valid; edit(&config); return config }
	withAuth := func(mode string) RuntimeConfig { config := valid; config.AuthMode = mode; return config }
	withKey := func(key string) RuntimeConfig { config := valid; config.ProxySignatureKey = key; return config }
	withProxies := func(cidr string) RuntimeConfig {
		config := valid
		config.TrustedProxyCIDRs = []string{cidr}
		return config
	}
	for name, config := range map[string]RuntimeConfig{
		"missing deployment settings": {Mode: models.RuntimeModeCloud},
		"unknown auth mode":           withAuth("basic"),
		"catch-all IPv4 proxy":        withProxies("0.0.0.0/0"),
		"catch-all IPv6 proxy":        withProxies("::/0"),
		"a short signature key":       withKey("sha256:short"),
		"another signature algorithm": withKey("sha1:fixture-proxy-signature-key-0123456789"),
	} {
		if err := ValidateCloudRuntimeConfig(config); err == nil {
			t.Fatalf("%s was accepted", name)
		}
	}
	for want, config := range map[string]RuntimeConfig{
		EnvWorkspacesFile:    without(func(c *RuntimeConfig) { c.WorkspacesFile = "" }),
		EnvTrustedProxyCIDRs: without(func(c *RuntimeConfig) { c.TrustedProxyCIDRs = nil }),
		EnvProxySignatureKey: withKey(""),
		EnvAuthMode:          withAuth("app_oidc"),
	} {
		if err := ValidateCloudRuntimeConfig(config); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("err = %v, want it to name %s", err, want)
		}
	}
}

func TestResolveRuntimeConfigRejectsInvalidMode(t *testing.T) {
	_, err := ResolveRuntimeConfigFromEnv(func(key string) string {
		if key == EnvRuntimeMode {
			return "agent"
		}
		return ""
	})
	if err == nil {
		t.Fatal("expected invalid mode rejection")
	}
}

func TestResolveRuntimeConfigUsesExplicitBindAddress(t *testing.T) {
	config, err := ResolveRuntimeConfigFromEnv(func(key string) string {
		if key == EnvBindAddress {
			return "127.0.0.2"
		}
		return ""
	})
	if err != nil {
		t.Fatal(err)
	}
	if config.BindAddress != "127.0.0.2" {
		t.Fatalf("bind address = %q", config.BindAddress)
	}
}

func TestResolveRuntimeConfigRefusesTheCloudProfileVariable(t *testing.T) {
	for _, mode := range []string{"", "cloud"} {
		_, err := ResolveRuntimeConfigFromEnv(func(key string) string {
			return map[string]string{EnvRuntimeMode: mode, envCloudProfile: "headless"}[key]
		})
		if err == nil || !strings.Contains(err.Error(), "KODE_STREAM_CLOUD_PROFILE") {
			t.Errorf("mode %q: err = %v, want it to name KODE_STREAM_CLOUD_PROFILE", mode, err)
		}
	}
}

func TestResolveRuntimeConfigTakesTheWorkspacesFileInCloudModeOnly(t *testing.T) {
	_, err := ResolveRuntimeConfigFromEnv(func(key string) string {
		return map[string]string{EnvWorkspacesFile: "/etc/kode-stream/workspaces.yaml"}[key]
	})
	if err == nil || !strings.Contains(err.Error(), EnvWorkspacesFile+" requires "+EnvRuntimeMode+"=cloud") {
		t.Fatalf("err = %v", err)
	}
}
