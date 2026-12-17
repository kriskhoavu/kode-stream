package registry

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	apperrors "kode-stream/internal/common"
	"kode-stream/internal/common/models"
)

type Repository interface {
	List() ([]models.WorkspaceConfig, error)
	Get(string) (models.WorkspaceConfig, bool, error)
	Create(models.WorkspaceInput) (models.WorkspaceConfig, error)
	Validate(models.WorkspaceInput) (models.WorkspaceConfig, error)
	Path() string
	BatchCreate([]models.WorkspaceInput) ([]BatchCreateResult, error)
	Update(string, models.WorkspaceInput) (models.WorkspaceConfig, error)
	Delete(string) error
	TouchScanned(string, time.Time) error
	SetLastSelectedBranch(string, string) error
	SetRuntime(string, *models.WorkspaceRuntimeConfig) (models.WorkspaceConfig, error)
}

type BatchCreateResult struct {
	Workspace models.WorkspaceConfig
	Err       error
}

func expandHome(path string) string {
	if path == "~" || strings.HasPrefix(path, "~/") {
		if home, err := os.UserHomeDir(); err == nil {
			return filepath.Join(home, strings.TrimPrefix(path, "~/"))
		}
	}
	return path
}

// OutsideHosted refuses a registered workspace whose folder lies inside a hosted workspace's checkout or holds one:
// only the server changes a hosted checkout.
func OutsideHosted(records []models.WorkspaceConfig, workspace models.WorkspaceConfig, skipID string) error {
	path := resolvedPath(workspace.Path)
	for _, existing := range records {
		if existing.ID == skipID || existing.AccessMode != models.WorkspaceAccessModeHosted {
			continue
		}
		hosted := resolvedPath(existing.Path)
		if within(path, hosted) || within(hosted, path) {
			return fmt.Errorf("%w: %s overlaps the checkout of hosted workspace %s", apperrors.ErrHostedWorkspace, workspace.Path, existing.ID)
		}
	}
	return nil
}

func resolvedPath(path string) string {
	if resolved, err := filepath.EvalSymlinks(path); err == nil {
		return resolved
	}
	if absolute, err := filepath.Abs(path); err == nil {
		return filepath.Clean(absolute)
	}
	return filepath.Clean(path)
}

// within reports whether path is root or lies below it.
func within(path, root string) bool {
	relative, err := filepath.Rel(root, path)
	return err == nil && relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator))
}

func slug(s string) string {
	re := regexp.MustCompile(`[^a-z0-9]+`)
	out := strings.Trim(re.ReplaceAllString(strings.ToLower(s), "-"), "-")
	if out == "" {
		return "workspace"
	}
	return out
}

func shortHash(s string) string {
	var h uint32 = 2166136261
	for _, b := range []byte(s) {
		h ^= uint32(b)
		h *= 16777619
	}
	return fmt.Sprintf("%08x", h)
}
