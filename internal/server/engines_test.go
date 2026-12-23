package server

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"kode-stream/internal/ai"
	harnessclaude "kode-stream/internal/harness/adapters/engine/claudecode"
	harnesscodex "kode-stream/internal/harness/adapters/engine/codex"
	harnessopencode "kode-stream/internal/harness/adapters/engine/opencode"
	"kode-stream/internal/workspace/settingsfile"
)

const imageDir = "../../deploy/docker/image/kode-stream"

// manifest reads the image's list of the CLIs it can install: engine id, command, package and version.
func manifest(t *testing.T) [][]string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(imageDir, "engines"))
	if err != nil {
		t.Fatal(err)
	}
	lines := [][]string{}
	for _, line := range strings.Split(string(data), "\n") {
		if strings.HasPrefix(line, "#") || strings.TrimSpace(line) == "" {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) != 4 {
			t.Fatalf("manifest line %q does not hold an id, a command, a package and a version", line)
		}
		lines = append(lines, fields)
	}
	return lines
}

// The image can install only what the code can start: each id is an engine, once, with the command its engine runs.
func TestEveryManifestLineIsAnEngineOfTheCode(t *testing.T) {
	commands := map[string]string{
		harnessclaude.ID:   harnessclaude.New(ai.ClaudeTranscriptPath).Binary,
		harnesscodex.ID:    harnesscodex.New().Binary,
		harnessopencode.ID: harnessopencode.New().Binary,
	}
	seen := map[string]bool{}
	for _, line := range manifest(t) {
		id, command := line[0], line[1]
		if !slices.Contains(settingsfile.Engines, id) || commands[id] != command {
			t.Errorf("the manifest gives %s the command %s; the code knows %v", id, command, commands)
		}
		if seen[id] {
			t.Errorf("the manifest holds %s twice", id)
		}
		seen[id] = true
	}
	if len(seen) == 0 {
		t.Fatal("the manifest holds no engine")
	}
}

// The script runs with a stand-in npm, so this test installs nothing.
func TestTheInstallScriptInstallsTheLinesItIsGivenInOneCommand(t *testing.T) {
	bin := t.TempDir()
	write := func(name, content string) {
		if err := os.WriteFile(filepath.Join(bin, name), []byte("#!/bin/sh\n"+content+"\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	write("npm", `echo "npm $*"`)
	packages := map[string]string{}
	ids := []string{}
	for _, line := range manifest(t) {
		write(line[1], "")
		packages[line[0]] = line[2] + "@" + line[3]
		ids = append(ids, line[0])
	}
	run := func(engines string) (string, error) {
		command := exec.Command("sh", filepath.Join(imageDir, "install-engines.sh"), engines)
		command.Env = []string{"PATH=" + bin + ":/usr/bin:/bin"}
		output, err := command.CombinedOutput()
		return string(output), err
	}
	want := "npm install --global --no-fund --no-audit"
	for _, id := range ids {
		want += " " + packages[id]
	}
	if output, err := run(strings.Join(ids, ",")); err != nil || strings.TrimSpace(output) != want {
		t.Fatalf("output = %q err = %v, want %q", output, err, want)
	}
	if output, err := run("claudecode"); err != nil || strings.TrimSpace(output) != "npm install --global --no-fund --no-audit "+packages["claudecode"] {
		t.Fatalf("output = %q err = %v", output, err)
	}
	for _, engines := range []string{"", ",", "claudecode,gemini", "*"} {
		if output, err := run(engines); err == nil || strings.Contains(output, "npm") {
			t.Errorf("ENGINES=%q: output = %q err = %v, want a failure before npm", engines, output, err)
		}
	}
}
