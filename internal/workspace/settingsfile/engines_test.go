package settingsfile

import (
	"strings"
	"testing"
)

func TestEveryEngineCountsUntilTheImageNamesItsOwn(t *testing.T) {
	for value, want := range map[string]string{
		"":                    "claudecode,codex,opencode",
		" ":                   "claudecode,codex,opencode",
		"claudecode":          "claudecode",
		"Codex , claudecode,": "codex,claudecode",
		"codex,codex":         "codex",
	} {
		held, err := HeldEngines(func(name string) string { return map[string]string{EnvEngines: value}[name] })
		if err != nil || strings.Join(held, ",") != want {
			t.Errorf("%q: held = %v err = %v, want %s", value, held, err, want)
		}
	}
	for value, want := range map[string]string{
		"claudecode,gemini": `KS_ENGINES names "gemini", which is not an engine: use claudecode, codex, opencode`,
		",":                 "KS_ENGINES names no engine",
	} {
		if _, err := HeldEngines(func(string) string { return value }); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%q: err = %v, want %q", value, err, want)
		}
	}
}

func TestARoleOnAnEngineThatDoesNotCountIsRefused(t *testing.T) {
	err := CheckRole("shop", "coder", "codex", []string{"claudecode"})
	if err == nil || err.Error() != "workspace shop role coder: the image does not hold engine codex, only claudecode" {
		t.Fatalf("err = %v", err)
	}
	if err := CheckRole("shop", "coder", "codex", []string{"claudecode", "codex"}); err != nil {
		t.Fatal(err)
	}
	if err := CheckRole("shop", "coder", "codex", nil); err != nil {
		t.Fatalf("no list limits nothing: %v", err)
	}
}
