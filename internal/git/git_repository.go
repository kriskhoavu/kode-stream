package git

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"kode-stream/internal/common/models"
)

type GitAdapter struct {
	timeout      time.Duration
	cloneTimeout time.Duration
	mutations    sync.Map
}

var (
	ErrBranchSwitchDecisionRequired = errors.New("branch switch decision required")
	ErrCarryChangesUnsafe           = errors.New("local changes could be overwritten by the target branch")
	ErrTreeLimit                    = errors.New("git tree exceeds the review limit")
	ErrBlobLimit                    = errors.New("git blob exceeds the review limit")
	ErrOutputLimit                  = errors.New("git command output exceeds the safety limit")
)

func New() *GitAdapter {
	return &GitAdapter{timeout: 5 * time.Second, cloneTimeout: 10 * time.Minute}
}

func (g *GitAdapter) WorkspaceRoot(path string) (string, error) {
	out, err := g.run(path, "rev-parse", "--show-toplevel")
	if err != nil {
		return "", err
	}
	return filepath.Clean(strings.TrimSpace(out)), nil
}

func (g *GitAdapter) ValidateBranch(workspacePath, branch string) error {
	_, err := g.run(workspacePath, "show-ref", "--verify", "refs/heads/"+branch)
	return err
}

func (g *GitAdapter) ResolveBranch(workspacePath, branch string) (string, string, error) {
	return g.ResolveBranchContext(context.Background(), workspacePath, branch)
}

func (g *GitAdapter) ResolveBranchContext(ctx context.Context, workspacePath, branch string) (string, string, error) {
	ref := "refs/heads/" + branch
	out, err := g.runContextLimited(ctx, workspacePath, 1<<20, "rev-parse", "--verify", ref+"^{commit}")
	if err != nil {
		return "", "", err
	}
	return ref, strings.TrimSpace(string(out)), nil
}

func (g *GitAdapter) CurrentBranch(workspacePath string) (string, error) {
	return g.CurrentBranchContext(context.Background(), workspacePath)
}

func (g *GitAdapter) CurrentBranchContext(ctx context.Context, workspacePath string) (string, error) {
	out, err := g.runContextLimited(ctx, workspacePath, 1<<20, "branch", "--show-current")
	if err != nil {
		return "", err
	}
	branch := strings.TrimSpace(string(out))
	if branch == "" {
		return "HEAD", nil
	}
	return branch, nil
}

func (g *GitAdapter) RemoteURL(workspacePath string) (string, error) {
	out, err := g.run(workspacePath, "config", "--get", "remote.origin.url")
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(out), nil
}

func (g *GitAdapter) ListBranches(workspacePath string) ([]string, error) {
	return g.ListBranchesContext(context.Background(), workspacePath)
}

func (g *GitAdapter) ListBranchesContext(ctx context.Context, workspacePath string) ([]string, error) {
	out, err := g.runContextLimited(ctx, workspacePath, 1<<20, "for-each-ref", "--format=%(refname:short)", "refs/heads")
	if err != nil {
		return nil, err
	}
	var branches []string
	for _, line := range strings.Split(string(out), "\n") {
		line = strings.TrimSpace(line)
		if line != "" {
			branches = append(branches, line)
		}
	}
	return branches, nil
}

func (g *GitAdapter) ListStashes(workspacePath string) ([]models.GitStashEntry, error) {
	return g.ListStashesContext(context.Background(), workspacePath)
}

func (g *GitAdapter) ListStashesContext(ctx context.Context, workspacePath string) ([]models.GitStashEntry, error) {
	out, err := g.runContextLimited(ctx, workspacePath, 1<<20, "stash", "list", "--format=%gd%x1f%s")
	if err != nil {
		return nil, err
	}
	entries := make([]models.GitStashEntry, 0)
	for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		parts := strings.SplitN(line, "\x1f", 2)
		if len(parts) != 2 || strings.TrimSpace(parts[0]) == "" {
			continue
		}
		entries = append(entries, models.GitStashEntry{Ref: strings.TrimSpace(parts[0]), Message: strings.TrimSpace(parts[1])})
	}
	return entries, nil
}

func (g *GitAdapter) ApplyStash(workspacePath, ref string) error {
	return g.ApplyStashContext(context.Background(), workspacePath, ref)
}

func (g *GitAdapter) ApplyStashContext(ctx context.Context, workspacePath, ref string) error {
	if !regexp.MustCompile(`^stash@\{[0-9]+\}$`).MatchString(strings.TrimSpace(ref)) {
		return fmt.Errorf("invalid stash reference")
	}
	_, err := g.runContextLimited(ctx, workspacePath, 1<<20, "stash", "apply", "--index", ref)
	return err
}

// BranchHead is one local or origin branch with the commit it points at.
type BranchHead struct {
	// Name is the short name: feature/X for a local branch, origin/feature/X for its copy on origin.
	Name        string
	Ref         string
	Commit      string
	CommittedAt time.Time
	Remote      bool
}

// ListBranchHeadsContext lists local branches and origin's branches, without origin/HEAD.
func (g *GitAdapter) ListBranchHeadsContext(ctx context.Context, workspacePath string) ([]BranchHead, error) {
	out, err := g.runContextLimited(ctx, workspacePath, 8<<20, "for-each-ref",
		"--format=%(refname)%00%(objectname)%00%(committerdate:unix)", "refs/heads", "refs/remotes/origin")
	if err != nil {
		return nil, err
	}
	heads := []BranchHead{}
	for _, line := range strings.Split(string(out), "\n") {
		parts := strings.Split(strings.TrimSpace(line), "\x00")
		if len(parts) != 3 || parts[0] == "" {
			continue
		}
		ref := parts[0]
		head := BranchHead{Ref: ref, Commit: parts[1]}
		switch {
		case strings.HasPrefix(ref, "refs/heads/"):
			head.Name = strings.TrimPrefix(ref, "refs/heads/")
		case strings.HasPrefix(ref, "refs/remotes/origin/"):
			head.Name = "origin/" + strings.TrimPrefix(ref, "refs/remotes/origin/")
			head.Remote = true
			if head.Name == "origin/HEAD" {
				continue
			}
		default:
			continue
		}
		if seconds, err := strconv.ParseInt(parts[2], 10, 64); err == nil {
			head.CommittedAt = time.Unix(seconds, 0).UTC()
		}
		heads = append(heads, head)
	}
	return heads, nil
}

// FolderTreesSinceContext lists every tree object each folder under roots held in the commits after base up to
// head, by folder path. An empty root means the whole repository.
func (g *GitAdapter) FolderTreesSinceContext(ctx context.Context, workspacePath, base, head string, roots []string) (map[string]map[string]bool, error) {
	args := []string{"log", "--format=", "--raw", "-t", "--no-abbrev", "--no-renames", base + ".." + head}
	paths := []string{"--"}
	for _, root := range roots {
		if root = strings.Trim(root, "/"); root == "" || root == "." {
			paths = nil
			break
		}
		paths = append(paths, root)
	}
	args = append(args, paths...)
	out, err := g.runContextLimited(ctx, workspacePath, 64<<20, args...)
	if err != nil {
		return nil, err
	}
	folders := map[string]map[string]bool{}
	for _, line := range strings.Split(string(out), "\n") {
		// :<old mode> <new mode> <old object> <new object> <status>\t<path>
		meta, path, ok := strings.Cut(strings.TrimPrefix(line, ":"), "\t")
		fields := strings.Fields(meta)
		if !ok || !strings.HasPrefix(line, ":") || len(fields) < 4 || fields[1] != "040000" {
			continue
		}
		if folders[path] == nil {
			folders[path] = map[string]bool{}
		}
		folders[path][fields[3]] = true
	}
	return folders, nil
}

// MergeBaseContext names the best common ancestor of two commits.
func (g *GitAdapter) MergeBaseContext(ctx context.Context, workspacePath, a, b string) (string, error) {
	out, err := g.runContextLimited(ctx, workspacePath, 256, "merge-base", a, b)
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(out)), nil
}
