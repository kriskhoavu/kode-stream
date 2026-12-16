package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestStorageRepairRequiresExplicitConfirmation(t *testing.T) {
	if err := runStorage([]string{"repair-legacy-items"}); err == nil {
		t.Fatal("repair ran without --confirm")
	}
}

func workspacesFile(t *testing.T, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "workspaces.yaml")
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestWorkspacesCheckPrintsWhatAValidFileDeclares(t *testing.T) {
	path := workspacesFile(t, `version: 1
workspaces:
  - id: shop
    remoteUrl: https://git.example.com/scm/team/shop.git
    defaultBranch: master
    folders:
      - {path: plans, shownIn: [workstream]}
      - {path: wiki, shownIn: [knowledge]}
    jira: {deploymentType: server, baseUrl: "https://jira.example.com", projectKey: SHOP, tokenEnvVar: JIRA_TOKEN}
    knowledge: {enabled: true}
    harness:
      autoStart: false
      sources:
        - {kind: jira, enabled: true, query: project = SHOP}
  - id: tools
    remoteUrl: /srv/git/tools.git
`)
	var out bytes.Buffer
	if err := runWorkspaces([]string{"check", path}, &out); err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	want := []string{
		"shop branch=master folders=plans,wiki jira=yes knowledge=yes declared=pipeline,sources",
		"tools branch=main folders=plans jira=no knowledge=no declared=none",
	}
	if len(lines) != len(want) || lines[0] != want[0] || lines[1] != want[1] {
		t.Fatalf("output = %q", lines)
	}
}

func TestWorkspacesCheckRefusesWhatTheServerWouldStopOnOrNeverUse(t *testing.T) {
	cases := map[string]string{
		"unknown key":                      "version: 1\nworkspaces:\n  - id: a\n    remoteUrl: /r.git\n    shell: true\n",
		"token in url":                     "version: 1\nworkspaces:\n  - id: a\n    remoteUrl: https://bot:secret@git.example.com/r.git\n",
		"no workspace":                     "version: 1\nworkspaces: []\n",
		"jira source without a connection": "version: 1\nworkspaces:\n  - id: a\n    remoteUrl: /r.git\n    harness:\n      sources:\n        - {kind: jira, enabled: true, query: project = A}\n",
	}
	for name, content := range cases {
		var out bytes.Buffer
		if err := runWorkspaces([]string{"check", workspacesFile(t, content)}, &out); err == nil {
			t.Errorf("%s: accepted, want an error", name)
		}
	}
	if err := runWorkspaces([]string{"check"}, &bytes.Buffer{}); err == nil {
		t.Error("ran without a file")
	}
	if err := runWorkspaces([]string{"check", filepath.Join(t.TempDir(), "missing.yaml")}, &bytes.Buffer{}); err == nil {
		t.Error("accepted a missing file")
	}
}

func TestWorkspacesCheckResolvesEachRoleAgainstTheProvidersFile(t *testing.T) {
	workspaces := workspacesFile(t, `version: 1
workspaces:
  - id: shop
    remoteUrl: /srv/git/shop.git
    harness:
      models:
        coder: {profile: codex-api, model: gpt-5}
`)
	providers := filepath.Join(t.TempDir(), "providers.yaml")
	write := func(content string) {
		if err := os.WriteFile(providers, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("claude-api: {apiKey: made-up-claude}\ncodex-api: {apiKey: made-up-codex}\n")
	var out bytes.Buffer
	if err := runWorkspaces([]string{"check", workspaces, "--providers", providers}, &out); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), "shop profiles code_reviewer=claude-api coder=codex-api plan_reviewer=claude-api planner=claude-api qa_fixer=claude-api") || strings.Contains(out.String(), "made-up") {
		t.Fatalf("output = %q", out.String())
	}
	cases := map[string]string{
		"a role whose profile has no entry": "claude-api: {apiKey: made-up-claude}\n",
		"a profile without its field":       "claude-api: {apiKey: made-up-claude}\ncodex-api: {}\n",
		"an engine with two profiles":       "claude-api: {apiKey: made-up-claude}\nclaude-subscription: {token: made-up-token}\ncodex-api: {apiKey: made-up-codex}\n",
		"an engine with none":               "codex-api: {apiKey: made-up-codex}\n",
		"an unknown profile":                "claude-apx: {apiKey: made-up-claude}\n",
	}
	for name, content := range cases {
		write(content)
		err := runWorkspaces([]string{"check", workspaces, "--providers", providers}, &bytes.Buffer{})
		if err == nil {
			t.Errorf("%s: accepted", name)
		} else if strings.Contains(err.Error(), "made-up") {
			t.Errorf("%s: the error shows a value: %v", name, err)
		}
	}
	write("claude-api: {apiKey: made-up-claude}\n")
	err := runWorkspaces([]string{"check", workspaces, "--providers", providers}, &bytes.Buffer{})
	if err == nil || !strings.Contains(err.Error(), "workspace shop role coder: Profile codex-api is not configured: the providers file has no apiKey.") {
		t.Fatalf("err = %v", err)
	}
	if err := runWorkspaces([]string{"check", workspaces, "--providers"}, &bytes.Buffer{}); err == nil {
		t.Error("ran with --providers and no file")
	}
}

// A preset is checked the same way for any server: a settings file's harness block, set under a workspace, passes.
func TestWorkspacesCheckTakesASettingsFilesHarnessBlock(t *testing.T) {
	path := workspacesFile(t, `version: 1
workspaces:
  - id: preset
    remoteUrl: /srv/git/preset.git
    harness:
      review: true
      tests: [make verify]
      scope: [internal/]
      models:
        planner: {engine: claudecode, model: sonnet, maxTurns: 30}
      procedure:
        planner: {skill: feature-planning}
      sources:
        - {kind: local, enabled: true, query: tasks}
`)
	var out bytes.Buffer
	if err := runWorkspaces([]string{"check", path}, &out); err != nil {
		t.Fatal(err)
	}
	if got := strings.TrimSpace(out.String()); !strings.HasPrefix(got, "preset branch=main") {
		t.Fatalf("output = %q", got)
	}
}
