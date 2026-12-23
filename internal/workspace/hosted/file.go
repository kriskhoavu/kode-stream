// Package hosted reads the workspaces a headless server owns and keeps a checkout of each in its data directory.
package hosted

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"regexp"
	"strings"

	"gopkg.in/yaml.v3"

	"kode-stream/internal/common/models"
	"kode-stream/internal/system"
	"kode-stream/internal/workspace/registry"
	"kode-stream/internal/workspace/settingsfile"
)

const EnvWorkspacesFile = system.EnvWorkspacesFile

const maxFileBytes = 256 << 10

// File is the workspaces file. Its harness block has the shape of .kode-stream/settings.yaml's.
type File struct {
	Version      int          `yaml:"version"`
	Integrations Integrations `yaml:"integrations,omitempty"`
	Workspaces   []Workspace  `yaml:"workspaces"`
}

// Integrations are the outside systems the server's workspaces use, each declared once under an id. A workspace names
// one and adds what is its own.
type Integrations struct {
	Jira map[string]JiraIntegration `yaml:"jira,omitempty"`
}

// JiraIntegration is one Jira site and the account that reads it. It names the token's variable, never the token.
type JiraIntegration struct {
	DeploymentType string `yaml:"deploymentType"`
	BaseURL        string `yaml:"baseUrl"`
	AccountEmail   string `yaml:"accountEmail,omitempty"`
	TokenEnvVar    string `yaml:"tokenEnvVar"`
}

// connection is the integration as one workspace uses it, for that workspace's project.
func (j JiraIntegration) connection(id, projectKey string) *models.JiraConnection {
	return &models.JiraConnection{Integration: id, DeploymentType: j.DeploymentType, BaseURL: j.BaseURL, ProjectKey: projectKey, AccountEmail: j.AccountEmail, TokenEnvVar: j.TokenEnvVar}
}

type Workspace struct {
	ID            string                   `yaml:"id"`
	Name          string                   `yaml:"name"`
	RemoteURL     string                   `yaml:"remoteUrl"`
	DefaultBranch string                   `yaml:"defaultBranch"`
	Folders       []models.WorkspaceSource `yaml:"folders,omitempty"`
	// Jira names an integration of the file and the workspace's project: {integration, projectKey}. It may instead
	// hold a whole connection of its own. A Jira source needs it.
	Jira      *models.JiraConnection    `yaml:"jira,omitempty"`
	Knowledge *models.KnowledgeSettings `yaml:"knowledge,omitempty"`
	Harness   *settingsfile.Harness     `yaml:"harness,omitempty"`
}

var (
	idPattern     = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}$`)
	branchPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$`)
)

func Load(path string) (File, error) {
	handle, err := os.Open(path)
	if err != nil {
		return File{}, fmt.Errorf("%s: %w", EnvWorkspacesFile, err)
	}
	defer handle.Close()
	data, err := io.ReadAll(io.LimitReader(handle, maxFileBytes+1))
	if err != nil {
		return File{}, fmt.Errorf("%s: %w", EnvWorkspacesFile, err)
	}
	if len(data) > maxFileBytes {
		return File{}, fmt.Errorf("%s is larger than %d bytes", EnvWorkspacesFile, maxFileBytes)
	}
	return Parse(data)
}

// An unknown key fails, so a misspelt setting never passes silently.
func Parse(data []byte) (File, error) {
	var file File
	decoder := yaml.NewDecoder(bytes.NewReader(data))
	decoder.KnownFields(true)
	if err := decoder.Decode(&file); err != nil && !errors.Is(err, io.EOF) {
		return File{}, fmt.Errorf("%s does not parse: %w", EnvWorkspacesFile, err)
	}
	if file.Version != 1 {
		return File{}, fmt.Errorf("%s: version must be 1", EnvWorkspacesFile)
	}
	if err := file.Integrations.normalize(); err != nil {
		return File{}, fmt.Errorf("%s: %w", EnvWorkspacesFile, err)
	}
	seen := map[string]bool{}
	for i := range file.Workspaces {
		workspace := &file.Workspaces[i]
		if err := workspace.useIntegrations(file.Integrations); err != nil {
			return File{}, fmt.Errorf("%s: %w", EnvWorkspacesFile, err)
		}
		if err := workspace.normalize(); err != nil {
			return File{}, fmt.Errorf("%s: %w", EnvWorkspacesFile, err)
		}
		if seen[workspace.ID] {
			return File{}, fmt.Errorf("%s: workspace %s is declared twice", EnvWorkspacesFile, workspace.ID)
		}
		seen[workspace.ID] = true
	}
	return file, nil
}

// normalize checks each integration as the connection a workspace would get from it.
func (i *Integrations) normalize() error {
	for id, integration := range i.Jira {
		if !idPattern.MatchString(id) {
			return fmt.Errorf("integrations.jira: id %q must be lower-case letters, digits and -", id)
		}
		// The project is the workspace's own, so the check runs with a stand-in.
		checked, err := registry.ValidateJiraConnection(integration.connection(id, "KS"))
		if err != nil {
			return fmt.Errorf("integrations.jira.%s: %w", id, err)
		}
		i.Jira[id] = JiraIntegration{DeploymentType: checked.DeploymentType, BaseURL: checked.BaseURL, AccountEmail: checked.AccountEmail, TokenEnvVar: checked.TokenEnvVar}
	}
	return nil
}

// useIntegrations fills a connection that names an integration. Such a connection sets its project alone.
func (w *Workspace) useIntegrations(integrations Integrations) error {
	if w.Jira == nil || strings.TrimSpace(w.Jira.Integration) == "" {
		return nil
	}
	id := strings.TrimSpace(w.Jira.Integration)
	if w.Jira.DeploymentType != "" || w.Jira.BaseURL != "" || w.Jira.AccountEmail != "" || w.Jira.TokenEnvVar != "" {
		return fmt.Errorf("workspace %s: jira names the integration %s, so it sets projectKey alone", strings.TrimSpace(w.ID), id)
	}
	integration, ok := integrations.Jira[id]
	if !ok {
		return fmt.Errorf("workspace %s: integrations.jira declares no %s", strings.TrimSpace(w.ID), id)
	}
	w.Jira = integration.connection(id, w.Jira.ProjectKey)
	return nil
}

func (w *Workspace) normalize() error {
	w.ID = strings.TrimSpace(w.ID)
	if !idPattern.MatchString(w.ID) {
		return fmt.Errorf("workspace id %q must be lower-case letters, digits and -", w.ID)
	}
	w.Name = strings.TrimSpace(w.Name)
	if w.Name == "" {
		w.Name = w.ID
	}
	w.RemoteURL = strings.TrimSpace(w.RemoteURL)
	if err := checkRemote(w.RemoteURL); err != nil {
		return fmt.Errorf("workspace %s: %w", w.ID, err)
	}
	w.DefaultBranch = strings.TrimSpace(w.DefaultBranch)
	if w.DefaultBranch == "" {
		w.DefaultBranch = "main"
	}
	if !branchPattern.MatchString(w.DefaultBranch) || strings.Contains(w.DefaultBranch, "..") {
		return fmt.Errorf("workspace %s: defaultBranch %q is not a branch name", w.ID, w.DefaultBranch)
	}
	if len(w.Folders) == 0 {
		w.Folders = []models.WorkspaceSource{{Path: "plans"}}
	}
	for i, folder := range w.Folders {
		if len(folder.ShownIn) == 0 {
			folder.ShownIn = models.DefaultShownIn(folder.Path)
		}
		normalized, err := folder.Normalized()
		if err != nil {
			return fmt.Errorf("workspace %s: %w", w.ID, err)
		}
		w.Folders[i] = normalized
	}
	jira, err := registry.ValidateJiraConnection(w.Jira)
	if err != nil {
		return fmt.Errorf("workspace %s: %w", w.ID, err)
	}
	w.Jira = jira
	if w.Harness != nil {
		if err := settingsfile.Validate(settingsfile.File{Version: 1, Harness: w.Harness}); err != nil {
			return fmt.Errorf("workspace %s: %s", w.ID, strings.TrimPrefix(err.Error(), settingsfile.Path+": "))
		}
	}
	return nil
}

// A token in the URL would be stored and logged, so the file names its variable instead.
func checkRemote(remote string) error {
	if remote == "" {
		return errors.New("remoteUrl is required")
	}
	if strings.ContainsAny(remote, "\n\r ") {
		return errors.New("remoteUrl must be one line without spaces")
	}
	if strings.HasPrefix(remote, "-") {
		return errors.New("remoteUrl must not start with -")
	}
	parsed, err := url.Parse(remote)
	if err != nil {
		// git@host:path is not a URL. A URL that does not parse may hide a token, and the error would print it.
		if strings.Contains(remote, "://") {
			return errors.New("remoteUrl is not a valid URL")
		}
		return nil
	}
	if parsed.User != nil {
		if _, hasPassword := parsed.User.Password(); hasPassword {
			return errors.New("remoteUrl must not hold a password or token")
		}
	}
	return nil
}

// Parts lists the settings the file declares for this workspace, which the board may not change.
func (w Workspace) Parts() []string {
	if w.Harness == nil {
		return []string{}
	}
	return settingsfile.File{Version: 1, Harness: w.Harness}.Has()
}
