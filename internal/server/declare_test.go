package server

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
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
	paths := system.Paths{Dir: dataDir, RegistryFile: filepath.Join(dataDir, "workspaces.yaml"), PlanIndexFile: filepath.Join(dataDir, "item-index.yaml"), SQLiteDatabaseFile: filepath.Join(dataDir, "kode-stream.db"), KnowledgeIndexFile: filepath.Join(dataDir, "knowledge-index.yaml"), AuditLogFile: filepath.Join(dataDir, "audit-log.jsonl"), SavedFiltersFile: filepath.Join(dataDir, "saved-filters.yaml"), RecentItemsFile: filepath.Join(dataDir, "recent-items.yaml"), AISettingsFile: filepath.Join(dataDir, "ai-settings.yaml"), CanvasFile: filepath.Join(dataDir, "canvases.yaml"), AISessionRecordsFile: filepath.Join(dataDir, "ai-session-records.yaml")}
	gitAdapter := appgit.New()
	getenv := func(key string) string {
		return map[string]string{storage.EnvStorageOption: storage.StorageOptionDatabase, storage.EnvStorageDriver: storage.StorageDriverSQLite}[key]
	}
	state, err := storage.OpenAppOwnedState(paths, system.RuntimeConfig{AuthMode: system.AuthModeNone}, gitAdapter, getenv)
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
	if err := declareHostedWorkspaces(context.Background(), config, paths, state, service, profileSet); err != nil {
		t.Fatal(err)
	}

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
