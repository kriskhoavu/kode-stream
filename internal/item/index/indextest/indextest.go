// Package indextest holds an in-memory item index for the tests of packages that the store imports, which cannot
// open the store without an import cycle. No production code imports it.
package indextest

import (
	"context"
	"sort"
	"strings"
	"sync"
	"time"

	"kode-stream/internal/common/models"
	itemindex "kode-stream/internal/item/index"
)

type Index struct {
	mu          sync.RWMutex
	items       []models.ItemDetail
	branchScans map[string]map[string]models.BranchScanMetadata
}

var _ itemindex.Repository = (*Index)(nil)

func New() *Index {
	return &Index{branchScans: map[string]map[string]models.BranchScanMetadata{}}
}

func (i *Index) ReplaceWorkspace(workspaceID string, items []models.ItemDetail, _ []models.ScanWarning, _ time.Time) error {
	i.mu.Lock()
	defer i.mu.Unlock()
	i.keep(func(item models.ItemDetail) bool { return item.WorkspaceID != workspaceID })
	i.items = append(i.items, items...)
	delete(i.branchScans, workspaceID)
	return nil
}

func (i *Index) ReplaceWorkspaceBranch(workspaceID, branch string, items []models.ItemDetail, metadata models.BranchScanMetadata) error {
	i.mu.Lock()
	defer i.mu.Unlock()
	i.keep(func(item models.ItemDetail) bool { return item.WorkspaceID != workspaceID || item.Branch != branch })
	i.items = append(i.items, items...)
	if i.branchScans[workspaceID] == nil {
		i.branchScans[workspaceID] = map[string]models.BranchScanMetadata{}
	}
	metadata.WorkspaceID, metadata.Branch = workspaceID, branch
	i.branchScans[workspaceID][branch] = metadata
	return nil
}

func (i *Index) DeleteWorkspace(workspaceID string) error {
	i.mu.Lock()
	defer i.mu.Unlock()
	i.keep(func(item models.ItemDetail) bool { return item.WorkspaceID != workspaceID })
	delete(i.branchScans, workspaceID)
	return nil
}

func (i *Index) Query(q itemindex.Query) ([]models.ItemSummary, error) {
	out := []models.ItemSummary{}
	_ = i.VisitContext(context.Background(), q, func(item models.ItemSummary) bool {
		out = append(out, item)
		return true
	})
	sort.SliceStable(out, func(a, b int) bool { return out[a].UpdatedAt.After(out[b].UpdatedAt) })
	return out, nil
}

func (i *Index) VisitContext(ctx context.Context, q itemindex.Query, visit func(models.ItemSummary) bool) error {
	i.mu.RLock()
	defer i.mu.RUnlock()
	text := strings.ToLower(strings.TrimSpace(q.Text))
	for _, detail := range i.items {
		if err := ctx.Err(); err != nil {
			return err
		}
		if (!q.IncludeSnapshots && detail.SourceMode == "snapshot") || (q.WorkspaceID != "" && detail.WorkspaceID != q.WorkspaceID) ||
			(q.Branch != "" && detail.Branch != q.Branch) || (q.Status != "" && string(detail.Status) != q.Status) {
			continue
		}
		if text != "" && !strings.Contains(strings.ToLower(strings.Join([]string{detail.Title, detail.Identifier, detail.Scope, detail.Description, detail.Author, strings.Join(detail.Tags, " ")}, " ")), text) {
			continue
		}
		if detail.Tags == nil {
			detail.Tags = []string{}
		}
		if !visit(detail.ItemSummary) {
			return nil
		}
	}
	return nil
}

func (i *Index) BranchItems(workspaceID, branch string) ([]models.ItemSummary, error) {
	return i.Query(itemindex.Query{WorkspaceID: workspaceID, Branch: branch, IncludeSnapshots: true})
}

func (i *Index) BranchScan(workspaceID, branch string) (models.BranchScanMetadata, bool, error) {
	i.mu.RLock()
	defer i.mu.RUnlock()
	metadata, ok := i.branchScans[workspaceID][branch]
	return metadata, ok, nil
}

func (i *Index) Get(id string) (models.ItemDetail, bool, error) {
	i.mu.RLock()
	defer i.mu.RUnlock()
	for _, item := range i.items {
		if item.ID == id {
			return item, true, nil
		}
	}
	return models.ItemDetail{}, false, nil
}

func (i *Index) keep(match func(models.ItemDetail) bool) {
	kept := i.items[:0]
	for _, item := range i.items {
		if match(item) {
			kept = append(kept, item)
		}
	}
	i.items = kept
}
