package hosted

import (
	"errors"
	"fmt"
	"net/url"
	"strings"

	"kode-stream/internal/common/models"
)

// ErrNoJira reports a Jira choice that names no connection of the workspaces file.
var ErrNoJira = errors.New("the workspaces file declares no such Jira connection")

// JiraOption is one Jira connection of the workspaces file, as an admin may choose it for an added workspace. It shows
// the host and never the token's variable: a connection names an environment variable and a host, so one a browser
// wrote could send any secret of the server to any host.
type JiraOption struct {
	// From is the declared workspace that holds the connection.
	From           string `json:"from"`
	Name           string `json:"name"`
	Host           string `json:"host"`
	DeploymentType string `json:"deploymentType"`
	// ProjectKey is that workspace's own project, a default for the form.
	ProjectKey string `json:"projectKey"`

	connection models.JiraConnection
}

// declaredJira lists the Jira connection of each declared workspace that has one.
func declaredJira(file File) []JiraOption {
	options := []JiraOption{}
	for _, workspace := range file.Workspaces {
		if workspace.Jira == nil {
			continue
		}
		host := workspace.Jira.BaseURL
		if parsed, err := url.Parse(workspace.Jira.BaseURL); err == nil && parsed.Host != "" {
			host = parsed.Host
		}
		options = append(options, JiraOption{From: workspace.ID, Name: workspace.Name, Host: host, DeploymentType: workspace.Jira.DeploymentType, ProjectKey: workspace.Jira.ProjectKey, connection: *workspace.Jira})
	}
	return options
}

// sameJira compares two connections without their project: the host, the account and the token's variable.
func sameJira(a, b models.JiraConnection) bool {
	return a.DeploymentType == b.DeploymentType && a.BaseURL == b.BaseURL && a.AccountEmail == b.AccountEmail && a.TokenEnvVar == b.TokenEnvVar
}

// JiraOptions lists each distinct Jira connection of the workspaces file once, under the first workspace that holds it.
func (m *Manager) JiraOptions() []JiraOption {
	m.mu.Lock()
	defer m.mu.Unlock()
	options := []JiraOption{}
	for _, option := range m.jira {
		known := false
		for _, listed := range options {
			known = known || sameJira(listed.connection, option.connection)
		}
		if !known {
			options = append(options, option)
		}
	}
	return options
}

// jiraFor copies the connection of the declared workspace `from` and gives it another project. Neither names it: none.
func (m *Manager) jiraFor(from, projectKey string) (*models.JiraConnection, error) {
	from, projectKey = strings.TrimSpace(from), strings.TrimSpace(projectKey)
	if from == "" {
		if projectKey != "" {
			return nil, fmt.Errorf("%w: jiraProjectKey needs jiraFrom, a workspace of the file", ErrNoJira)
		}
		return nil, nil
	}
	if projectKey == "" {
		return nil, errors.New("a Jira connection needs a project key")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, option := range m.jira {
		if option.From == from {
			connection := option.connection
			connection.ProjectKey = projectKey
			return &connection, nil
		}
	}
	return nil, fmt.Errorf("%w: workspace %s", ErrNoJira, from)
}

// holdsJira reports whether a declared workspace still has this connection.
func (m *Manager) holdsJira(connection models.JiraConnection) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, option := range m.jira {
		if sameJira(option.connection, connection) {
			return true
		}
	}
	return false
}
