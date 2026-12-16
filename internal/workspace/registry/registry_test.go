package registry

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	apperrors "kode-stream/internal/common"
	"kode-stream/internal/common/models"
	gitadapter "kode-stream/internal/git"
)

func TestCreateDefaultsRegistrationModeToLocalPath(t *testing.T) {
	root := newRegistryGitRepo(t)
	registry := New(filepath.Join(t.TempDir(), "workspaces.yaml"), gitadapter.New())

	workspace, err := registry.Create(models.WorkspaceInput{Name: "Workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}
	if workspace.RegistrationMode != models.WorkspaceRegistrationModeLocalPath {
		t.Fatalf("registration mode = %q", workspace.RegistrationMode)
	}
	if workspace.Location != models.WorkspaceLocationLocalPath {
		t.Fatalf("location = %q", workspace.Location)
	}
	if workspace.RemoteURL != "" || workspace.ClonePathManaged {
		t.Fatalf("expected local workspace metadata, got %+v", workspace)
	}
}

func TestDeleteWriteFailureKeepsWorkspaceRecoverableInMemoryAndOnDisk(t *testing.T) {
	root := newRegistryGitRepo(t)
	base := t.TempDir()
	stateDir := filepath.Join(base, "state")
	path := filepath.Join(stateDir, "workspaces.yaml")
	repository := New(path, gitadapter.New())
	workspace, err := repository.Create(models.WorkspaceInput{Name: "Workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}
	backupDir := filepath.Join(base, "state-backup")
	if err := os.Rename(stateDir, backupDir); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(stateDir, []byte("blocks directory recreation"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := repository.Delete(workspace.ID); err == nil {
		t.Fatal("expected persistence failure")
	}
	if _, ok, err := repository.Get(workspace.ID); err != nil || !ok {
		t.Fatalf("in-memory workspace was lost: %v, %v", ok, err)
	}
	if err := os.Remove(stateDir); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(backupDir, stateDir); err != nil {
		t.Fatal(err)
	}
	if _, ok, err := New(path, gitadapter.New()).Get(workspace.ID); err != nil || !ok {
		t.Fatalf("on-disk workspace was lost: %v, %v", ok, err)
	}
}

func TestKnowledgeSettingsRoundTripAndSurviveUnrelatedUpdate(t *testing.T) {
	root := newRegistryGitRepo(t)
	registry := New(filepath.Join(t.TempDir(), "workspaces.yaml"), gitadapter.New())
	disabled := false
	created, err := registry.Create(models.WorkspaceInput{Name: "Workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans"), Knowledge: &models.KnowledgeSettings{Enabled: &disabled, EnrichExecutable: " tool ", EnrichArgs: []string{"--sync"}}})
	if err != nil {
		t.Fatal(err)
	}
	if created.Knowledge == nil || created.Knowledge.EnrichExecutable != "tool" || *created.Knowledge.Enabled {
		t.Fatalf("knowledge = %#v", created.Knowledge)
	}
	updated, err := registry.Update(created.ID, models.WorkspaceInput{Name: "Renamed", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}
	if updated.Knowledge == nil || updated.Knowledge.EnrichExecutable != "tool" {
		t.Fatalf("knowledge lost = %#v", updated.Knowledge)
	}
}

func TestUnrelatedUpdatePreservesLegacyRuntimeWithoutRevalidatingIt(t *testing.T) {
	root := newRegistryGitRepo(t)
	for _, source := range []string{"plans", "wiki"} {
		if err := os.MkdirAll(filepath.Join(root, source), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	registryPath := filepath.Join(t.TempDir(), "workspaces.yaml")
	repository := New(registryPath, gitadapter.New())
	created, err := repository.Create(models.WorkspaceInput{
		Name: "Workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans", "wiki"),
		Runtime: &models.WorkspaceRuntimeConfig{
			Type:       models.RuntimeTypeCustom,
			Commands:   models.RuntimeCommandSet{Up: "start", Down: "stop", Verify: models.RuntimeVerifyCommands{Smoke: "verify"}},
			Automation: &models.RuntimeAutomationConfig{Enabled: false},
		},
	})
	if err != nil {
		t.Fatal(err)
	}

	// Older releases accepted quoted placeholders. An unrelated source edit keeps them intact.
	repository.mu.Lock()
	legacyRuntime := *repository.records[0].Runtime
	legacyAutomation := *legacyRuntime.Automation
	legacyAutomation.Enabled = true
	legacyAutomation.RepositoryPath = root
	legacyAutomation.CommandTemplate = `npx cypress run --spec "{specs}"`
	legacyRuntime.Automation = &legacyAutomation
	repository.records[0].Runtime = &legacyRuntime
	repository.mu.Unlock()

	updated, err := repository.Update(created.ID, models.WorkspaceInput{Name: created.Name, Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}
	if len(updated.Sources) != 1 || updated.Sources[0].Path != "plans" {
		t.Fatalf("sources = %#v", updated.Sources)
	}
	reloaded := New(registryPath, gitadapter.New())
	if err := reloaded.load(); err != nil {
		t.Fatal(err)
	}
	storedRuntime := reloaded.records[0].Runtime
	if storedRuntime == nil || storedRuntime.Automation == nil || storedRuntime.Automation.CommandTemplate != legacyAutomation.CommandTemplate {
		t.Fatalf("stored runtime was not preserved: %#v", storedRuntime)
	}
}

func TestValidateJiraConnectionNormalizesCloudAndServer(t *testing.T) {
	cloud, err := ValidateJiraConnection(&models.JiraConnection{DeploymentType: " CLOUD ", BaseURL: "https://jira.example.com/", ProjectKey: "di", AccountEmail: " user@example.com ", TokenEnvVar: "JIRA_TOKEN"})
	if err != nil {
		t.Fatal(err)
	}
	if cloud.DeploymentType != "cloud" || cloud.BaseURL != "https://jira.example.com" || cloud.ProjectKey != "DI" || cloud.AccountEmail != "user@example.com" {
		t.Fatalf("cloud = %#v", cloud)
	}
	server, err := ValidateJiraConnection(&models.JiraConnection{DeploymentType: "server", BaseURL: "http://127.0.0.1:8080", ProjectKey: "OPS", AccountEmail: "ignored", TokenEnvVar: "JIRA_PAT"})
	if err != nil || server.AccountEmail != "" {
		t.Fatalf("server=%#v err=%v", server, err)
	}
}

func TestValidateJiraConnectionRejectsUnsafeOrIncompleteValues(t *testing.T) {
	tests := []*models.JiraConnection{
		{DeploymentType: "other", BaseURL: "https://jira.example.com", ProjectKey: "DI", TokenEnvVar: "JIRA_TOKEN"},
		{DeploymentType: "cloud", BaseURL: "http://jira.example.com", ProjectKey: "DI", AccountEmail: "a@b.com", TokenEnvVar: "JIRA_TOKEN"},
		{DeploymentType: "cloud", BaseURL: "https://user@jira.example.com", ProjectKey: "DI", AccountEmail: "a@b.com", TokenEnvVar: "JIRA_TOKEN"},
		{DeploymentType: "cloud", BaseURL: "https://jira.example.com", ProjectKey: "bad-key", AccountEmail: "a@b.com", TokenEnvVar: "JIRA_TOKEN"},
		{DeploymentType: "cloud", BaseURL: "https://jira.example.com", ProjectKey: "DI", TokenEnvVar: "JIRA_TOKEN"},
		{DeploymentType: "server", BaseURL: "https://jira.example.com", ProjectKey: "DI", TokenEnvVar: "not valid"},
	}
	for _, connection := range tests {
		if _, err := ValidateJiraConnection(connection); err == nil {
			t.Fatalf("expected rejection: %#v", connection)
		}
	}
}

func TestCreateRemoteCloneRequiresRemoteURL(t *testing.T) {
	root := newRegistryGitRepo(t)
	registry := New(filepath.Join(t.TempDir(), "workspaces.yaml"), gitadapter.New())

	_, err := registry.Create(models.WorkspaceInput{
		Name:             "Remote Workspace",
		Path:             root,
		RegistrationMode: models.WorkspaceRegistrationModeRemoteClone,
		BaselineBranch:   "main",
		Sources:          models.SourceList("plans"),
	})
	if err == nil || !strings.Contains(err.Error(), "remote URL") {
		t.Fatalf("err = %v", err)
	}
}

func TestValidateRejectsSourceSymlinkEscapeAliasAndOverlap(t *testing.T) {
	root := newRegistryGitRepo(t)
	outside := t.TempDir()
	if err := os.Symlink(outside, filepath.Join(root, "escape")); err != nil {
		t.Skip(err)
	}
	repository := New(filepath.Join(t.TempDir(), "workspaces.yaml"), gitadapter.New())
	if _, err := repository.Validate(models.WorkspaceInput{Name: "Escape", Path: root, BaselineBranch: "main", Sources: models.SourceList("escape")}); err == nil {
		t.Fatal("expected source escape rejection")
	}
	if err := os.MkdirAll(filepath.Join(root, "plans", "nested"), 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := repository.Validate(models.WorkspaceInput{Name: "Overlap", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans", "plans/nested")}); err == nil {
		t.Fatal("expected nested source rejection")
	}
	if err := os.Symlink(filepath.Join(root, "plans"), filepath.Join(root, "alias")); err != nil {
		t.Fatal(err)
	}
	if _, err := repository.Validate(models.WorkspaceInput{Name: "Alias", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans", "alias")}); err == nil {
		t.Fatal("expected source alias rejection")
	}
}

func TestCreatePersistenceFailureDoesNotPublishMemory(t *testing.T) {
	root := newRegistryGitRepo(t)
	state := t.TempDir()
	path := filepath.Join(state, "workspaces.yaml")
	repository := New(path, gitadapter.New())
	if _, err := repository.List(); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(path, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := repository.Create(models.WorkspaceInput{Name: "Workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")}); err == nil {
		t.Fatal("expected write failure")
	}
	listed, err := repository.List()
	if err != nil || len(listed) != 0 {
		t.Fatalf("failed create leaked into memory: %+v %v", listed, err)
	}
}

func TestPersistencePhaseFailuresPreserveMemoryAndDurableGeneration(t *testing.T) {
	failure := errors.New("injected persistence failure")
	phaseHooks := map[string]persistenceHooks{
		"write":          {afterWrite: func() error { return failure }},
		"sync":           {afterSync: func() error { return failure }},
		"close":          {afterClose: func() error { return failure }},
		"rename":         {afterRename: func() error { return failure }},
		"directory sync": {afterDirectorySync: func() error { return failure }},
	}
	for name, hooks := range phaseHooks {
		t.Run(name, func(t *testing.T) {
			firstRoot := newRegistryGitRepo(t)
			secondRoot := newRegistryGitRepo(t)
			path := filepath.Join(t.TempDir(), "workspaces.yaml")
			registry := New(path, gitadapter.New())
			if _, err := registry.Create(models.WorkspaceInput{Name: "First", Path: firstRoot, BaselineBranch: "main", Sources: models.SourceList("plans")}); err != nil {
				t.Fatal(err)
			}
			before, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			registry.hooks = hooks
			if _, err := registry.Create(models.WorkspaceInput{Name: "Second", Path: secondRoot, BaselineBranch: "main", Sources: models.SourceList("plans")}); !errors.Is(err, failure) {
				t.Fatalf("error=%v", err)
			}
			listed, err := registry.List()
			if err != nil || len(listed) != 1 || listed[0].Name != "First" {
				t.Fatalf("list=%+v err=%v", listed, err)
			}
			after, err := os.ReadFile(path)
			if err != nil || string(after) != string(before) {
				t.Fatalf("durable generation changed: %q err=%v", after, err)
			}
			registry.hooks = persistenceHooks{}
			if _, err := registry.Create(models.WorkspaceInput{Name: "Second", Path: secondRoot, BaselineBranch: "main", Sources: models.SourceList("plans")}); err != nil {
				t.Fatalf("retry: %v", err)
			}
		})
	}
}

func TestBatchCreateWritesAcceptedWorkspacesAtomicallyWithPrivateMode(t *testing.T) {
	first := newRegistryGitRepo(t)
	second := newRegistryGitRepo(t)
	path := filepath.Join(t.TempDir(), "workspaces.yaml")
	registry := New(path, gitadapter.New())
	results, err := registry.BatchCreate([]models.WorkspaceInput{
		{Name: "First", Path: first, BaselineBranch: "main", Sources: models.SourceList("plans"), RegistrationMode: models.WorkspaceRegistrationModeExisting},
		{Name: "Duplicate", Path: first, BaselineBranch: "main", Sources: models.SourceList("plans"), RegistrationMode: models.WorkspaceRegistrationModeExisting},
		{Name: "Second", Path: second, BaselineBranch: "main", Sources: models.SourceList("plans"), RegistrationMode: models.WorkspaceRegistrationModeExisting},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 3 || results[0].Err != nil || results[1].Err == nil || results[2].Err != nil {
		t.Fatalf("results = %+v", results)
	}
	listed, err := registry.List()
	if err != nil || len(listed) != 2 {
		t.Fatalf("listed=%+v err=%v", listed, err)
	}
	for _, workspace := range listed {
		if workspace.RegistrationMode != models.WorkspaceRegistrationModeExisting || workspace.ClonePathManaged {
			t.Fatalf("workspace = %+v", workspace)
		}
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("registry mode = %o", info.Mode().Perm())
	}
}

func TestBatchCreatePersistenceFailureDoesNotMutateLoadedRecords(t *testing.T) {
	root := newRegistryGitRepo(t)
	path := filepath.Join(t.TempDir(), "workspaces.yaml")
	registry := New(path, gitadapter.New())
	if listed, err := registry.List(); err != nil || len(listed) != 0 {
		t.Fatalf("initial list=%+v err=%v", listed, err)
	}
	if err := os.Mkdir(path, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := registry.BatchCreate([]models.WorkspaceInput{{Name: "Workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")}}); err == nil {
		t.Fatal("expected atomic replacement failure")
	}
	listed, err := registry.List()
	if err != nil || len(listed) != 0 {
		t.Fatalf("failed batch mutated records: list=%+v err=%v", listed, err)
	}
}

func TestConcurrentBatchCreateRechecksDuplicateUnderLock(t *testing.T) {
	root := newRegistryGitRepo(t)
	registry := New(filepath.Join(t.TempDir(), "workspaces.yaml"), gitadapter.New())
	input := []models.WorkspaceInput{{Name: "Workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")}}
	start := make(chan struct{})
	results := make(chan []BatchCreateResult, 2)
	errors := make(chan error, 2)
	var wait sync.WaitGroup
	for range 2 {
		wait.Add(1)
		go func() {
			defer wait.Done()
			<-start
			outcome, err := registry.BatchCreate(input)
			results <- outcome
			errors <- err
		}()
	}
	close(start)
	wait.Wait()
	close(results)
	close(errors)
	for err := range errors {
		if err != nil {
			t.Fatal(err)
		}
	}
	created := 0
	conflicted := 0
	for outcome := range results {
		if outcome[0].Err == nil {
			created++
		} else {
			conflicted++
		}
	}
	listed, err := registry.List()
	if err != nil || created != 1 || conflicted != 1 || len(listed) != 1 {
		t.Fatalf("created=%d conflicted=%d listed=%+v err=%v", created, conflicted, listed, err)
	}
}

func newRegistryGitRepo(t *testing.T) string {
	t.Helper()
	return initRegistryGitRepo(t, t.TempDir())
}

func initRegistryGitRepo(t *testing.T, root string) string {
	t.Helper()
	if output, err := exec.Command("git", "init", "-b", "main", root).CombinedOutput(); err != nil {
		t.Fatalf("git init: %v: %s", err, output)
	}
	if err := os.MkdirAll(filepath.Join(root, "plans"), 0o755); err != nil {
		t.Fatal(err)
	}
	if output, err := exec.Command("git", "-C", root, "add", ".").CombinedOutput(); err != nil {
		t.Fatalf("git add: %v: %s", err, output)
	}
	commit := exec.Command("git", "-C", root, "commit", "--allow-empty", "-m", "init")
	commit.Env = append(os.Environ(), "GIT_AUTHOR_NAME=Test", "GIT_AUTHOR_EMAIL=test@example.com", "GIT_COMMITTER_NAME=Test", "GIT_COMMITTER_EMAIL=test@example.com")
	if output, err := commit.CombinedOutput(); err != nil {
		t.Fatalf("git commit: %v: %s", err, output)
	}
	return root
}

// Only the server changes a hosted checkout, so no registered workspace lies inside one or holds one.
func TestNoRegisteredWorkspaceLiesInsideOrAroundAHostedCheckout(t *testing.T) {
	around := initRegistryGitRepo(t, t.TempDir())
	hostedPath := initRegistryGitRepo(t, filepath.Join(around, "checkout"))
	inside := initRegistryGitRepo(t, filepath.Join(hostedPath, "nested"))
	elsewhere := newRegistryGitRepo(t)
	registry := New(filepath.Join(t.TempDir(), "workspaces.yaml"), gitadapter.New())
	if _, err := registry.Declare(models.WorkspaceConfig{ID: "hosted", Name: "Hosted", Path: hostedPath, BaselineBranch: "main", Sources: models.SourceList("plans"), AccessMode: models.WorkspaceAccessModeHosted}); err != nil {
		t.Fatal(err)
	}
	input := func(path string) models.WorkspaceInput {
		return models.WorkspaceInput{Name: "Mine", Path: path, BaselineBranch: "main", Sources: models.SourceList("plans")}
	}
	for _, path := range []string{inside, around} {
		if _, err := registry.Create(input(path)); !errors.Is(err, apperrors.ErrHostedWorkspace) {
			t.Fatalf("Create(%s) error = %v, want ErrHostedWorkspace", path, err)
		}
	}
	results, err := registry.BatchCreate([]models.WorkspaceInput{input(inside), input(elsewhere)})
	if err != nil {
		t.Fatal(err)
	}
	if !errors.Is(results[0].Err, apperrors.ErrHostedWorkspace) || results[1].Err != nil {
		t.Fatalf("BatchCreate errors = %v, %v, want the hosted refusal and none", results[0].Err, results[1].Err)
	}
	if _, err := registry.Update(results[1].Workspace.ID, input(inside)); !errors.Is(err, apperrors.ErrHostedWorkspace) {
		t.Fatalf("Update into the checkout error = %v, want ErrHostedWorkspace", err)
	}
}
