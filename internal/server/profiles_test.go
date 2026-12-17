package server

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"kode-stream/internal/harness/profiles"
	"kode-stream/internal/system"
)

func TestAServerWithSignInRefusesALooseEngineCredential(t *testing.T) {
	paths := system.Paths{Dir: t.TempDir()}
	env := map[string]string{"ANTHROPIC_API_KEY": "made-up-loose", "PATH": "/bin"}
	getenv := func(name string) string { return env[name] }
	_, err := loadProfiles(system.RuntimeConfig{AuthMode: system.AuthModeOAuth2Proxy}, paths, getenv)
	if err == nil || !strings.Contains(err.Error(), "remove ANTHROPIC_API_KEY from its environment") || strings.Contains(err.Error(), "made-up") {
		t.Fatalf("err = %v", err)
	}
	if _, err := loadProfiles(system.RuntimeConfig{AuthMode: system.AuthModeNone}, paths, getenv); err != nil {
		t.Fatalf("a server without sign-in ignores a loose variable: %v", err)
	}
}

func TestTheServerReadsItsProvidersFile(t *testing.T) {
	paths := system.Paths{Dir: t.TempDir()}
	file := filepath.Join(t.TempDir(), "providers.yaml")
	if err := os.WriteFile(file, []byte("claude-api:\n  apiKey: made-up\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	none := func(string) string { return "" }
	set, err := loadProfiles(system.RuntimeConfig{AuthMode: system.AuthModeOAuth2Proxy, ProvidersFile: file}, paths, none)
	if err != nil || set.State("claude-api") != profiles.StateAvailable || set.State("codex-api") != profiles.StateNotConfigured {
		t.Fatalf("set = %v err = %v", set, err)
	}
	if err := os.WriteFile(file, []byte("claude-apx:\n  apiKey: made-up\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := loadProfiles(system.RuntimeConfig{AuthMode: system.AuthModeOAuth2Proxy, ProvidersFile: file}, paths, none); err == nil || !strings.Contains(err.Error(), `profile "claude-apx"`) {
		t.Fatalf("an unknown profile: %v", err)
	}
}
