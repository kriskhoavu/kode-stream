package system

import (
	"strings"
	"testing"
)

func remoteEnv(values map[string]string) func(string) string {
	return func(key string) string { return values[key] }
}

func TestRemoteAccessIsOffByDefaultAndNeedsNothing(t *testing.T) {
	config, err := ResolveRuntimeConfigFromEnv(remoteEnv(nil))
	if err != nil {
		t.Fatal(err)
	}
	if config.RemoteAccess() || ValidateRemoteConfig(config) != nil {
		t.Fatalf("config = %+v", config)
	}
}

func TestRemoteAccessStartsOnlyWithoutSignInOnLoopbackWithLogins(t *testing.T) {
	good := map[string]string{EnvTailscaleUsers: "Owner@Example.com, second@example.com"}
	config, err := ResolveRuntimeConfigFromEnv(remoteEnv(good))
	if err != nil {
		t.Fatal(err)
	}
	if err := ValidateRemoteConfig(config); err != nil {
		t.Fatal(err)
	}
	if !config.RemoteAccess() || strings.Join(config.TailscaleUsers, ",") != "owner@example.com,second@example.com" {
		t.Fatalf("config = %+v", config)
	}
	for name, test := range map[string]struct {
		change map[string]string
		want   string
	}{
		"a server with sign-in":   {map[string]string{EnvAuthMode: AuthModeOAuth2Proxy}, "nobody signs in to"},
		"every address":           {map[string]string{EnvBindAddress: "0.0.0.0"}, EnvBindAddress},
		"a LAN address":           {map[string]string{EnvBindAddress: "192.168.1.5"}, EnvBindAddress},
		"a wildcard":              {map[string]string{EnvTailscaleUsers: "*@example.com"}, "not a Tailscale login"},
		"a name that is no login": {map[string]string{EnvTailscaleUsers: "owner"}, "not a Tailscale login"},
	} {
		values := map[string]string{}
		for key, value := range good {
			values[key] = value
		}
		for key, value := range test.change {
			values[key] = value
		}
		config, err := ResolveRuntimeConfigFromEnv(remoteEnv(values))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if err := ValidateRemoteConfig(config); err == nil || !strings.Contains(err.Error(), test.want) {
			t.Errorf("%s: err = %v, want %q", name, err, test.want)
		}
	}
	for _, bind := range []string{"127.0.0.1", "localhost", "::1", "[::1]"} {
		values := map[string]string{EnvTailscaleUsers: "owner@example.com", EnvBindAddress: bind}
		config, _ := ResolveRuntimeConfigFromEnv(remoteEnv(values))
		if err := ValidateRemoteConfig(config); err != nil {
			t.Errorf("bind %s: %v", bind, err)
		}
	}
}

// The login list is the only switch. A list with no login leaves remote access off, on any server, and fails nothing.
func TestAListWithNoLoginLeavesRemoteAccessOff(t *testing.T) {
	for _, users := range []string{"", " , "} {
		for _, extra := range []map[string]string{nil, {EnvAuthMode: AuthModeOAuth2Proxy}, {EnvBindAddress: "0.0.0.0"}} {
			values := map[string]string{EnvTailscaleUsers: users}
			for key, value := range extra {
				values[key] = value
			}
			config, err := ResolveRuntimeConfigFromEnv(remoteEnv(values))
			if err != nil {
				t.Fatalf("users %q with %v: %v", users, extra, err)
			}
			if config.RemoteAccess() || ValidateRemoteConfig(config) != nil {
				t.Errorf("users %q with %v: remote access = %v, validate = %v", users, extra, config.RemoteAccess(), ValidateRemoteConfig(config))
			}
		}
	}
}
