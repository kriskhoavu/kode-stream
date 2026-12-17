package ai

import (
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kode-stream/internal/harness/profiles"
)

// madeUpProfiles configures three profiles of two engines with made-up values.
func madeUpProfiles(t *testing.T) *profiles.Set {
	t.Helper()
	catalog, err := profiles.Load([]string{"claudecode", "codex", "opencode"})
	if err != nil {
		t.Fatal(err)
	}
	values, err := profiles.ParseProviders([]byte(`claude-api: {apiKey: made-up-claude}
codex-api: {apiKey: made-up-codex}
codex-gateway: {apiKey: made-up-gateway, baseUrl: "https://gateway.example.test/v1"}
`), catalog)
	if err != nil {
		t.Fatal(err)
	}
	return profiles.NewSet(catalog, values, t.TempDir())
}

func TestAProviderNamesAProfileOfItsOwnEngine(t *testing.T) {
	service, _, _, _, _, _ := launchTestService(t, true)
	executable := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(executable, []byte("#!/bin/sh\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	settings, err := service.Settings()
	if err != nil {
		t.Fatal(err)
	}
	with := func(id string, template LaunchTemplate) Settings {
		next := settings
		next.Providers = map[string]LaunchTemplate{}
		for key, value := range settings.Providers {
			next.Providers[key] = value
		}
		next.Providers[id] = template
		return next
	}
	if _, err := service.Save(with("codex", LaunchTemplate{Enabled: true, Executable: executable, Profile: "codex-api"})); err == nil || !strings.Contains(err.Error(), "no provider profiles") {
		t.Fatalf("a server without profiles saved a profile: %v", err)
	}
	service.ConfigureProfiles(madeUpProfiles(t))
	cases := map[string]struct {
		id       string
		template LaunchTemplate
		want     string
	}{
		"another engine's profile":  {"claude", LaunchTemplate{Enabled: true, Executable: executable, Profile: "codex-api"}, `AI provider "claude" runs on claudecode, and profile codex-api is a profile of codex`},
		"a provider without engine": {"copilot", LaunchTemplate{Enabled: true, Executable: executable, Profile: "codex-api"}, `AI provider "copilot" cannot run on a provider profile`},
		"an unknown profile":        {"codex", LaunchTemplate{Enabled: true, Executable: executable, Profile: "codex-elsewhere"}, "not in the catalog"},
	}
	for name, tc := range cases {
		if _, err := service.Save(with(tc.id, tc.template)); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Fatalf("%s: err = %v", name, err)
		}
	}
	saved, err := service.Save(with("codex", LaunchTemplate{Enabled: true, Executable: executable, Profile: "codex-gateway"}))
	if err != nil || saved.Providers["codex"].Profile != "codex-gateway" {
		t.Fatalf("saved = %+v, err = %v", saved.Providers["codex"], err)
	}
	terminal := settings
	terminal.Terminals = map[string]LaunchTemplate{"wezterm": {Enabled: true, Executable: executable, Profile: "codex-api"}}
	if err := Validate(terminal); err == nil || !strings.Contains(err.Error(), "invalid provider profile") {
		t.Fatalf("a terminal took a profile: %v", err)
	}
}

func TestAnExternalTerminalHoldsItsProfileAndNoOther(t *testing.T) {
	t.Setenv("KODE_STREAM_PORT", "1") // The wrapper's checkpoint callback reaches no server.
	service, item, _, runner, wrapperDir, auditStore := launchTestService(t, true)
	service.ConfigureProfiles(madeUpProfiles(t))
	record := filepath.Join(t.TempDir(), "env")
	executable := filepath.Join(t.TempDir(), "codex")
	if err := os.WriteFile(executable, []byte("#!/bin/sh\nenv > '"+record+"'\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	settings, err := service.Settings()
	if err != nil {
		t.Fatal(err)
	}
	settings.Providers["codex"] = LaunchTemplate{Enabled: true, Executable: executable, Args: []string{"{prompt}"}, Profile: "codex-gateway"}
	if _, err := service.Save(settings); err != nil {
		t.Fatal(err)
	}
	result, err := service.Launch(item.ID, LaunchInput{Provider: "codex", Terminal: "wezterm", ContextMode: "card_context"})
	if err != nil || len(runner.processes) != 1 {
		t.Fatalf("result = %+v, err = %v", result, err)
	}
	wrapper := runner.processes[0].args[len(runner.processes[0].args)-1]
	script, err := os.ReadFile(wrapper)
	if err != nil {
		t.Fatal(err)
	}
	text := string(script)
	if !strings.Contains(text, "export OPENAI_API_KEY='made-up-gateway'\n") || !strings.Contains(text, "export OPENAI_BASE_URL='https://gateway.example.test/v1'\n") {
		t.Fatalf("the wrapper does not export the profile:\n%s", text)
	}
	if strings.Contains(text, "made-up-claude") || strings.Contains(text, "made-up-codex") || !strings.Contains(text, "unset ANTHROPIC_API_KEY ") {
		t.Fatalf("the wrapper holds or keeps another profile's variable:\n%s", text)
	}
	// The terminal runs the wrapper with the person's own environment, which holds credentials of its own.
	run := exec.Command("/bin/sh", wrapper)
	run.Env = []string{"PATH=" + os.Getenv("PATH"), "HOME=" + t.TempDir(), "ANTHROPIC_API_KEY=loose-anthropic", "OPENAI_API_KEY=loose-openai", "CLAUDE_CODE_OAUTH_TOKEN=loose-oauth"}
	if output, err := run.CombinedOutput(); err != nil {
		t.Fatalf("the wrapper failed: %v %s", err, output)
	}
	env, err := os.ReadFile(record)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(env), "OPENAI_API_KEY=made-up-gateway\n") || strings.Contains(string(env), "loose-") || strings.Contains(string(env), "ANTHROPIC_API_KEY") {
		t.Fatalf("the CLI received:\n%s", env)
	}
	if _, err := os.Stat(wrapper); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("the wrapper outlived its start")
	}
	if entries, _ := os.ReadDir(wrapperDir); len(entries) != 0 {
		t.Fatalf("the wrapper directory keeps %d files", len(entries))
	}
	events, err := auditStore.Recent(10)
	if err != nil {
		t.Fatal(err)
	}
	logged, _ := json.Marshal(events)
	answered, _ := json.Marshal(result)
	if strings.Contains(string(logged), "made-up") || strings.Contains(string(answered), "made-up") {
		t.Fatalf("a value reached the log or the answer: %s %s", logged, answered)
	}
}

func TestAProfileThatCannotRunRefusesTheLaunch(t *testing.T) {
	service, item, _, runner, _, _ := launchTestService(t, true)
	service.ConfigureProfiles(madeUpProfiles(t))
	settings, err := service.Settings()
	if err != nil {
		t.Fatal(err)
	}
	executable := filepath.Join(t.TempDir(), "opencode")
	if err := os.WriteFile(executable, []byte("#!/bin/sh\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	settings.Providers["opencode"] = LaunchTemplate{Enabled: true, Executable: executable, Profile: "opencode-openai"}
	if _, err := service.Save(settings); err != nil {
		t.Fatal(err)
	}
	_, err = service.Launch(item.ID, LaunchInput{Provider: "opencode", Terminal: "wezterm", ContextMode: "card_context"})
	var launchErr *LaunchError
	if !errors.As(err, &launchErr) || launchErr.Code != "ai_provider_profile" || !strings.Contains(err.Error(), "Profile opencode-openai is not configured") || len(runner.processes) != 0 {
		t.Fatalf("err = %v, processes = %d", err, len(runner.processes))
	}
}

func TestAnEmbeddedTerminalHoldsItsProfileAndNoOther(t *testing.T) {
	t.Setenv("ANTHROPIC_API_KEY", "loose-anthropic")
	t.Setenv("OPENAI_API_KEY", "loose-openai")
	service, _, _, _, _, _ := launchTestService(t, true)
	service.ConfigureProfiles(madeUpProfiles(t))
	env, clear, err := service.terminalProfile("codex", LaunchTemplate{Profile: "codex-api"})
	if err != nil {
		t.Fatal(err)
	}
	manager := NewTerminalManager(Config{GracePeriod: time.Second})
	t.Cleanup(func() { _ = manager.Close() })
	record := filepath.Join(t.TempDir(), "env")
	session, _, err := manager.Start(StartRequest{Provider: "codex", Executable: "/bin/sh", Args: []string{"-c", "env > '" + record + "'"}, Dir: t.TempDir(), Env: env, Clear: clear})
	if err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(5 * time.Second)
	var got []byte
	for time.Now().Before(deadline) {
		if got, _ = os.ReadFile(record); strings.Contains(string(got), "PATH=") {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if !strings.Contains(string(got), "OPENAI_API_KEY=made-up-codex\n") || strings.Contains(string(got), "loose-") || strings.Contains(string(got), "ANTHROPIC_API_KEY") {
		t.Fatalf("the terminal received:\n%s", got)
	}
	if !strings.Contains(string(got), "PATH=") {
		t.Fatal("the terminal lost the server's own environment")
	}
	snapshot, _ := json.Marshal(session)
	if strings.Contains(string(snapshot), "made-up") {
		t.Fatalf("the session holds a value: %s", snapshot)
	}
}

func TestATerminalWithoutAProfileKeepsTheCLIsOwnSignIn(t *testing.T) {
	service, _, _, _, _, _ := launchTestService(t, true)
	service.ConfigureProfiles(madeUpProfiles(t))
	env, clear, err := service.terminalProfile("claude", LaunchTemplate{})
	if err != nil || env != nil || clear != nil {
		t.Fatalf("env = %v, clear = %v, err = %v", env, clear, err)
	}
}
