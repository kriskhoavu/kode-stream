package profiles_test

// The proof of each profile that points an engine at an address: a stand-in endpoint records what it received, and a
// fake engine, started through the engine's own adapter, calls it the way the engine's CLI does. The fake engine is
// this test binary under the CLI's name.

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"testing"

	"kode-stream/internal/harness/adapters/engine/claudecode"
	"kode-stream/internal/harness/adapters/engine/codex"
	"kode-stream/internal/harness/adapters/engine/opencode"
	"kode-stream/internal/harness/ports"
	"kode-stream/internal/harness/profiles"
)

func TestMain(m *testing.M) {
	switch filepath.Base(os.Args[0]) {
	case "claude", "codex", "opencode":
		os.Exit(fakeEngine(filepath.Base(os.Args[0]), os.Args[1:]))
	}
	os.Exit(m.Run())
}

// fakeEngine calls its endpoint as the CLI does, records the variable names it received in the working directory,
// and prints a successful result in the CLI's stream format.
func fakeEngine(name string, args []string) int {
	_, _ = io.Copy(io.Discard, os.Stdin)
	names := []string{}
	for _, entry := range os.Environ() {
		names = append(names, strings.SplitN(entry, "=", 2)[0])
	}
	sort.Strings(names)
	if err := os.WriteFile("env-names", []byte(strings.Join(names, "\n")), 0o600); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	var err error
	switch name {
	case "claude":
		headers := map[string]string{"x-api-key": os.Getenv("ANTHROPIC_API_KEY")}
		if token := os.Getenv("ANTHROPIC_AUTH_TOKEN"); token != "" {
			headers = map[string]string{"Authorization": "Bearer " + token}
		}
		err = call(os.Getenv("ANTHROPIC_BASE_URL"), "/v1/messages", headers, argument(args, "--model"))
		fmt.Println(`{"type":"system","subtype":"init","session_id":"sess-proof"}`)
		fmt.Println(`{"type":"result","subtype":"success","is_error":false,"num_turns":1,"result":"Done.","session_id":"sess-proof","total_cost_usd":0.01}`)
	case "codex":
		err = call(os.Getenv("OPENAI_BASE_URL"), "/responses", map[string]string{"Authorization": "Bearer " + os.Getenv("OPENAI_API_KEY")}, argument(args, "--model"))
		fmt.Println(`{"type":"thread.started","thread_id":"th-proof"}`)
		fmt.Println(`{"type":"item.completed","item":{"type":"agent_message","text":"Done."}}`)
		fmt.Println(`{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}`)
	case "opencode":
		err = callFromOpenCodeConfig(argument(args, "--model"))
		fmt.Println(`{"type":"step_start","sessionID":"ses-proof"}`)
		fmt.Println(`{"type":"text","sessionID":"ses-proof","part":{"type":"text","text":"Done."}}`)
		fmt.Println(`{"type":"step_finish","sessionID":"ses-proof","part":{"type":"step-finish","cost":0.01,"tokens":{"input":1,"output":1}}}`)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	return 0
}

// callFromOpenCodeConfig reads the provider from the file OPENCODE_CONFIG names, resolves its {env:NAME} key as
// OpenCode does, and calls the endpoint's chat completions.
func callFromOpenCodeConfig(model string) error {
	data, err := os.ReadFile(os.Getenv("OPENCODE_CONFIG"))
	if err != nil {
		return err
	}
	var config struct {
		Provider map[string]struct {
			NPM     string `json:"npm"`
			Options struct {
				BaseURL string `json:"baseURL"`
				APIKey  string `json:"apiKey"`
			} `json:"options"`
			Models map[string]any `json:"models"`
		} `json:"provider"`
	}
	if err := json.Unmarshal(data, &config); err != nil {
		return err
	}
	providerID, modelID, _ := strings.Cut(model, "/")
	provider, ok := config.Provider[providerID]
	if !ok || provider.NPM != "@ai-sdk/openai-compatible" {
		return fmt.Errorf("the configuration has no compatible provider %q", providerID)
	}
	if _, ok := provider.Models[modelID]; !ok {
		return fmt.Errorf("provider %s declares no model %q", providerID, modelID)
	}
	key := provider.Options.APIKey
	if strings.HasPrefix(key, "{env:") && strings.HasSuffix(key, "}") {
		key = os.Getenv(strings.TrimSuffix(strings.TrimPrefix(key, "{env:"), "}"))
	}
	return call(provider.Options.BaseURL, "/chat/completions", map[string]string{"Authorization": "Bearer " + key}, modelID)
}

func call(base, path string, headers map[string]string, model string) error {
	if base == "" {
		return fmt.Errorf("no address to call")
	}
	request, err := http.NewRequest(http.MethodPost, strings.TrimSuffix(base, "/")+path, strings.NewReader(`{"model":"`+model+`"}`))
	if err != nil {
		return err
	}
	for name, value := range headers {
		request.Header.Set(name, value)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("the endpoint answered %d", response.StatusCode)
	}
	return nil
}

func argument(args []string, flag string) string {
	for i, arg := range args {
		if arg == flag && i+1 < len(args) {
			return args[i+1]
		}
	}
	return ""
}

type received struct {
	Path, Authorization, APIKey, Model string
}

// standIn is an endpoint that records each request it receives.
func standIn(t *testing.T) (*httptest.Server, func() []received) {
	t.Helper()
	var mu sync.Mutex
	var requests []received
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Model string `json:"model"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		requests = append(requests, received{Path: r.URL.Path, Authorization: r.Header.Get("Authorization"), APIKey: r.Header.Get("x-api-key"), Model: body.Model})
		mu.Unlock()
		_, _ = w.Write([]byte(`{}`))
	}))
	t.Cleanup(server.Close)
	return server, func() []received {
		mu.Lock()
		defer mu.Unlock()
		return append([]received(nil), requests...)
	}
}

// fakeBinary links this test binary under the CLI's name.
func fakeBinary(t *testing.T, name string) string {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("the fake engine is a link to the test binary")
	}
	self, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), name)
	if err := os.Symlink(self, path); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestEachAddressedProfileReachesItsEndpoint(t *testing.T) {
	server, requests := standIn(t)
	catalog, err := profiles.Load([]string{claudecode.ID, codex.ID, opencode.ID})
	if err != nil {
		t.Fatal(err)
	}
	// Every profile of the catalog is configured, so a leak of another profile's variable would show.
	providers := fmt.Sprintf(`claude-gateway: {token: made-up-gateway-token, baseUrl: %[2]q}
codex-gateway: {apiKey: made-up-codex-gateway, baseUrl: %[1]q}
opencode-compatible: {apiKey: made-up-compatible, baseUrl: %[1]q, model: local-coder}
claude-api: {apiKey: made-up-claude-api}
claude-subscription: {token: made-up-subscription}
codex-api: {apiKey: made-up-codex-api}
opencode-anthropic: {apiKey: made-up-opencode-anthropic}
opencode-openai: {apiKey: made-up-opencode-openai}
`, server.URL+"/v1", server.URL)
	values, err := profiles.ParseProviders([]byte(providers), catalog)
	if err != nil {
		t.Fatal(err)
	}
	set := profiles.NewSet(catalog, values, t.TempDir())
	getenv := func(name string) string {
		return map[string]string{"PATH": os.Getenv("PATH"), "HOME": t.TempDir()}[name]
	}
	cases := []struct {
		profile string
		engine  ports.Engine
		model   string
		want    received
	}{
		{"claude-gateway", &claudecode.Engine{Binary: fakeBinary(t, "claude"), Getenv: getenv, EnvAllowList: claudecode.DefaultEnv, TranscriptPath: func(string, string) (string, error) { return "", nil }}, "sonnet",
			received{Path: "/v1/messages", Authorization: "Bearer made-up-gateway-token", Model: "sonnet"}},
		{"codex-gateway", &codex.Engine{Binary: fakeBinary(t, "codex"), Getenv: getenv, EnvAllowList: codex.DefaultEnv}, "gpt-5",
			received{Path: "/v1/responses", Authorization: "Bearer made-up-codex-gateway", Model: "gpt-5"}},
		{"opencode-compatible", &opencode.Engine{Binary: fakeBinary(t, "opencode"), Getenv: getenv, EnvAllowList: opencode.DefaultEnv}, "compatible/local-coder",
			received{Path: "/v1/chat/completions", Authorization: "Bearer made-up-compatible", Model: "local-coder"}},
	}
	for _, tc := range cases {
		t.Run(tc.profile, func(t *testing.T) {
			before := len(requests())
			env, err := set.Environment(tc.profile)
			if err != nil {
				t.Fatal(err)
			}
			worktree := t.TempDir()
			handle, err := tc.engine.Start(context.Background(), ports.Invocation{Brief: "proof", WorktreePath: worktree, Model: tc.model, Env: env})
			if err != nil {
				t.Fatal(err)
			}
			for range handle.Events() {
			}
			if result := handle.Wait(); result.IsError {
				t.Fatalf("the run failed: %#v", result)
			}
			got := requests()
			if len(got) != before+1 || got[before] != tc.want {
				t.Fatalf("the endpoint received %+v, want %+v", got[before:], tc.want)
			}
			names, err := os.ReadFile(filepath.Join(worktree, "env-names"))
			if err != nil {
				t.Fatal(err)
			}
			profile, _ := catalog.Get(tc.profile)
			own := map[string]bool{}
			for _, name := range profile.Variables() {
				own[name] = true
			}
			for _, name := range strings.Fields(string(names)) {
				if !own[name] && contains(catalog.Variables(), name) {
					t.Fatalf("the child of %s holds %s, a variable of another profile", tc.profile, name)
				}
			}
		})
	}
}

func contains(list []string, name string) bool {
	for _, item := range list {
		if item == name {
			return true
		}
	}
	return false
}

func TestTheCompatibleProfileWritesItsConfigurationWithoutTheKey(t *testing.T) {
	catalog, err := profiles.Load([]string{claudecode.ID, codex.ID, opencode.ID})
	if err != nil {
		t.Fatal(err)
	}
	values, err := profiles.ParseProviders([]byte("opencode-compatible: {apiKey: made-up-compatible, baseUrl: \"http://127.0.0.1:8000/v1\", model: local-coder}\n"), catalog)
	if err != nil {
		t.Fatal(err)
	}
	set := profiles.NewSet(catalog, values, t.TempDir())
	env, err := set.Environment("opencode-compatible")
	if err != nil {
		t.Fatal(err)
	}
	if env["OPENCODE_COMPATIBLE_API_KEY"] != "made-up-compatible" || !strings.HasSuffix(env["OPENCODE_CONFIG"], filepath.Join("opencode-compatible", "opencode.json")) {
		t.Fatalf("env = %v", names(env))
	}
	data, err := os.ReadFile(env["OPENCODE_CONFIG"])
	if err != nil {
		t.Fatal(err)
	}
	text := string(data)
	if strings.Contains(text, "made-up") {
		t.Fatal("the configuration holds the key's value")
	}
	for _, want := range []string{`"baseURL": "http://127.0.0.1:8000/v1"`, `"apiKey": "{env:OPENCODE_COMPATIBLE_API_KEY}"`, `"local-coder": {}`, `"npm": "@ai-sdk/openai-compatible"`} {
		if !strings.Contains(text, want) {
			t.Fatalf("the configuration lacks %s:\n%s", want, text)
		}
	}
	if info, err := os.Stat(env["OPENCODE_CONFIG"]); err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("the configuration's mode = %v, %v", info.Mode(), err)
	}
}

func names(env map[string]string) []string {
	list := make([]string, 0, len(env))
	for name := range env {
		list = append(list, name)
	}
	sort.Strings(list)
	return list
}
