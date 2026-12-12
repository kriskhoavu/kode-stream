package profiles

import (
	"strings"
	"testing"
	"testing/fstest"
)

var engines = []string{"claudecode", "codex", "opencode"}

func TestEveryEmbeddedProfileLoads(t *testing.T) {
	catalog, err := Load(engines)
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.All()) == 0 {
		t.Fatal("the catalog is empty")
	}
	for _, engine := range engines {
		if len(catalog.OfEngine(engine)) == 0 {
			t.Fatalf("engine %s has no profile", engine)
		}
	}
	for _, profile := range catalog.All() {
		if len(profile.Required()) == 0 {
			t.Fatalf("profile %s requires no field, so it is always available", profile.ID)
		}
		for _, name := range profile.FieldNames() {
			field := profile.Fields[name]
			if (strings.Contains(strings.ToLower(name), "key") || strings.Contains(strings.ToLower(name), "token")) && !field.Secret {
				t.Fatalf("profile %s field %s holds a credential and is not marked secret", profile.ID, name)
			}
		}
	}
	subscription, ok := catalog.Get("claude-subscription")
	if !ok || subscription.Billing != Subscription || subscription.Fields["token"].Env != "CLAUDE_CODE_OAUTH_TOKEN" {
		t.Fatalf("claude-subscription = %+v", subscription)
	}
}

func TestTheCatalogNamesEveryCredentialVariable(t *testing.T) {
	catalog, err := Load(engines)
	if err != nil {
		t.Fatal(err)
	}
	variables := strings.Join(catalog.Variables(), ",")
	for _, name := range []string{"CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"} {
		if !strings.Contains(variables, name) {
			t.Fatalf("variables %s lack %s", variables, name)
		}
	}
}

func TestTheLoaderRefusesABadProfile(t *testing.T) {
	const good = "id: one\nengine: codex\ntitle: One\nbilling: billed\nfields:\n  apiKey: {env: OPENAI_API_KEY, secret: true}\n"
	cases := map[string]struct {
		files fstest.MapFS
		want  string
	}{
		"unknown key":               {fstest.MapFS{"one.yaml": {Data: []byte(good + "colour: red\n")}}, "field colour not found"},
		"unregistered engine":       {fstest.MapFS{"one.yaml": {Data: []byte(strings.Replace(good, "codex", "aider", 1))}}, `engine "aider" is not one the server registers`},
		"field without a variable":  {fstest.MapFS{"one.yaml": {Data: []byte(strings.Replace(good, "{env: OPENAI_API_KEY, secret: true}", "{secret: true}", 1))}}, "field apiKey has no variable, no file"},
		"two profiles share an id":  {fstest.MapFS{"one.yaml": {Data: []byte(good)}, "two.yaml": {Data: []byte(good)}}, `id "one" must match its file name`},
		"bad billing":               {fstest.MapFS{"one.yaml": {Data: []byte(strings.Replace(good, "billed", "free", 1))}}, "billing must be"},
		"no field":                  {fstest.MapFS{"one.yaml": {Data: []byte("id: one\nengine: codex\ntitle: One\nbilling: billed\nfields: {}\n")}}, "declares no field"},
		"server variable":           {fstest.MapFS{"one.yaml": {Data: []byte(strings.Replace(good, "OPENAI_API_KEY", "KODE_STREAM_TOKEN", 1))}}, "server's own variable"},
		"one variable twice":        {fstest.MapFS{"one.yaml": {Data: []byte(good + "env: {OPENAI_API_KEY: x}\n")}}, "both set OPENAI_API_KEY"},
		"file outside the state":    {fstest.MapFS{"one.yaml": {Data: []byte(strings.Replace(good, "{env: OPENAI_API_KEY, secret: true}", "{file: ../auth.json, secret: true}", 1))}}, "relative path inside the state directory"},
		"unknown placeholder":       {fstest.MapFS{"one.yaml": {Data: []byte(good + "files:\n  config.json: {url: \"{{baseUrl}}\"}\n")}}, "names {{baseUrl}}, which is not a field"},
		"secret in a written file":  {fstest.MapFS{"one.yaml": {Data: []byte(good + "files:\n  config.json: {key: \"{{apiKey}}\"}\n")}}, "field apiKey is secret"},
		"field in a fixed variable": {fstest.MapFS{"one.yaml": {Data: []byte(good + "env: {OTHER: \"{{apiKey}}\"}\n")}}, "may name only {{state}}"},
		"written file not JSON":     {fstest.MapFS{"one.yaml": {Data: []byte(good + "files:\n  config.toml: {a: b}\n")}}, "ends in .json"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			_, err := Parse(tc.files, engines)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("err = %v, want %q", err, tc.want)
			}
		})
	}
	if _, err := Parse(fstest.MapFS{"one.yaml": {Data: []byte(good)}}, engines); err != nil {
		t.Fatalf("a good profile: %v", err)
	}
}

func TestAStateVariableIsNotACredential(t *testing.T) {
	catalog, err := Parse(fstest.MapFS{"one.yaml": {Data: []byte("id: one\nengine: codex\ntitle: One\nbilling: subscription\nfields:\n  authFile: {file: auth.json, secret: true}\nenv: {CODEX_HOME: \"{{state}}\", SOME_SWITCH: \"1\"}\n")}}, engines)
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(catalog.Variables(), ","); got != "SOME_SWITCH" {
		t.Fatalf("variables = %s", got)
	}
}
