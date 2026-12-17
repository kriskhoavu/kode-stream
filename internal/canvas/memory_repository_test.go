package canvas

import (
	"context"
	"errors"
	"sort"
	"sync"
	"time"
)

// memoryRepository holds layouts in memory. The service tests use it because the store imports this package.
type memoryRepository struct {
	state Snapshot
	now   func() time.Time
	mu    sync.Mutex
}

func newMemoryRepository() *memoryRepository {
	return &memoryRepository{state: Snapshot{Version: CurrentSnapshotVersion, Layouts: []Layout{}, Placements: []Placement{}}, now: time.Now}
}

func (r *memoryRepository) copy() Snapshot {
	return Snapshot{Version: r.state.Version, Layouts: append([]Layout(nil), r.state.Layouts...), Placements: append([]Placement(nil), r.state.Placements...)}
}

func (r *memoryRepository) save(state Snapshot) error {
	if err := ValidateSnapshot(state); err != nil {
		return err
	}
	r.state = state
	return nil
}

func (r *memoryRepository) ResolveDefault(ownerUserID, workspaceID, branchKey string) (Layout, bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	state := r.copy()
	for _, layout := range state.Layouts {
		if layout.OwnerUserID == ownerUserID && layout.WorkspaceID == workspaceID && layout.BranchKey == branchKey {
			return layout, false, nil
		}
	}
	layout, err := NewLayout(ownerUserID, workspaceID, branchKey, r.now().UTC())
	if err != nil {
		return Layout{}, false, err
	}
	state.Layouts = append(state.Layouts, layout)
	return layout, true, r.save(state)
}

func (r *memoryRepository) FindDefault(ownerUserID, workspaceID, branchKey string) (Layout, bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	state := r.copy()
	for _, layout := range state.Layouts {
		if layout.OwnerUserID == ownerUserID && layout.WorkspaceID == workspaceID && layout.BranchKey == branchKey {
			return layout, true, nil
		}
	}
	return Layout{}, false, nil
}

func (r *memoryRepository) InitializeDefault(ownerUserID, workspaceID, branchKey string, placements []Placement) (Layout, bool, error) {
	return r.InitializeDefaultContext(context.Background(), ownerUserID, workspaceID, branchKey, placements)
}

func (r *memoryRepository) InitializeDefaultContext(ctx context.Context, ownerUserID, workspaceID, branchKey string, placements []Placement) (Layout, bool, error) {
	if err := ctx.Err(); err != nil {
		return Layout{}, false, err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return Layout{}, false, err
	}
	state := r.copy()
	for _, layout := range state.Layouts {
		if layout.OwnerUserID == ownerUserID && layout.WorkspaceID == workspaceID && layout.BranchKey == branchKey {
			return layout, false, nil
		}
	}
	layout, err := NewLayout(ownerUserID, workspaceID, branchKey, r.now().UTC())
	if err != nil {
		return Layout{}, false, err
	}
	if len(placements) == 0 || len(placements) > MaxPlacements {
		return Layout{}, false, errors.New("canvas initial placements are outside allowed limits")
	}
	next := Snapshot{Version: state.Version, Layouts: append(append([]Layout(nil), state.Layouts...), layout), Placements: append([]Placement(nil), state.Placements...)}
	for _, placement := range placements {
		placement.LayoutID = layout.ID
		next.Placements = append(next.Placements, placement)
	}
	if err := ValidateSnapshot(next); err != nil {
		return Layout{}, false, err
	}
	if err := ctx.Err(); err != nil {
		return Layout{}, false, err
	}
	if err := r.save(next); err != nil {
		return Layout{}, false, err
	}
	return layout, true, nil
}

func (r *memoryRepository) GetLayout(id string) (Layout, bool, error) {
	return r.GetLayoutContext(context.Background(), id)
}
func (r *memoryRepository) GetLayoutContext(ctx context.Context, id string) (Layout, bool, error) {
	if err := ctx.Err(); err != nil {
		return Layout{}, false, err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return Layout{}, false, err
	}
	state := r.copy()
	for _, layout := range state.Layouts {
		if layout.ID == id {
			return layout, true, nil
		}
	}
	return Layout{}, false, nil
}

func (r *memoryRepository) Layouts() ([]Layout, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	state := r.copy()
	result := append([]Layout(nil), state.Layouts...)
	sort.Slice(result, func(i, j int) bool { return result[i].ID < result[j].ID })
	return result, nil
}

func (r *memoryRepository) Placements(layoutID string) ([]Placement, error) {
	return r.PlacementsContext(context.Background(), layoutID)
}
func (r *memoryRepository) PlacementsContext(ctx context.Context, layoutID string) ([]Placement, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	state := r.copy()
	if !hasLayout(state, layoutID) {
		return nil, ErrNotFound
	}
	result := []Placement{}
	for _, placement := range state.Placements {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if placement.LayoutID == layoutID {
			result = append(result, placement)
		}
	}
	sort.Slice(result, func(i, j int) bool { return result[i].NodeID < result[j].NodeID })
	return result, nil
}

func (r *memoryRepository) PatchPlacements(layoutID string, patches []PlacementPatch) ([]Placement, error) {
	return r.PatchPlacementsContext(context.Background(), layoutID, patches)
}
func (r *memoryRepository) PatchPlacementsContext(ctx context.Context, layoutID string, patches []PlacementPatch) ([]Placement, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if len(patches) == 0 || len(patches) > MaxPlacementBatch {
		return nil, errors.New("canvas placement batch is outside allowed limits")
	}
	state := r.copy()
	layout, ok := findLayout(state, layoutID)
	if !ok {
		return nil, ErrNotFound
	}
	updated, next, err := applyPlacementPatches(state, layout, patches, r.now().UTC())
	if err != nil {
		return nil, err
	}
	if err := r.save(next); err != nil {
		return nil, err
	}
	return updated, nil
}

func (r *memoryRepository) RemovePlacement(layoutID, nodeID string, expectedRevision int64) error {
	return r.RemovePlacementContext(context.Background(), layoutID, nodeID, expectedRevision)
}
func (r *memoryRepository) RemovePlacementContext(ctx context.Context, layoutID, nodeID string, expectedRevision int64) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return err
	}
	state := r.copy()
	if !hasLayout(state, layoutID) {
		return ErrNotFound
	}
	for i, placement := range state.Placements {
		if placement.LayoutID == layoutID && placement.NodeID == nodeID {
			if placement.Revision != expectedRevision {
				return &PlacementConflictError{NodeIDs: []string{nodeID}}
			}
			state.Placements[i].Hidden = true
			state.Placements[i].Revision++
			state.Placements[i].UpdatedAt = r.now().UTC()
			return r.save(state)
		}
	}
	return ErrNotFound
}

func (r *memoryRepository) SaveViewport(layoutID string, expectedVersion int64, viewport Viewport) (Layout, error) {
	return r.SaveViewportContext(context.Background(), layoutID, expectedVersion, viewport)
}
func (r *memoryRepository) SaveViewportContext(ctx context.Context, layoutID string, expectedVersion int64, viewport Viewport) (Layout, error) {
	if err := ctx.Err(); err != nil {
		return Layout{}, err
	}
	if err := validateViewport(viewport); err != nil {
		return Layout{}, err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return Layout{}, err
	}
	state := r.copy()
	for i := range state.Layouts {
		if state.Layouts[i].ID != layoutID {
			continue
		}
		if state.Layouts[i].Version != expectedVersion {
			return Layout{}, &PlacementConflictError{NodeIDs: []string{"viewport"}}
		}
		state.Layouts[i].Viewport = viewport
		state.Layouts[i].Version++
		state.Layouts[i].UpdatedAt = r.now().UTC()
		return state.Layouts[i], r.save(state)
	}
	return Layout{}, ErrNotFound
}

func applyPlacementPatches(state Snapshot, layout Layout, patches []PlacementPatch, now time.Time) ([]Placement, Snapshot, error) {
	existing := map[string]int{}
	count := 0
	for i, placement := range state.Placements {
		if placement.LayoutID == layout.ID {
			existing[placement.NodeID] = i
			count++
		}
	}
	seen := map[string]bool{}
	conflicts := []string{}
	for _, patch := range patches {
		if seen[patch.NodeID] || patch.NodeID == "" {
			return nil, state, errors.New("canvas placement batch contains an invalid or duplicate node ID")
		}
		seen[patch.NodeID] = true
		if index, ok := existing[patch.NodeID]; ok {
			if state.Placements[index].Revision != patch.ExpectedRevision {
				conflicts = append(conflicts, patch.NodeID)
			}
		} else if patch.ExpectedRevision != 0 {
			conflicts = append(conflicts, patch.NodeID)
		}
	}
	if len(conflicts) > 0 {
		return nil, state, &PlacementConflictError{NodeIDs: conflicts}
	}
	updated := make([]Placement, 0, len(patches))
	for _, patch := range patches {
		placement := Placement{LayoutID: layout.ID, NodeID: patch.NodeID, EntityRef: patch.EntityRef, Position: patch.Position, Size: patch.Size, Collapsed: patch.Collapsed, Revision: 1, UpdatedAt: now}
		if index, ok := existing[patch.NodeID]; ok {
			current := state.Placements[index]
			placement.Revision = current.Revision + 1
			placement.EntityRef = current.EntityRef
			placement.Hidden = current.Hidden
			if patch.Size == nil {
				placement.Size = current.Size
			}
			if err := validatePlacement(layout, placement); err != nil {
				return nil, state, err
			}
			state.Placements[index] = placement
		} else {
			count++
			if count > MaxPlacements {
				return nil, state, errors.New("canvas layout exceeds placement limit")
			}
			if err := validatePlacement(layout, placement); err != nil {
				return nil, state, err
			}
			state.Placements = append(state.Placements, placement)
		}
		updated = append(updated, placement)
	}
	for i := range state.Layouts {
		if state.Layouts[i].ID == layout.ID {
			state.Layouts[i].UpdatedAt = now
			break
		}
	}
	return updated, state, nil
}

func findLayout(state Snapshot, id string) (Layout, bool) {
	for _, layout := range state.Layouts {
		if layout.ID == id {
			return layout, true
		}
	}
	return Layout{}, false
}

func hasLayout(state Snapshot, id string) bool {
	_, ok := findLayout(state, id)
	return ok
}
