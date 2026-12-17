// Package registrytest holds an in-memory workspace registry for the tests of packages that the store imports, which
// cannot open the store without an import cycle. No production code imports it.
package registrytest

import (
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"kode-stream/internal/common/models"
	gitadapter "kode-stream/internal/git"
	appruntime "kode-stream/internal/runtime"
	"kode-stream/internal/workspace/registry"
)

type Registry struct {
	mu        sync.Mutex
	validator registry.Validator
	records   []models.WorkspaceConfig
}

var _ registry.Repository = (*Registry)(nil)

func New(git *gitadapter.GitAdapter) *Registry {
	return &Registry{validator: registry.NewValidator(git)}
}

func (r *Registry) List() ([]models.WorkspaceConfig, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]models.WorkspaceConfig{}, r.records...), nil
}

func (r *Registry) Get(id string) (models.WorkspaceConfig, bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	index := r.find(id)
	if index < 0 {
		return models.WorkspaceConfig{}, false, nil
	}
	return r.records[index], true, nil
}

func (r *Registry) Create(input models.WorkspaceInput) (models.WorkspaceConfig, error) {
	workspace, err := r.validator.Validate(input)
	if err != nil {
		return models.WorkspaceConfig{}, err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := r.admit(workspace, ""); err != nil {
		return models.WorkspaceConfig{}, err
	}
	r.records = append(r.records, workspace)
	return workspace, nil
}

func (r *Registry) Validate(input models.WorkspaceInput) (models.WorkspaceConfig, error) {
	return r.validator.Validate(input)
}

func (r *Registry) Path() string { return "memory" }

func (r *Registry) BatchCreate(inputs []models.WorkspaceInput) ([]registry.BatchCreateResult, error) {
	results := make([]registry.BatchCreateResult, len(inputs))
	for i, input := range inputs {
		results[i].Workspace, results[i].Err = r.Create(input)
	}
	return results, nil
}

func (r *Registry) Update(id string, input models.WorkspaceInput) (models.WorkspaceConfig, error) {
	existing, found, _ := r.Get(id)
	if !found {
		return models.WorkspaceConfig{}, errors.New("workspace not found")
	}
	if strings.TrimSpace(string(input.RegistrationMode)) == "" {
		input.RegistrationMode = existing.RegistrationMode
	}
	if strings.TrimSpace(input.RemoteURL) == "" {
		input.RemoteURL = existing.RemoteURL
	}
	if input.Knowledge == nil {
		input.Knowledge = existing.Knowledge
	}
	if input.Runtime == nil {
		input.Runtime = existing.Runtime
	}
	workspace, err := r.validator.Validate(input)
	if err != nil {
		return models.WorkspaceConfig{}, err
	}
	workspace.ID, workspace.CreatedAt = existing.ID, existing.CreatedAt
	workspace.LastScannedAt, workspace.LastSelectedBranch = existing.LastScannedAt, existing.LastSelectedBranch
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := r.admit(workspace, id); err != nil {
		return models.WorkspaceConfig{}, err
	}
	r.records[r.find(id)] = workspace
	return workspace, nil
}

// Declare writes a workspace under its own id, as a workspaces file declares it.
func (r *Registry) Declare(workspace models.WorkspaceConfig) (models.WorkspaceConfig, error) {
	if workspace.Runtime != nil {
		runtime, err := appruntime.NormalizeRuntimeConfig(workspace.Runtime)
		if err != nil {
			return models.WorkspaceConfig{}, err
		}
		workspace.Runtime = runtime
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, existing := range r.records {
		if existing.ID != workspace.ID && samePath(existing.Path, workspace.Path) {
			return models.WorkspaceConfig{}, fmt.Errorf("workspace %s already uses %s", existing.ID, workspace.Path)
		}
	}
	if index := r.find(workspace.ID); index >= 0 {
		workspace.CreatedAt, workspace.LastScannedAt = r.records[index].CreatedAt, r.records[index].LastScannedAt
		workspace.LastSelectedBranch, workspace.Runtime = r.records[index].LastSelectedBranch, r.records[index].Runtime
		r.records[index] = workspace
		return workspace, nil
	}
	r.records = append(r.records, workspace)
	return workspace, nil
}

func (r *Registry) Delete(id string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	index := r.find(id)
	if index < 0 {
		return errors.New("workspace not found")
	}
	r.records = append(r.records[:index], r.records[index+1:]...)
	return nil
}

func (r *Registry) TouchScanned(id string, scannedAt time.Time) error {
	return r.patch(id, func(workspace *models.WorkspaceConfig) { workspace.LastScannedAt = scannedAt })
}

func (r *Registry) SetLastSelectedBranch(id, branch string) error {
	return r.patch(id, func(workspace *models.WorkspaceConfig) { workspace.LastSelectedBranch = strings.TrimSpace(branch) })
}

func (r *Registry) MarkManagedCloneCleanup(id string) error {
	return r.patch(id, func(workspace *models.WorkspaceConfig) { workspace.ManagedCloneCleanupPending = true })
}

func (r *Registry) SetRuntime(id string, runtimeConfig *models.WorkspaceRuntimeConfig) (models.WorkspaceConfig, error) {
	normalized, err := appruntime.NormalizeRuntimeConfig(runtimeConfig)
	if err != nil {
		return models.WorkspaceConfig{}, err
	}
	if err := r.patch(id, func(workspace *models.WorkspaceConfig) { workspace.Runtime = normalized }); err != nil {
		return models.WorkspaceConfig{}, err
	}
	workspace, _, err := r.Get(id)
	return workspace, err
}

func (r *Registry) patch(id string, apply func(*models.WorkspaceConfig)) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	index := r.find(id)
	if index < 0 {
		return errors.New("workspace not found")
	}
	apply(&r.records[index])
	return nil
}

func (r *Registry) admit(workspace models.WorkspaceConfig, skipID string) error {
	for _, existing := range r.records {
		if existing.ID != skipID && samePath(existing.Path, workspace.Path) {
			return errors.New("workspace already registered")
		}
	}
	return registry.OutsideHosted(r.records, workspace, skipID)
}

func (r *Registry) find(id string) int {
	for index, workspace := range r.records {
		if workspace.ID == id {
			return index
		}
	}
	return -1
}

func samePath(a, b string) bool {
	ar, _ := filepath.EvalSymlinks(a)
	br, _ := filepath.EvalSymlinks(b)
	return filepath.Clean(ar) == filepath.Clean(br)
}
