package registry_test

import (
	"errors"
	"kode-stream/internal/storage/storagetest"
	"kode-stream/internal/workspace/registry"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	apperrors "kode-stream/internal/common"
	"kode-stream/internal/common/models"
	gitadapter "kode-stream/internal/git"
)

func TestCreateDefaultsRegistrationModeToLocalPath(t *testing.T) {
	root := newRegistryGitRepo(t)
	workspaces := storagetest.Open(t, gitadapter.New()).Workspaces

	workspace, err := workspaces.Create(models.WorkspaceInput{Name: "Workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")})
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

func TestKnowledgeSettingsRoundTripAndSurviveUnrelatedUpdate(t *testing.T) {
	root := newRegistryGitRepo(t)
	workspaces := storagetest.Open(t, gitadapter.New()).Workspaces
	disabled := false
	created, err := workspaces.Create(models.WorkspaceInput{Name: "Workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans"), Knowledge: &models.KnowledgeSettings{Enabled: &disabled, EnrichExecutable: " tool ", EnrichArgs: []string{"--sync"}}})
	if err != nil {
		t.Fatal(err)
	}
	if created.Knowledge == nil || created.Knowledge.EnrichExecutable != "tool" || *created.Knowledge.Enabled {
		t.Fatalf("knowledge = %#v", created.Knowledge)
	}
	updated, err := workspaces.Update(created.ID, models.WorkspaceInput{Name: "Renamed", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}
	if updated.Knowledge == nil || updated.Knowledge.EnrichExecutable != "tool" {
		t.Fatalf("knowledge lost = %#v", updated.Knowledge)
	}
}

func TestValidateJiraConnectionNormalizesCloudAndServer(t *testing.T) {
	cloud, err := registry.ValidateJiraConnection(&models.JiraConnection{DeploymentType: " CLOUD ", BaseURL: "https://jira.example.com/", ProjectKey: "di", AccountEmail: " user@example.com ", TokenEnvVar: "JIRA_TOKEN"})
	if err != nil {
		t.Fatal(err)
	}
	if cloud.DeploymentType != "cloud" || cloud.BaseURL != "https://jira.example.com" || cloud.ProjectKey != "DI" || cloud.AccountEmail != "user@example.com" {
		t.Fatalf("cloud = %#v", cloud)
	}
	server, err := registry.ValidateJiraConnection(&models.JiraConnection{DeploymentType: "server", BaseURL: "http://127.0.0.1:8080", ProjectKey: "OPS", AccountEmail: "ignored", TokenEnvVar: "JIRA_PAT"})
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
		if _, err := registry.ValidateJiraConnection(connection); err == nil {
			t.Fatalf("expected rejection: %#v", connection)
		}
	}
}

func TestCreateRemoteCloneRequiresRemoteURL(t *testing.T) {
	root := newRegistryGitRepo(t)
	workspaces := storagetest.Open(t, gitadapter.New()).Workspaces

	_, err := workspaces.Create(models.WorkspaceInput{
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
	repository := storagetest.Open(t, gitadapter.New()).Workspaces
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

func TestConcurrentBatchCreateRechecksDuplicateUnderLock(t *testing.T) {
	root := newRegistryGitRepo(t)
	workspaces := storagetest.Open(t, gitadapter.New()).Workspaces
	input := []models.WorkspaceInput{{Name: "Workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")}}
	start := make(chan struct{})
	results := make(chan []registry.BatchCreateResult, 2)
	errors := make(chan error, 2)
	var wait sync.WaitGroup
	for range 2 {
		wait.Add(1)
		go func() {
			defer wait.Done()
			<-start
			outcome, err := workspaces.BatchCreate(input)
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
	listed, err := workspaces.List()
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
	workspaces := storagetest.Open(t, gitadapter.New()).Workspaces
	declarer := workspaces.(interface {
		Declare(models.WorkspaceConfig) (models.WorkspaceConfig, error)
	})
	if _, err := declarer.Declare(models.WorkspaceConfig{ID: "hosted", Name: "Hosted", Path: hostedPath, BaselineBranch: "main", Sources: models.SourceList("plans"), AccessMode: models.WorkspaceAccessModeHosted, CreatedAt: time.Now().UTC()}); err != nil {
		t.Fatal(err)
	}
	input := func(path string) models.WorkspaceInput {
		return models.WorkspaceInput{Name: "Mine", Path: path, BaselineBranch: "main", Sources: models.SourceList("plans")}
	}
	for _, path := range []string{inside, around} {
		if _, err := workspaces.Create(input(path)); !errors.Is(err, apperrors.ErrHostedWorkspace) {
			t.Fatalf("Create(%s) error = %v, want ErrHostedWorkspace", path, err)
		}
	}
	results, err := workspaces.BatchCreate([]models.WorkspaceInput{input(inside), input(elsewhere)})
	if err != nil {
		t.Fatal(err)
	}
	if !errors.Is(results[0].Err, apperrors.ErrHostedWorkspace) || results[1].Err != nil {
		t.Fatalf("BatchCreate errors = %v, %v, want the hosted refusal and none", results[0].Err, results[1].Err)
	}
	if _, err := workspaces.Update(results[1].Workspace.ID, input(inside)); !errors.Is(err, apperrors.ErrHostedWorkspace) {
		t.Fatalf("Update into the checkout error = %v, want ErrHostedWorkspace", err)
	}
}
