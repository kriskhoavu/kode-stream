package gitworktree

import (
	"context"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"

	"kode-stream/internal/common/models"
	"kode-stream/internal/harness/ports"
)

func cleanRunPath(raw string) (string, error) {
	clean := path.Clean(strings.TrimSpace(filepath.ToSlash(raw)))
	if clean == "." || clean == "/" {
		return "", nil
	}
	if clean == ".." || strings.HasPrefix(clean, "../") || strings.HasPrefix(clean, "/") {
		return "", fmt.Errorf("path %q leaves the run's copy", raw)
	}
	return clean, nil
}

func (a *Adapter) ListRunTree(ctx context.Context, workspace models.WorkspaceConfig, worktreePath, branch, dir string) ([]ports.RunTreeEntry, string, error) {
	clean, err := cleanRunPath(dir)
	if err != nil {
		return nil, "", err
	}
	if a.liveWorktree(worktreePath) {
		if paths, err := a.Git.ListFilesContext(ctx, worktreePath, clean); err == nil {
			return childrenOf(worktreePath, clean, paths), "worktree", nil
		}
	}
	ref, ok := a.branchRef(ctx, workspace, branch)
	if !ok {
		return []ports.RunTreeEntry{}, "", nil
	}
	entries, err := a.Git.TreeReadDir(workspace.Path, ref, clean)
	if err != nil {
		return nil, "", ports.ErrNotFound
	}
	out := make([]ports.RunTreeEntry, 0, len(entries))
	for _, entry := range entries {
		kind := "file"
		if entry.Type&fs.ModeDir != 0 {
			kind = "directory"
		} else if entry.Mode == "160000" || entry.Mode == "120000" {
			continue
		}
		out = append(out, ports.RunTreeEntry{Name: entry.Name, Path: entry.Path, Type: kind, Size: entry.Size})
	}
	sortTree(out)
	return out, "branch", nil
}

// childrenOf turns the files under dir into its direct children. A file that is gone from the disk, or is not a
// regular file, is left out.
func childrenOf(root, dir string, paths []string) []ports.RunTreeEntry {
	prefix := ""
	if dir != "" {
		prefix = dir + "/"
	}
	seen := map[string]bool{}
	out := []ports.RunTreeEntry{}
	for _, file := range paths {
		if !strings.HasPrefix(file, prefix) {
			continue
		}
		name, rest, nested := strings.Cut(strings.TrimPrefix(file, prefix), "/")
		if name == "" || seen[name] {
			continue
		}
		if nested && rest != "" {
			seen[name] = true
			out = append(out, ports.RunTreeEntry{Name: name, Path: prefix + name, Type: "directory"})
			continue
		}
		info, err := os.Lstat(filepath.Join(root, filepath.FromSlash(file)))
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		seen[name] = true
		out = append(out, ports.RunTreeEntry{Name: name, Path: file, Type: "file", Size: info.Size()})
	}
	sortTree(out)
	return out
}

func sortTree(entries []ports.RunTreeEntry) {
	sort.Slice(entries, func(i, j int) bool {
		if entries[i].Type != entries[j].Type {
			return entries[i].Type == "directory"
		}
		return strings.ToLower(entries[i].Name) < strings.ToLower(entries[j].Name)
	})
}

func (a *Adapter) ReadRunFile(ctx context.Context, workspace models.WorkspaceConfig, worktreePath, branch, file string, limit int64) ([]byte, bool, string, error) {
	clean, err := cleanRunPath(file)
	if err != nil || clean == "" {
		return nil, false, "", ports.ErrNotFound
	}
	if a.liveWorktree(worktreePath) {
		full := filepath.Join(worktreePath, filepath.FromSlash(clean))
		info, err := os.Lstat(full)
		if err != nil || !info.Mode().IsRegular() {
			return nil, false, "worktree", ports.ErrNotFound
		}
		if info.Size() > limit {
			return nil, true, "worktree", nil
		}
		data, err := os.ReadFile(full)
		return data, false, "worktree", err
	}
	ref, ok := a.branchRef(ctx, workspace, branch)
	if !ok {
		return nil, false, "", ports.ErrNotFound
	}
	data, truncated, err := a.Git.ShowFileContext(ctx, workspace.Path, ref, clean, limit)
	if err != nil {
		return nil, false, "branch", ports.ErrNotFound
	}
	return data, truncated, "branch", nil
}
