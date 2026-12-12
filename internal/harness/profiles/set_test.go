package profiles

import (
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
)

func mapFS(name, data string) fstest.MapFS {
	return fstest.MapFS{name: {Data: []byte(data)}}
}

const madeUpKey = "made-up-key-0001"

func testSet(t *testing.T, providers string) *Set {
	t.Helper()
	catalog, err := Load(engines)
	if err != nil {
		t.Fatal(err)
	}
	values, err := ParseProviders([]byte(providers), catalog)
	if err != nil {
		t.Fatal(err)
	}
	return NewSet(catalog, values, t.TempDir())
}

func TestTheProvidersFileIsStrict(t *testing.T) {
	catalog, err := Load(engines)
	if err != nil {
		t.Fatal(err)
	}
	cases := map[string]string{
		"claude-apy:\n  apiKey: " + madeUpKey + "\n":                    `names profile "claude-apy", which the catalog does not declare`,
		"claude-api:\n  apikey: " + madeUpKey + "\n":                    `profile claude-api has no field "apikey"; its fields are apiKey`,
		"claude-api: " + madeUpKey + "\n":                               "profile claude-api must map its fields to values",
		"claude-api:\n  apiKey: [" + madeUpKey + "]\n":                  "field apiKey must be one text value",
		"claude-api:\n  apiKey: |\n    " + madeUpKey + "\n    second\n": "field apiKey must be one line",
		"- claude-api\n": "must map each profile id to its fields",
		"claude-api:\n  apiKey: " + madeUpKey + "\nclaude-api:\n  apiKey: x\n": "profile claude-api is given twice",
	}
	for data, want := range cases {
		_, err := ParseProviders([]byte(data), catalog)
		if err == nil {
			t.Fatalf("%q: no error", data)
		}
		if want != "" && !strings.Contains(err.Error(), want) {
			t.Fatalf("%q: err = %v, want %q", data, err, want)
		}
		if strings.Contains(err.Error(), madeUpKey) {
			t.Fatalf("an error shows a value: %v", err)
		}
	}
	for _, empty := range []string{"", "# nothing\n", "claude-api:\n", "claude-api: {}\n"} {
		if _, err := ParseProviders([]byte(empty), catalog); err != nil {
			t.Fatalf("%q: %v", empty, err)
		}
	}
	if _, err := LoadProviders(filepath.Join(t.TempDir(), "absent.yaml"), catalog); err == nil {
		t.Fatal("a named file that does not exist loaded")
	}
	if providers, err := LoadProviders("", catalog); err != nil || len(providers.Profiles()) != 0 {
		t.Fatalf("no file = %v, %v", providers, err)
	}
}

func TestAMissingEntryLeavesAProfileNotConfigured(t *testing.T) {
	set := testSet(t, "claude-api:\n  apiKey: "+madeUpKey+"\ncodex-api: {}\n")
	if state := set.State("claude-api"); state != StateAvailable {
		t.Fatalf("claude-api = %s", state)
	}
	for _, id := range []string{"codex-api", "claude-subscription", "opencode-openai"} {
		if state := set.State(id); state != StateNotConfigured {
			t.Fatalf("%s = %s", id, state)
		}
	}
	if problem := set.Problem("codex-api"); problem != "Profile codex-api is not configured: the providers file has no apiKey." {
		t.Fatalf("problem = %q", problem)
	}
	if got := set.Available("claudecode"); strings.Join(got, ",") != "claude-api" {
		t.Fatalf("available = %v", got)
	}
}

func TestAnEngineResolvesToItsOneConfiguredProfile(t *testing.T) {
	set := testSet(t, "claude-api:\n  apiKey: "+madeUpKey+"\n")
	if id, err := set.Resolve("", "claudecode"); err != nil || id != "claude-api" {
		t.Fatalf("resolve = %q, %v", id, err)
	}
	if id, err := set.Resolve("", "codex"); err != nil || id != "" {
		t.Fatalf("an engine without a profile = %q, %v", id, err)
	}
	if _, err := set.Resolve("codex-api", "claudecode"); err == nil || !strings.Contains(err.Error(), "belongs to engine codex") {
		t.Fatalf("a profile of another engine: %v", err)
	}
	if _, err := set.Resolve("claude-nothing", ""); err == nil {
		t.Fatal("an unknown profile resolved")
	}
	set.Stop("claude-api")
	if id, err := set.Resolve("", "claudecode"); err != nil || id != "claude-api" {
		t.Fatalf("a stopped profile must still resolve, so its runs wait: %q, %v", id, err)
	}
	two := testSet(t, "claude-api:\n  apiKey: "+madeUpKey+"\nclaude-subscription:\n  token: "+madeUpKey+"\n")
	if _, err := two.Resolve("", "claudecode"); err == nil || !strings.Contains(err.Error(), "claude-api, claude-subscription") {
		t.Fatalf("two profiles: %v", err)
	}
}

func TestAChildReceivesOneProfileOnly(t *testing.T) {
	set := testSet(t, "claude-api:\n  apiKey: "+madeUpKey+"-api\nclaude-subscription:\n  token: "+madeUpKey+"-sub\ncodex-api:\n  apiKey: "+madeUpKey+"-codex\n")
	env, err := set.Environment("claude-api")
	if err != nil {
		t.Fatal(err)
	}
	if len(env) != 1 || env["ANTHROPIC_API_KEY"] != madeUpKey+"-api" {
		t.Fatalf("env = %v", env)
	}
	if _, err := set.Environment("claude-vertexx"); err == nil {
		t.Fatal("an unknown profile gave an environment")
	}
	set.Stop("claude-api")
	if _, err := set.Environment("claude-api"); err == nil || !strings.Contains(err.Error(), "failed authentication with apiKey") {
		t.Fatalf("a stopped profile gave an environment: %v", err)
	}
}

func TestNoValueReachesALogLineOrAnAPIResponse(t *testing.T) {
	set := testSet(t, "claude-api:\n  apiKey: "+madeUpKey+"\n")
	set.Stop("claude-api")
	statuses, err := json.Marshal(set.Statuses())
	if err != nil {
		t.Fatal(err)
	}
	var logged strings.Builder
	logger := log.New(&logged, "", 0)
	logger.Printf("%v %+v %#v %s", set, set.providers, set.providers, set.Problem("claude-api"))
	providers, _ := json.Marshal(set.providers)
	for _, text := range []string{string(statuses), logged.String(), string(providers), fmt.Sprintf("%+v", set)} {
		if strings.Contains(text, madeUpKey) {
			t.Fatalf("a value leaked: %s", text)
		}
	}
	if !strings.Contains(string(statuses), `"name":"apiKey"`) || !strings.Contains(string(statuses), `"state":"stopped"`) {
		t.Fatalf("statuses = %s", statuses)
	}
}

func TestLooseNamesEveryCredentialVariableThatIsSet(t *testing.T) {
	catalog, err := Load(engines)
	if err != nil {
		t.Fatal(err)
	}
	env := map[string]string{"OPENAI_API_KEY": "x", "PATH": "/bin", "CLAUDE_CODE_OAUTH_TOKEN": " "}
	if got := Loose(catalog, func(name string) string { return env[name] }); strings.Join(got, ",") != "OPENAI_API_KEY" {
		t.Fatalf("loose = %v", got)
	}
}

func TestAFieldFileIsWrittenOnceAndADocumentEachTime(t *testing.T) {
	const profile = "id: one\nengine: codex\ntitle: One\nbilling: subscription\nfields:\n  authFile: {file: auth.json, secret: true}\n  baseUrl: {}\nenv: {CODEX_HOME: \"{{state}}\"}\nfiles:\n  config.json: {url: \"{{baseUrl}}\", home: \"{{state}}\"}\n"
	catalog, err := Parse(mapFS("one.yaml", profile), engines)
	if err != nil {
		t.Fatal(err)
	}
	values, err := ParseProviders([]byte("one:\n  authFile: |\n    {\"token\": \"seed\"}\n  baseUrl: http://127.0.0.1:9/\"v1\"\n"), catalog)
	if err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	set := NewSet(catalog, values, root)
	env, err := set.Environment("one")
	if err != nil {
		t.Fatal(err)
	}
	state := filepath.Join(root, "one")
	if env["CODEX_HOME"] != state {
		t.Fatalf("env = %v", env)
	}
	auth := filepath.Join(state, "auth.json")
	info, err := os.Stat(auth)
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("auth file = %v, %v", info, err)
	}
	// The CLI refreshes its sign-in file. The server must not put the seed back.
	if err := os.WriteFile(auth, []byte("refreshed\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := set.Environment("one"); err != nil {
		t.Fatal(err)
	}
	if data, _ := os.ReadFile(auth); string(data) != "refreshed\n" {
		t.Fatalf("auth file = %q", data)
	}
	var config map[string]string
	data, _ := os.ReadFile(filepath.Join(state, "config.json"))
	if err := json.Unmarshal(data, &config); err != nil || config["url"] != `http://127.0.0.1:9/"v1"` || config["home"] != state {
		t.Fatalf("config = %s, %v", data, err)
	}
}
