package hosted

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"

	"kode-stream/internal/common/models"
)

var (
	// ErrDeclared reports a workspace the workspaces file declares: only the file changes it.
	ErrDeclared = errors.New("workspace is declared in the workspaces file")
	// ErrTaken reports an id that a workspace already holds.
	ErrTaken = errors.New("workspace id is taken")
	// ErrBusy reports a workspace whose clone is still running.
	ErrBusy = errors.New("workspace is still cloning")
	// ErrUnknown reports an id no hosted workspace holds.
	ErrUnknown = errors.New("hosted workspace not found")
)

const (
	StateReady   = "ready"
	StateCloning = "cloning"
	StateFailed  = "failed"
)

// Store is the workspace registry the manager reads and declares workspaces in.
type Store interface {
	Registry
	List() ([]models.WorkspaceConfig, error)
	Get(id string) (models.WorkspaceConfig, bool, error)
}

// Entry is one hosted workspace as the server holds it now.
type Entry struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	RemoteURL     string `json:"remoteUrl"`
	DefaultBranch string `json:"defaultBranch,omitempty"`
	// Declared marks a workspace of the workspaces file. Every other one was added from the allowed remotes.
	Declared bool   `json:"declared"`
	State    string `json:"state"`
	Error    string `json:"error,omitempty"`

	workspace Workspace
}

// AddInput names a remote to add. Only the URL is required.
type AddInput struct {
	RemoteURL     string                   `json:"remoteUrl"`
	ID            string                   `json:"id"`
	Name          string                   `json:"name"`
	DefaultBranch string                   `json:"defaultBranch"`
	Folders       []models.WorkspaceSource `json:"folders"`
	// JiraIntegration names a Jira integration of the workspaces file, and JiraProjectKey the workspace's project.
	// The input names no host and no token: both come from the file.
	JiraIntegration string `json:"jiraIntegration"`
	JiraProjectKey  string `json:"jiraProjectKey"`
}

// Manager keeps a server's hosted workspaces: those the workspaces file declares, and those an admin adds from the
// allowed remotes. An added workspace is hosted like a declared one, and its record outlives a restart.
type Manager struct {
	Syncer  Syncer
	Allowed Allowed
	Store   Store
	// Report receives every settled workspace after a change, so the harness knows which are ready.
	Report func(context.Context, []Result)
	// Forget drops what the harness holds for a workspace that was removed.
	Forget func(context.Context, string) error

	mu      sync.Mutex
	order   []string
	entries map[string]*Entry
	// The Jira integrations of the workspaces file. An added workspace uses one of them or has no Jira.
	jira []JiraOption
	// One clone runs at a time.
	work sync.Mutex
}

// Start syncs the declared workspaces, then every added workspace the registry holds. One whose remote left the allowed
// list keeps its record and is not fetched. Its Jira connection follows the file's integration, and is dropped once
// the file declares that integration no more.
func (m *Manager) Start(ctx context.Context, file File) {
	m.mu.Lock()
	m.order, m.entries, m.jira = nil, map[string]*Entry{}, jiraOptions(file)
	m.mu.Unlock()
	for _, result := range m.Syncer.Sync(ctx, file) {
		m.settle(result.Workspace, true, result.Error)
	}
	records, err := m.Store.List()
	if err != nil {
		records = nil
	}
	for _, record := range records {
		if record.AccessMode != models.WorkspaceAccessModeHosted || m.known(record.ID) {
			continue
		}
		if record.Jira != nil {
			current := m.currentJira(*record.Jira)
			if current == nil {
				log.Printf("hosted workspace %s: the workspaces file declares no Jira integration %q, so the workspace has no Jira", record.ID, record.Jira.Integration)
			}
			if current == nil || *current != *record.Jira {
				record.Jira = current
				if _, err := m.Store.Declare(record); err != nil {
					log.Printf("hosted workspace %s: updating its Jira connection: %v", record.ID, err)
				}
			}
		}
		workspace := Workspace{ID: record.ID, Name: record.Name, RemoteURL: record.RemoteURL, DefaultBranch: record.BaselineBranch, Folders: record.Sources, Jira: record.Jira, Knowledge: record.Knowledge}
		if !m.Allowed.Holds(record.RemoteURL) {
			m.settle(workspace, false, fmt.Sprintf("%s lists no entry that holds its remote, so it is not fetched", EnvAllowedRemotes))
			continue
		}
		_, err := m.Syncer.syncOne(ctx, workspace)
		m.settle(workspace, false, errorText(err))
	}
	m.report(ctx)
}

// Entries lists the hosted workspaces in the order the server learned of them.
func (m *Manager) Entries() []Entry {
	m.mu.Lock()
	defer m.mu.Unlock()
	entries := make([]Entry, 0, len(m.order))
	for _, id := range m.order {
		entries = append(entries, *m.entries[id])
	}
	return entries
}

// Add checks the remote against the allowed list and starts its clone. The entry answers how the clone went.
func (m *Manager) Add(input AddInput) (Entry, error) {
	if m.Allowed.Empty() {
		return Entry{}, fmt.Errorf("%w: %s lists no remote", ErrNotAllowed, EnvAllowedRemotes)
	}
	clone, err := m.Allowed.Resolve(input.RemoteURL)
	if err != nil {
		return Entry{}, err
	}
	jira, err := m.jiraFor(input.JiraIntegration, input.JiraProjectKey)
	if err != nil {
		return Entry{}, err
	}
	name := repositoryName(clone)
	workspace := Workspace{ID: strings.TrimSpace(input.ID), Name: strings.TrimSpace(input.Name), RemoteURL: clone, DefaultBranch: strings.TrimSpace(input.DefaultBranch), Folders: input.Folders, Jira: jira}
	if workspace.Name == "" {
		workspace.Name = name
	}
	// The id follows the name, so a second workspace of one repository takes another name.
	if workspace.ID == "" {
		workspace.ID = idFrom(workspace.Name)
	}
	followsRemote := workspace.DefaultBranch == ""
	if err := workspace.normalize(); err != nil {
		return Entry{}, err
	}
	if followsRemote {
		workspace.DefaultBranch = ""
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	if m.entries == nil {
		m.entries = map[string]*Entry{}
	}
	if existing, ok := m.entries[workspace.ID]; ok {
		switch {
		case existing.Declared:
			return Entry{}, fmt.Errorf("%w: %s", ErrDeclared, workspace.ID)
		case existing.State == StateCloning:
			return Entry{}, fmt.Errorf("%w: %s", ErrBusy, workspace.ID)
		case existing.State == StateReady:
			return Entry{}, fmt.Errorf("%w: %s", ErrTaken, workspace.ID)
		}
	} else if _, found, err := m.Store.Get(workspace.ID); err != nil {
		return Entry{}, err
	} else if found {
		return Entry{}, fmt.Errorf("%w: %s", ErrTaken, workspace.ID)
	}
	entry := m.put(workspace, false, StateCloning, "")
	go m.clone(workspace)
	return entry, nil
}

func (m *Manager) clone(workspace Workspace) {
	m.work.Lock()
	defer m.work.Unlock()
	ctx := context.Background()
	config, err := m.Syncer.syncOne(ctx, workspace)
	if err != nil {
		// A clone that registered nothing leaves no checkout behind.
		if _, found, getErr := m.Store.Get(workspace.ID); getErr == nil && !found {
			_ = m.removeCheckout(workspace.ID)
		}
	} else {
		workspace.DefaultBranch = config.BaselineBranch
	}
	m.settle(workspace, false, errorText(err))
	m.report(ctx)
}

// Remove takes an added workspace out of the registry, with its checkout. remove deletes the registry's record.
func (m *Manager) Remove(ctx context.Context, id string, remove func(string) error) error {
	id = strings.TrimSpace(id)
	if !idPattern.MatchString(id) {
		return ErrUnknown
	}
	m.mu.Lock()
	entry, known := m.entries[id]
	switch {
	case known && entry.Declared:
		m.mu.Unlock()
		return fmt.Errorf("%w: %s", ErrDeclared, id)
	case known && entry.State == StateCloning:
		m.mu.Unlock()
		return fmt.Errorf("%w: %s", ErrBusy, id)
	}
	m.mu.Unlock()

	record, found, err := m.Store.Get(id)
	if err != nil {
		return err
	}
	if found && record.AccessMode != models.WorkspaceAccessModeHosted {
		return ErrUnknown
	}
	if !found && !known {
		return ErrUnknown
	}
	if found {
		if err := remove(id); err != nil {
			return err
		}
	}
	if err := m.removeCheckout(id); err != nil {
		return fmt.Errorf("remove the checkout of %s: %w", id, err)
	}
	m.mu.Lock()
	delete(m.entries, id)
	for i, known := range m.order {
		if known == id {
			m.order = append(m.order[:i], m.order[i+1:]...)
			break
		}
	}
	m.mu.Unlock()
	m.report(ctx)
	if m.Forget != nil {
		if err := m.Forget(ctx, id); err != nil {
			return fmt.Errorf("drop the harness settings of %s: %w", id, err)
		}
	}
	return nil
}

// removeCheckout deletes one folder of the hosted root, and nothing when the manager has no root.
func (m *Manager) removeCheckout(id string) error {
	if m.Syncer.Root == "" || !idPattern.MatchString(id) {
		return nil
	}
	return os.RemoveAll(filepath.Join(m.Syncer.Root, id))
}

func (m *Manager) known(id string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	_, ok := m.entries[id]
	return ok
}

func (m *Manager) settle(workspace Workspace, declared bool, problem string) {
	state := StateReady
	if problem != "" {
		state = StateFailed
	}
	m.mu.Lock()
	m.put(workspace, declared, state, problem)
	m.mu.Unlock()
}

// put writes an entry. The caller holds the lock.
func (m *Manager) put(workspace Workspace, declared bool, state, problem string) Entry {
	if m.entries == nil {
		m.entries = map[string]*Entry{}
	}
	if _, ok := m.entries[workspace.ID]; !ok {
		m.order = append(m.order, workspace.ID)
	}
	entry := &Entry{ID: workspace.ID, Name: workspace.Name, RemoteURL: workspace.RemoteURL, DefaultBranch: workspace.DefaultBranch, Declared: declared, State: state, Error: problem, workspace: workspace}
	m.entries[workspace.ID] = entry
	return *entry
}

func (m *Manager) report(ctx context.Context) {
	if m.Report == nil {
		return
	}
	entries := m.Entries()
	results := make([]Result, 0, len(entries))
	for _, entry := range entries {
		if entry.State == StateCloning {
			continue
		}
		results = append(results, Result{Workspace: entry.workspace, Ready: entry.State == StateReady, Error: entry.Error})
	}
	m.Report(ctx, results)
}

func errorText(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

var notID = regexp.MustCompile(`[^a-z0-9]+`)

// idFrom turns a repository name into a workspace id.
func idFrom(name string) string {
	id := strings.Trim(notID.ReplaceAllString(strings.ToLower(name), "-"), "-")
	if len(id) > 63 {
		id = strings.Trim(id[:63], "-")
	}
	return id
}
