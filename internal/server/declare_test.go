package server

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"kode-stream/internal/common/models"
	appgit "kode-stream/internal/git"
	"kode-stream/internal/harness"
	"kode-stream/internal/storage"
	"kode-stream/internal/system"
)

func git(t *testing.T, dir string, args ...string) {
	t.Helper()
	command := exec.Command("git", args...)
	command.Dir = dir
	command.Env = append(os.Environ(), "GIT_AUTHOR_NAME=Test", "GIT_AUTHOR_EMAIL=test@example.com", "GIT_COMMITTER_NAME=Test", "GIT_COMMITTER_EMAIL=test@example.com")
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v: %s", args, err, output)
	}
}

// bareRemote holds one commit on main with a plans folder.
func bareRemote(t *testing.T) string {
	t.Helper()
	seed := t.TempDir()
	git(t, seed, "init", "-q", "-b", "main")
	if err := os.MkdirAll(filepath.Join(seed, "plans"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(seed, "plans", "README.md"), []byte("plans\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	git(t, seed, "add", ".")
	git(t, seed, "commit", "-q", "-m", "seed")
	remote := filepath.Join(t.TempDir(), "remote.git")
	git(t, seed, "clone", "-q", "--bare", seed, remote)
	return remote
}

// A server nobody signs in to clones the workspaces its file declares, beside one registered in the browser. A role
// with no provider profile does not stop it: there the CLI's own sign-in runs the engine.
func TestAServerWithoutSignInDeclaresItsWorkspacesBesideRegisteredOnes(t *testing.T) {
	dataDir := t.TempDir()
	paths := system.Paths{Dir: dataDir, SQLiteDatabaseFile: filepath.Join(dataDir, "kode-stream.db"), KnowledgeIndexFile: filepath.Join(dataDir, "knowledge-index.yaml")}
	gitAdapter := appgit.New()
	getenv := func(string) string { return "" }
	state, err := storage.OpenAppOwnedState(paths, gitAdapter, getenv)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = state.SQLStore.Close() })

	local := t.TempDir()
	git(t, local, "init", "-q", "-b", "main")
	if err := os.MkdirAll(filepath.Join(local, "plans"), 0o755); err != nil {
		t.Fatal(err)
	}
	git(t, local, "commit", "-q", "--allow-empty", "-m", "init")
	registered, err := state.Workspaces.Create(models.WorkspaceInput{Name: "Mine", Path: local, BaselineBranch: "main", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}

	file := filepath.Join(t.TempDir(), "workspaces.yaml")
	content := "version: 1\nworkspaces:\n  - id: preset\n    name: Preset\n    remoteUrl: " + bareRemote(t) + "\n    defaultBranch: main\n    folders: [plans]\n    harness:\n      tests: [make verify]\n"
	if err := os.WriteFile(file, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	config := system.RuntimeConfig{AuthMode: system.AuthModeNone, WorkspacesFile: file}
	profileSet, err := loadProfiles(config, paths, func(string) string { return "" })
	if err != nil {
		t.Fatal(err)
	}
	service := harness.New(harness.Dependencies{Repository: state.Harness, Workspaces: state.Workspaces, Profiles: profileSet})
	manager, declared, err := newHostedManager(config, paths, state, service, profileSet)
	if err != nil {
		t.Fatal(err)
	}
	manager.Start(context.Background(), declared)

	all, err := state.Workspaces.List()
	if err != nil {
		t.Fatal(err)
	}
	byID := map[string]models.WorkspaceConfig{}
	for _, workspace := range all {
		byID[workspace.ID] = workspace
	}
	if len(all) != 2 || byID[registered.ID].AccessMode == models.WorkspaceAccessModeHosted || byID["preset"].AccessMode != models.WorkspaceAccessModeHosted {
		t.Fatalf("workspaces = %#v", all)
	}
	if _, err := os.Stat(filepath.Join(dataDir, "hosted", "preset", "plans", "README.md")); err != nil {
		t.Fatalf("the declared workspace was not cloned: %v", err)
	}
}

// The server stops on the role that `kode-stream workspaces check` refuses, with the same words.
func TestTheServerRefusesADeclaredRoleOnAnEngineTheImageDoesNotHold(t *testing.T) {
	file := filepath.Join(t.TempDir(), "workspaces.yaml")
	if err := os.WriteFile(file, []byte("version: 1\nworkspaces:\n  - id: shop\n    remoteUrl: /srv/git/shop.git\n    harness:\n      models:\n        coder: {profile: codex-api}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	config := system.RuntimeConfig{AuthMode: system.AuthModeNone, WorkspacesFile: file, HeldEngines: []string{"claudecode"}}
	profileSet, err := loadProfiles(config, system.Paths{Dir: t.TempDir()}, func(string) string { return "" })
	if err != nil {
		t.Fatal(err)
	}
	_, _, err = newHostedManager(config, system.Paths{}, nil, nil, profileSet)
	if err == nil || !strings.Contains(err.Error(), "workspace shop role coder: the image does not hold engine codex, only claudecode") {
		t.Fatalf("err = %v", err)
	}
}
