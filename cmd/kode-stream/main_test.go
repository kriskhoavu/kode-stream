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
