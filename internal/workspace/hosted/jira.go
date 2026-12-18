package hosted

import (
	"errors"
	"fmt"
	"net/url"
	"sort"
	"strings"

	"kode-stream/internal/common/models"
)

// ErrNoJira reports a Jira choice that names no integration of the workspaces file.
var ErrNoJira = errors.New("the workspaces file declares no such Jira integration")

// JiraOption is one Jira integration of the workspaces file, as an admin may choose it for an added workspace. It shows
// the host and never the token's variable: a connection names an environment variable and a host, so one a browser
// wrote could send any secret of the server to any host.
type JiraOption struct {
	ID             string `json:"id"`
	Host           string `json:"host"`
	DeploymentType string `json:"deploymentType"`

	integration JiraIntegration
}

// jiraOptions lists the file's Jira integrations by id.
func jiraOptions(file File) []JiraOption {
	ids := make([]string, 0, len(file.Integrations.Jira))
	for id := range file.Integrations.Jira {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	options := make([]JiraOption, 0, len(ids))
	for _, id := range ids {
		integration := file.Integrations.Jira[id]
		host := integration.BaseURL
		if parsed, err := url.Parse(integration.BaseURL); err == nil && parsed.Host != "" {
			host = parsed.Host
		}
		options = append(options, JiraOption{ID: id, Host: host, DeploymentType: integration.DeploymentType, integration: integration})
	}
	return options
}

// JiraOptions lists the Jira integrations an added workspace may use.
func (m *Manager) JiraOptions() []JiraOption {
	m.mu.Lock()
	defer m.mu.Unlock()
	return append([]JiraOption{}, m.jira...)
}

// jiraFor is the connection of a workspace that uses the integration id for its own project. Neither is named: none.
func (m *Manager) jiraFor(id, projectKey string) (*models.JiraConnection, error) {
	id, projectKey = strings.TrimSpace(id), strings.TrimSpace(projectKey)
	if id == "" {
		if projectKey != "" {
			return nil, fmt.Errorf("%w: jiraProjectKey needs jiraIntegration", ErrNoJira)
		}
		return nil, nil
	}
	if projectKey == "" {
		return nil, errors.New("a Jira connection needs a project key")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, option := range m.jira {
		if option.ID == id {
			return option.integration.connection(id, projectKey), nil
		}
	}
	return nil, fmt.Errorf("%w: %s", ErrNoJira, id)
}

// currentJira is a stored connection as the file declares its integration now, or nil once the file declares none.
func (m *Manager) currentJira(stored models.JiraConnection) *models.JiraConnection {
	connection, err := m.jiraFor(stored.Integration, stored.ProjectKey)
	if err != nil {
		return nil
	}
	return connection
}
