package workstream

import (
	"context"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"kode-stream/internal/common/models"
	gitadapter "kode-stream/internal/git"
	"kode-stream/internal/workspace/scanner"
)

// planBranchSources are the branches the board reads beside the checkout, each with the sources whose patterns match
// it. The checkout and its copy on origin are left out: the checkout's own scan holds them. An origin branch at the
// same commit as the local branch of its name is left out too: the local one wins and holds the same plans.
func planBranchSources(workspace models.WorkspaceConfig, heads []gitadapter.BranchHead, checkout string) []planBranch {
	localCommits := map[string]string{}
	for _, head := range heads {
		if !head.Remote {
			localCommits[head.Name] = head.Commit
		}
	}
	branches := []planBranch{}
	for _, head := range heads {
		localName := strings.TrimPrefix(head.Name, "origin/")
		if !head.Remote {
			localName = head.Name
		}
		if localName == checkout {
			continue
		}
		if head.Remote && localCommits[localName] == head.Commit {
			continue
		}
		var sources []models.WorkspaceSource
		for _, source := range workspace.Sources {
			if !source.ShowsIn(models.SourceSurfaceWorkstream) {
				continue
			}
			for _, pattern := range source.PlanBranchPatterns() {
				if branchPatternMatches(pattern, localName) {
					sources = append(sources, source)
					break
				}
			}
		}
		if len(sources) > 0 {
			branches = append(branches, planBranch{head: head, sources: sources})
		}
	}
	return branches
}

type planBranch struct {
	head    gitadapter.BranchHead
	sources []models.WorkspaceSource
}

// branchPatternMatches matches a branch name against a pattern in which * matches any run of characters.
func branchPatternMatches(pattern, branch string) bool {
	expression := "^" + strings.ReplaceAll(regexp.QuoteMeta(pattern), `\*`, `.*`) + "$"
	matched, err := regexp.MatchString(expression, branch)
	return err == nil && matched
}

// loadPlanBranches scans each matching branch from its Git tree, without a checkout. A branch shows only the plan
// folders it changed since it left the checkout's history, its merge base: a merged branch shows nothing, so a plan the
// checkout retired after the merge stays gone, and an unmerged branch shows the plans it works on, however old its base.
// A folder the checkout's history held after the merge base with the same tree is not shown either: a squash merge
// lands the branch's plan without a merge commit. A folder the checkout held after the merge base and has removed is
// retired, and a branch that only edited it does not show it.
// A branch whose commit, sources and checkout commit match its last scan is not read again. A branch that cannot be
// read is a warning.
func (s *Service) loadPlanBranches(ctx context.Context, workspace models.WorkspaceConfig, checkout, checkoutCommit string) ([]branchItems, []models.ScanWarning) {
	heads, err := s.git.ListBranchHeadsContext(ctx, workspace.Path)
	if err != nil {
		return nil, []models.ScanWarning{{Message: "Could not list plan branches: " + firstLine(err)}}
	}
	result := []branchItems{}
	warnings := []models.ScanWarning{}
	branches := planBranchSources(workspace, heads, checkout)
	bases := &mergeBases{service: s, workspace: workspace, checkoutCommit: checkoutCommit, bases: map[string]*heldFolders{}}
	// Each Git command costs a process, so branches are read side by side. Results keep the branches' order.
	type scanned struct {
		items []models.ItemSummary
		err   error
		done  bool
	}
	outcomes := make([]scanned, len(branches))
	next := make(chan int)
	var wg sync.WaitGroup
	for range min(planBranchWorkers, len(branches)) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for index := range next {
				items, err := s.loadPlanBranch(ctx, workspace, branches[index], checkoutCommit, bases)
				outcomes[index] = scanned{items: items, err: err, done: true}
			}
		}()
	}
	for index := range branches {
		if ctx.Err() != nil {
			break
		}
		next <- index
	}
	close(next)
	wg.Wait()
	for index, outcome := range outcomes {
		switch {
		case !outcome.done:
		case outcome.err != nil:
			warnings = append(warnings, models.ScanWarning{Message: "Could not read plans on " + branches[index].head.Name + ": " + firstLine(outcome.err)})
		default:
			result = append(result, branchItems{head: branches[index].head, items: outcome.items})
		}
	}
	return result, warnings
}

// branchScanRule names the rule that decides which folders a branch scan leaves out. A change to the rule changes it,
// so scans stored under the old rule are read again.
const branchScanRule = "retired-2"

// planBranchWorkers bounds the branches read at once.
const planBranchWorkers = 8

type branchItems struct {
	head  gitadapter.BranchHead
	items []models.ItemSummary
}

// mergeBases finds each branch's merge base with the checkout and the source folders the checkout already holds from
// it, shared between branches that left the checkout's history at the same commit.
type mergeBases struct {
	service        *Service
	workspace      models.WorkspaceConfig
	checkoutCommit string
	mu             sync.Mutex
	bases          map[string]*heldFolders
	checkoutOnce   sync.Once
	atCheckout     map[string]string
}

// heldFolders is what the checkout holds from one merge base, worked out once while other bases are worked out beside it.
type heldFolders struct {
	once sync.Once
	skip func(path, object string) bool
}

// forBranch returns which folders, by path and tree object, the checkout already holds from the branch's merge base,
// and whether the checkout holds the whole branch. A folder counts if it had that tree at the merge base or in any
// commit of the checkout after it, or if the checkout held it at any tree since the merge base and has removed it.
func (b *mergeBases) forBranch(ctx context.Context, commit string) (func(path, object string) bool, bool, error) {
	if b.checkoutCommit == "" {
		return nil, false, nil
	}
	base, err := b.service.git.MergeBaseContext(ctx, b.workspace.Path, b.checkoutCommit, commit)
	if err != nil {
		// Unrelated histories have no merge base: the branch shows every plan it holds.
		return nil, false, nil
	}
	if base == commit {
		return nil, true, nil
	}
	b.mu.Lock()
	held, ok := b.bases[base]
	if !ok {
		held = &heldFolders{}
		b.bases[base] = held
	}
	b.mu.Unlock()
	held.once.Do(func() { held.skip = b.held(ctx, base) })
	return held.skip, false, nil
}

func (b *mergeBases) held(ctx context.Context, base string) func(path, object string) bool {
	atBase := b.service.sourceFolders(b.workspace, base)
	roots := []string{}
	for _, source := range b.workspace.Sources {
		if source.ShowsIn(models.SourceSurfaceWorkstream) {
			roots = append(roots, source.Path)
		}
	}
	since := map[string]map[string]bool{}
	if len(roots) > 0 {
		if found, err := b.service.git.FolderTreesSinceContext(ctx, b.workspace.Path, base, b.checkoutCommit, roots); err == nil {
			since = found
		}
	}
	b.checkoutOnce.Do(func() { b.atCheckout = b.service.sourceFolders(b.workspace, b.checkoutCommit) })
	atCheckout := b.atCheckout
	return func(path, object string) bool {
		if atBase[path] == object || since[path][object] {
			return true
		}
		// A folder the checkout held after the merge base and holds no longer was retired by the checkout. A branch
		// that only edited it does not bring it back.
		_, held := atBase[path]
		held = held || len(since[path]) > 0
		_, kept := atCheckout[path]
		return held && !kept
	}
}

// sourceFolders maps each folder under the board's sources to its tree object at a commit.
func (s *Service) sourceFolders(workspace models.WorkspaceConfig, commit string) map[string]string {
	folders := map[string]string{}
	for _, source := range workspace.Sources {
		if !source.ShowsIn(models.SourceSurfaceWorkstream) {
			continue
		}
		entries, err := s.git.TreeWalk(workspace.Path, commit, source.Path)
		if err != nil {
			continue
		}
		for _, entry := range entries {
			if entry.Type.IsDir() {
				folders[entry.Path] = entry.Object
			}
		}
	}
	return folders
}

func (s *Service) loadPlanBranch(ctx context.Context, workspace models.WorkspaceConfig, branch planBranch, checkoutCommit string, bases *mergeBases) ([]models.ItemSummary, error) {
	scoped := workspace
	scoped.Sources = branch.sources
	name, ref, commit := branch.head.Name, branch.head.Ref, branch.head.Commit
	// What the scan leaves out depends on the merge base with the checkout and on the rule, so it is valid only for
	// that commit and that rule.
	sourceHash := sourceConfigurationHash(scoped) + ":" + checkoutCommit + ":" + branchScanRule
	if metadata, ok, err := s.index.BranchScan(workspace.ID, name); err != nil {
		return nil, err
	} else if ok && metadata.Commit == commit && metadata.SourceMode == "snapshot" && metadata.SourceConfigurationHash == sourceHash {
		return s.index.BranchItems(workspace.ID, name)
	}
	held, merged, err := bases.forBranch(ctx, commit)
	if err != nil {
		return nil, err
	}
	data := scanner.ScanData{}
	if !merged {
		data, err = s.scanner.ScanWithRequestContext(ctx, scanner.ScanRequest{
			Workspace:  scoped,
			Branch:     name,
			BranchRef:  ref,
			Commit:     commit,
			SourceMode: "snapshot",
			Editable:   false,
			Reader:     scanner.NewGitTreeSourceReader(workspace.Path, commit, s.git).SkippingFolders(held),
		})
		if err != nil {
			return nil, err
		}
	}
	metadata := models.BranchScanMetadata{
		WorkspaceID:             workspace.ID,
		Branch:                  name,
		BranchRef:               ref,
		Commit:                  commit,
		SourceMode:              "snapshot",
		Editable:                false,
		SourceConfigurationHash: sourceHash,
		ScannedAt:               time.Now().UTC(),
		Warnings:                data.Warnings,
	}
	if err := s.index.ReplaceWorkspaceBranch(workspace.ID, name, data.Items, metadata); err != nil {
		return nil, err
	}
	return s.index.BranchItems(workspace.ID, name)
}

// mergePlans keeps one plan per key: the checkout's, else the one on the branch with the newest commit. Between a
// local branch and its origin copy at the same time, the local one wins.
func mergePlans(checkout []models.ItemSummary, branches []branchItems) []models.ItemSummary {
	merged := append([]models.ItemSummary{}, checkout...)
	taken := map[string]bool{}
	for _, item := range checkout {
		taken[planKey(item)] = true
	}
	ordered := append([]branchItems{}, branches...)
	sort.SliceStable(ordered, func(i, j int) bool {
		a, b := ordered[i].head, ordered[j].head
		if !a.CommittedAt.Equal(b.CommittedAt) {
			return a.CommittedAt.After(b.CommittedAt)
		}
		if a.Remote != b.Remote {
			return !a.Remote
		}
		return a.Name < b.Name
	})
	for _, branch := range ordered {
		for _, item := range branch.items {
			key := planKey(item)
			if taken[key] {
				continue
			}
			taken[key] = true
			merged = append(merged, item)
		}
	}
	return merged
}

// planKey is the key that joins a plan to its ticket and run, compared without case.
func planKey(item models.ItemSummary) string {
	if key := strings.TrimSpace(item.Identifier); key != "" {
		return strings.ToLower(key)
	}
	return strings.ToLower(item.ItemPath)
}

// PlanAt says whether the folder is a plan of the key that the board shows, on the checkout or on a branch, and names
// the branch that shows it.
func (s *Service) PlanAt(ctx context.Context, workspaceID, key, path string) (string, bool, error) {
	result, err := s.LoadCheckoutContext(ctx, workspaceID, false)
	if err != nil {
		return "", false, err
	}
	want := strings.ToLower(strings.TrimSpace(key))
	for _, item := range result.Items {
		if want != "" && planKey(item) == want && item.ItemPath == path {
			return item.Branch, true, nil
		}
	}
	return "", false, nil
}

// BranchPlan is a key's plan on a branch other than the checkout.
type BranchPlan struct {
	// Branch names the branch as the board shows it: "feature/X" or "origin/feature/X".
	Branch string
	Commit string
	// Path is the plan's folder in the repository.
	Path string
}

// PlanOnBranch finds the key's plan the board shows from a branch other than the checkout. A plan on the checkout,
// or no plan, is not found. It fetches origin first, so a plan pushed since the last refresh counts, and never moves
// the checkout. A failed fetch reads the branches as they are.
func (s *Service) PlanOnBranch(ctx context.Context, workspaceID, key string) (BranchPlan, bool, error) {
	workspace, err := s.workspace(workspaceID)
	if err != nil {
		return BranchPlan{}, false, err
	}
	_ = s.git.WithWorkspaceMutation(workspace.Path, func() error {
		if s.git.HasRemoteContext(ctx, workspace.Path, "origin") {
			_ = s.git.FetchOriginContext(ctx, workspace.Path)
		}
		return nil
	})
	result, err := s.LoadCheckoutContext(ctx, workspaceID, false)
	if err != nil {
		return BranchPlan{}, false, err
	}
	want := strings.ToLower(strings.TrimSpace(key))
	for _, item := range result.Items {
		if item.SourceMode != "snapshot" || planKey(item) != want || item.Commit == "" {
			continue
		}
		return BranchPlan{Branch: item.Branch, Commit: item.Commit, Path: item.ItemPath}, true, nil
	}
	return BranchPlan{}, false, nil
}
