package hosted

import (
	"context"
	"kode-stream/internal/storage/storagetest"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"kode-stream/internal/common/models"
	appgit "kode-stream/internal/git"
	"kode-stream/internal/workspace/settingsfile"
)

const validFile = `version: 1
workspaces:
  - id: sandbox
    name: Sandbox
    remoteUrl: https://git.example.com/team/sandbox.git
    defaultBranch: main
    jira: {deploymentType: cloud, baseUrl: "https://jira.example.com/", projectKey: shop, accountEmail: bot@example.com, tokenEnvVar: JIRA_TOKEN}
    knowledge: {enabled: true}
    harness:
      tests: [make verify]
      sources:
        - {kind: local, enabled: true, query: tasks}
      models:
        planner: {engine: claudecode, model: sonnet, maxTurns: 30}
      procedure:
        planner: {skill: feature-planning, track: Backend}
  - id: second
    remoteUrl: /srv/git/second.git
`

func TestParseReadsWorkspacesAndTheirDeclaredParts(t *testing.T) {
	file, err := Parse([]byte(validFile))
	if err != nil {
		t.Fatal(err)
	}
	if len(file.Workspaces) != 2 {
		t.Fatalf("workspaces = %#v", file.Workspaces)
	}
	sandbox, second := file.Workspaces[0], file.Workspaces[1]
	if sandbox.Name != "Sandbox" || sandbox.DefaultBranch != "main" || strings.Join(sandbox.Parts(), ",") != "tests,models,procedure,sources" {
		t.Fatalf("sandbox = %#v parts = %v", sandbox, sandbox.Parts())
	}
	if sandbox.Jira == nil || sandbox.Jira.BaseURL != "https://jira.example.com" || sandbox.Jira.ProjectKey != "SHOP" || sandbox.Jira.TokenEnvVar != "JIRA_TOKEN" {
		t.Fatalf("jira = %#v", sandbox.Jira)
	}
	if sandbox.Knowledge == nil || sandbox.Knowledge.Enabled == nil || !*sandbox.Knowledge.Enabled || second.Jira != nil || second.Knowledge != nil {
		t.Fatalf("knowledge = %#v second = %#v", sandbox.Knowledge, second)
	}
	if second.Name != "second" || second.DefaultBranch != "main" || len(second.Parts()) != 0 || second.Folders[0].Path != "plans" {
		t.Fatalf("second = %#v", second)
	}
}

func TestParseFillsAJiraConnectionFromItsIntegration(t *testing.T) {
	file, err := Parse([]byte(`version: 1
integrations:
  jira:
    main: {deploymentType: Cloud, baseUrl: "https://jira.example.com/", accountEmail: bot@example.com, tokenEnvVar: JIRA_TOKEN}
workspaces:
  - id: shop
    remoteUrl: /srv/git/shop.git
    jira: {integration: main, projectKey: shop}
  - id: ops
    remoteUrl: /srv/git/ops.git
    jira: {integration: main, projectKey: OPS}
  - id: own
    remoteUrl: /srv/git/own.git
    jira: {deploymentType: server, baseUrl: "https://tracker.example.com", projectKey: OWN, tokenEnvVar: OWN_TOKEN}
`))
	if err != nil {
		t.Fatal(err)
	}
	want := models.JiraConnection{Integration: "main", DeploymentType: "cloud", BaseURL: "https://jira.example.com", ProjectKey: "SHOP", AccountEmail: "bot@example.com", TokenEnvVar: "JIRA_TOKEN"}
	if got := file.Workspaces[0].Jira; got == nil || *got != want {
		t.Fatalf("shop jira = %#v", got)
	}
	want.ProjectKey = "OPS"
	if got := file.Workspaces[1].Jira; got == nil || *got != want {
		t.Fatalf("ops jira = %#v", got)
	}
	// A workspace may still hold a whole connection of its own.
	if got := file.Workspaces[2].Jira; got == nil || got.Integration != "" || got.BaseURL != "https://tracker.example.com" {
		t.Fatalf("own jira = %#v", got)
	}
	if main := file.Integrations.Jira["main"]; main.DeploymentType != "cloud" || main.BaseURL != "https://jira.example.com" {
		t.Fatalf("integration = %#v", main)
	}
}

func TestParseRefusesWhatTheFileMayNotHold(t *testing.T) {
	const integration = "version: 1\nintegrations:\n  jira:\n    main: {deploymentType: server, baseUrl: \"https://jira.example.com\", tokenEnvVar: JIRA_TOKEN}\n"
	cases := map[string]string{
		"unknown integration":         integration + "workspaces:\n  - id: a\n    remoteUrl: /r.git\n    jira: {integration: other, projectKey: A}\n",
		"integration and its own url": integration + "workspaces:\n  - id: a\n    remoteUrl: /r.git\n    jira: {integration: main, projectKey: A, baseUrl: \"https://other.example.com\"}\n",
		"integration and no project":  integration + "workspaces:\n  - id: a\n    remoteUrl: /r.git\n    jira: {integration: main}\n",
		"integration with a project":  "version: 1\nintegrations:\n  jira:\n    main: {deploymentType: server, baseUrl: \"https://jira.example.com\", projectKey: A, tokenEnvVar: JIRA_TOKEN}\nworkspaces: []\n",
		"integration over http":       "version: 1\nintegrations:\n  jira:\n    main: {deploymentType: server, baseUrl: \"http://jira.example.com\", tokenEnvVar: JIRA_TOKEN}\nworkspaces: []\n",
		"integration token in file":   "version: 1\nintegrations:\n  jira:\n    main: {deploymentType: server, baseUrl: \"https://jira.example.com\", token: secret}\nworkspaces: []\n",
		"bad integration id":          "version: 1\nintegrations:\n  jira:\n    Main Jira: {deploymentType: server, baseUrl: \"https://jira.example.com\", tokenEnvVar: JIRA_TOKEN}\nworkspaces: []\n",
		"unknown integration kind":    "version: 1\nintegrations:\n  bitbucket: {}\nworkspaces: []\n",
		"unknown key":                 "version: 1\nworkspaces:\n  - id: a\n    remoteUrl: /r.git\n    token: x\n",
		"unknown harness key":         "version: 1\nworkspaces:\n  - id: a\n    remoteUrl: /r.git\n    harness: {shell: true}\n",
		"duplicate id":                "version: 1\nworkspaces:\n  - id: a\n    remoteUrl: /r.git\n  - id: a\n    remoteUrl: /s.git\n",
		"token in url":                "version: 1\nworkspaces:\n  - id: a\n    remoteUrl: https://bot:secret@git.example.com/r.git\n",
		"token in a malformed url":    "version: 1\nworkspaces:\n  - id: a\n    remoteUrl: https://bot:secret@git.example.com:1:2/r.git\n",
		"bad id":                      "version: 1\nworkspaces:\n  - id: A b\n    remoteUrl: /r.git\n",
		"no remote":                   "version: 1\nworkspaces:\n  - id: a\n",
		"wrong version":               "version: 2\nworkspaces: []\n",
		"jira over http":              "version: 1\nworkspaces:\n  - id: a\n    remoteUrl: /r.git\n    jira: {deploymentType: server, baseUrl: \"http://jira.example.com\", projectKey: A, tokenEnvVar: JIRA_TOKEN}\n",
		"jira token in file":          "version: 1\nworkspaces:\n  - id: a\n    remoteUrl: /r.git\n    jira: {deploymentType: server, baseUrl: \"https://jira.example.com\", projectKey: A, token: secret}\n",
		"unknown engine":              "version: 1\nworkspaces:\n  - id: a\n    remoteUrl: /r.git\n    harness:\n      models: {planner: {engine: shell}}\n",
	}
	for name, data := range cases {
		if _, err := Parse([]byte(data)); err == nil {
			t.Errorf("%s: parsed, want an error", name)
		}
	}
}

func TestSyncClonesThenFetchesAndRegistersUnderTheDeclaredID(t *testing.T) {
	ctx := context.Background()
	remote, seed := bareRemote(t)
	root := t.TempDir()
	appState := storagetest.Open(t, appgit.New())
	reg := appState.Workspaces
	syncer := Syncer{Root: root, Registry: reg.(Registry)}
	enabled := true
	jira := &models.JiraConnection{DeploymentType: "server", BaseURL: "https://jira.example.com", ProjectKey: "SHOP", TokenEnvVar: "JIRA_TOKEN"}
	file := File{Version: 1, Workspaces: []Workspace{{ID: "sandbox", Name: "Sandbox", RemoteURL: remote, DefaultBranch: "main", Jira: jira, Knowledge: &models.KnowledgeSettings{Enabled: &enabled}}, {ID: "missing", Name: "Missing", RemoteURL: filepath.Join(t.TempDir(), "none.git"), DefaultBranch: "main"}}}
	for i := range file.Workspaces {
		if err := file.Workspaces[i].normalize(); err != nil {
			t.Fatal(err)
		}
	}

	results := syncer.Sync(ctx, file)
	if !results[0].Ready || results[0].Config.ID != "sandbox" || results[0].Config.AccessMode != models.WorkspaceAccessModeHosted {
		t.Fatalf("first result = %#v", results[0])
	}
	if results[1].Ready || !strings.Contains(results[1].Error, "clone") {
		t.Fatalf("a workspace that cannot clone must be unready: %#v", results[1])
	}
	checkout := filepath.Join(root, "sandbox")
	if _, err := os.Stat(filepath.Join(checkout, "plans", "README.md")); err != nil {
		t.Fatalf("checkout lacks the default branch: %v", err)
	}

	commit(t, seed, "plans/next.md", "next")
	run(t, seed, "git", "push", "-q", "origin", "main")
	results = syncer.Sync(ctx, file)
	if !results[0].Ready {
		t.Fatalf("second sync = %#v", results[0])
	}
	if _, err := os.Stat(filepath.Join(checkout, "plans", "next.md")); err != nil {
		t.Fatalf("a fetch did not move the checkout to the remote's tip: %v", err)
	}
	stored, found, err := reg.Get("sandbox")
	if err != nil || !found || stored.Path == "" || stored.AccessMode != models.WorkspaceAccessModeHosted || stored.RemoteURL != remote {
		t.Fatalf("registered = %#v found=%v err=%v", stored, found, err)
	}
	// A restart declares the workspace again, so the connection comes from the file each time.
	if stored.Jira == nil || stored.Jira.ProjectKey != "SHOP" || stored.Knowledge == nil || stored.Knowledge.Enabled == nil || !*stored.Knowledge.Enabled {
		t.Fatalf("registered jira = %#v knowledge = %#v", stored.Jira, stored.Knowledge)
	}
	all, _ := reg.List()
	if len(all) != 1 {
		t.Fatalf("a second sync must not register the workspace twice: %#v", all)
	}
}

func TestHTTPSRemotesUseTheProviderTokenThroughAHelper(t *testing.T) {
	github := Syncer{}.credential(Workspace{RemoteURL: "https://github.com/team/repo.git"})
	if github.env != "GITHUB_TOKEN" || github.user != "x-access-token" {
		t.Fatalf("github = %#v", github)
	}
	if !strings.Contains(github.helper(), `"$GITHUB_TOKEN"`) {
		t.Fatalf("the helper must expand the variable, not hold a value: %s", github.helper())
	}
	cloud := Syncer{}.credential(Workspace{RemoteURL: "https://bitbucket.org/team/repo.git"})
	if cloud.env != "BITBUCKET_TOKEN" || cloud.user != "x-token-auth" || cloud.bearer {
		t.Fatalf("bitbucket cloud = %#v", cloud)
	}
	unknown := Syncer{}.credential(Workspace{RemoteURL: "https://git.example.com/scm/team/repo.git", Harness: nil})
	if unknown.env != "" {
		t.Fatalf("an unknown host gets no credential: %#v", unknown)
	}
	ssh := Syncer{}.credential(Workspace{RemoteURL: "git@github.com:team/repo.git"})
	if ssh.env != "" {
		t.Fatalf("an SSH remote gets no helper: %#v", ssh)
	}
}

// Bitbucket Data Center answers 401 to the x-token-auth user and takes the same token as a bearer token.
func TestBitbucketDataCenterGetsABearerTokenAndNoHelper(t *testing.T) {
	byHost := Syncer{}.credential(Workspace{RemoteURL: "https://bitbucket.example.com/scm/team/repo.git"})
	if !byHost.bearer || byHost.env != "BITBUCKET_TOKEN" || byHost.origin != "https://bitbucket.example.com" {
		t.Fatalf("data center by host = %#v", byHost)
	}
	bySource := Syncer{}.credential(Workspace{RemoteURL: "https://git.example.com/scm/team/repo.git", Harness: &settingsfile.Harness{Sources: []settingsfile.Source{{Kind: "bitbucket", TokenEnvVar: "TEAM_GIT_TOKEN"}}}})
	if !bySource.bearer || bySource.env != "TEAM_GIT_TOKEN" {
		t.Fatalf("data center by source = %#v", bySource)
	}
	if flags := strings.Join(byHost.flags(), " "); strings.Contains(flags, "BITBUCKET_TOKEN") || !strings.Contains(flags, "credential.helper=") {
		t.Fatalf("a bearer credential names no helper and still drops a wider one: %q", flags)
	}
	dir := t.TempDir()
	if out, err := exec.Command("git", "init", "--quiet", dir).CombinedOutput(); err != nil {
		t.Fatalf("git init: %v %s", err, out)
	}
	if err := byHost.configure(context.Background(), Syncer{}, dir); err != nil {
		t.Fatal(err)
	}
	config, _ := os.ReadFile(filepath.Join(dir, ".git", "config"))
	if strings.Contains(string(config), "BITBUCKET_TOKEN") || strings.Contains(string(config), "x-token-auth") {
		t.Fatalf("the checkout's configuration must hold no helper for a bearer credential:\n%s", config)
	}
}

// A server that answers 401 to everything but the bearer token, as Bitbucket Data Center does to x-token-auth.
func TestGitSendsTheBearerTokenToADataCenterRemote(t *testing.T) {
	var mu sync.Mutex
	var seen []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		seen = append(seen, r.Header.Get("Authorization"))
		mu.Unlock()
		if r.Header.Get("Authorization") != "Bearer fixture-token" {
			w.Header().Set("WWW-Authenticate", `Basic realm="git"`)
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer server.Close()
	t.Setenv("TEAM_GIT_TOKEN", "fixture-token")
	t.Setenv("GIT_CONFIG_GLOBAL", os.DevNull)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	workspace := Workspace{RemoteURL: server.URL + "/scm/team/repo.git", Harness: &settingsfile.Harness{Sources: []settingsfile.Source{{Kind: "bitbucket", TokenEnvVar: "TEAM_GIT_TOKEN"}}}}
	credential := Syncer{}.credential(workspace)
	credential.expose()

	err := Syncer{}.git(context.Background(), t.TempDir(), credential.flags(), "ls-remote", workspace.RemoteURL)
	if err == nil || strings.Contains(err.Error(), "Authentication failed") {
		t.Fatalf("the server must accept the token and then report no repository: %v", err)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(seen) == 0 || seen[0] != "Bearer fixture-token" {
		t.Fatalf("Git's first request must carry the bearer token: %q", seen)
	}
}

// Git itself decides which host a helper answers, so this asks Git.
func TestTheHelperAnswersOnlyItsOwnHost(t *testing.T) {
	credential := Syncer{}.credential(Workspace{RemoteURL: "https://github.com/team/repo.git"})
	dir := t.TempDir()
	if out, err := exec.Command("git", "init", "--quiet", dir).CombinedOutput(); err != nil {
		t.Fatalf("git init: %v %s", err, out)
	}
	if err := credential.configure(context.Background(), Syncer{}, dir); err != nil {
		t.Fatal(err)
	}
	fill := func(host string) string {
		cmd := exec.Command("git", "credential", "fill")
		cmd.Dir = dir
		cmd.Env = append(os.Environ(), "GITHUB_TOKEN=fixture-token", "GIT_TERMINAL_PROMPT=0", "GIT_CONFIG_GLOBAL="+os.DevNull, "GIT_CONFIG_NOSYSTEM=1", "GIT_ASKPASS=")
		cmd.Stdin = strings.NewReader("protocol=https\nhost=" + host + "\n\n")
		out, _ := cmd.Output()
		return string(out)
	}
	if own := fill("github.com"); !strings.Contains(own, "password=fixture-token") || !strings.Contains(own, "username=x-access-token") {
		t.Fatalf("the remote's host must get the token: %q", own)
	}
	if other := fill("example.org"); strings.Contains(other, "fixture-token") {
		t.Fatalf("another host must get no token: %q", other)
	}
}

func bareRemote(t *testing.T) (string, string) {
	t.Helper()
	dir := t.TempDir()
	remote := filepath.Join(dir, "remote.git")
	run(t, dir, "git", "init", "-q", "--bare", "-b", "main", remote)
	seed := filepath.Join(dir, "seed")
	run(t, dir, "git", "clone", "-q", remote, seed)
	run(t, seed, "git", "checkout", "-q", "-b", "main")
	commit(t, seed, "plans/README.md", "plans")
	run(t, seed, "git", "push", "-q", "origin", "main")
	return remote, seed
}

func commit(t *testing.T, dir, path, content string) {
	t.Helper()
	full := filepath.Join(dir, path)
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(full, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	run(t, dir, "git", "add", path)
	run(t, dir, "git", "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "-m", "add "+path)
}

func run(t *testing.T, dir string, name string, args ...string) {
	t.Helper()
	cmd := exec.Command(name, args...)
	cmd.Dir = dir
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%s %v: %v\n%s", name, args, err, output)
	}
}
