package storage

import (
	"crypto/sha256"
	"os"
	"path/filepath"
	"testing"
)

// testdata/datadir-upgrade is a data directory that the file repositories of the release before KS-009 wrote: two
// workspaces, an item index with a branch scan and its warning, two audit events, two saved filters, two recent
// items, AI settings, one canvas layout with two placements and one AI session record. Its workspace paths are
// placeholders, because the import reads the registry without touching the folders.
const upgradeFixture = "testdata/datadir-upgrade"

func TestTheFirstStartImportsADataDirectoryAndLeavesItsFiles(t *testing.T) {
	dataDir := t.TempDir()
	before := copyUpgradeFixture(t, dataDir)
	paths := testPaths(dataDir)

	state, err := OpenAppOwnedState(paths, nil, emptyEnv)
	if err != nil {
		t.Fatalf("first start: %v", err)
	}
	assertUpgradedState(t, state)
	if err := state.SQLStore.Close(); err != nil {
		t.Fatal(err)
	}

	for name, sum := range before {
		data, err := os.ReadFile(filepath.Join(dataDir, name))
		if err != nil {
			t.Fatalf("%s was removed by the import: %v", name, err)
		}
		if sha256.Sum256(data) != sum {
			t.Fatalf("%s was changed by the import", name)
		}
	}

	// A second start imports nothing again: the store keeps one copy of each row.
	again, err := OpenAppOwnedState(paths, nil, emptyEnv)
	if err != nil {
		t.Fatalf("second start: %v", err)
	}
	defer again.SQLStore.Close()
	assertUpgradedState(t, again)
}

func copyUpgradeFixture(t *testing.T, dataDir string) map[string][sha256.Size]byte {
	t.Helper()
	entries, err := os.ReadDir(upgradeFixture)
	if err != nil {
		t.Fatal(err)
	}
	sums := map[string][sha256.Size]byte{}
	for _, entry := range entries {
		data, err := os.ReadFile(filepath.Join(upgradeFixture, entry.Name()))
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dataDir, entry.Name()), data, 0o600); err != nil {
			t.Fatal(err)
		}
		sums[entry.Name()] = sha256.Sum256(data)
	}
	if len(sums) != 8 {
		t.Fatalf("fixture holds %d files, want 8", len(sums))
	}
	return sums
}

func assertUpgradedState(t *testing.T, state *AppOwnedState) {
	t.Helper()
	const atlas = "atlas-58ac6343"

	workspaces, err := state.Workspaces.List()
	if err != nil || len(workspaces) != 2 {
		t.Fatalf("workspaces = %#v, err = %v", workspaces, err)
	}
	workspace, ok, err := state.Workspaces.Get(atlas)
	if err != nil || !ok || workspace.Name != "atlas" || workspace.Path != "/home/dev/src/atlas" || workspace.BaselineBranch != "main" || workspace.LastSelectedBranch != "feature/x" || len(workspace.Sources) != 1 || workspace.Sources[0].Path != "plans" {
		t.Fatalf("workspace = %#v ok=%v err=%v", workspace, ok, err)
	}

	items, err := state.Items.BranchItems(atlas, "main")
	if err != nil || len(items) != 2 {
		t.Fatalf("items = %#v, err = %v", items, err)
	}
	item, ok, err := state.Items.Get(atlas + ":main:plans/PM-1")
	if err != nil || !ok || item.Title != "Board filters" || item.Identifier != "PM-1" {
		t.Fatalf("item = %#v ok=%v err=%v", item, ok, err)
	}
	scan, ok, err := state.Items.BranchScan(atlas, "main")
	if err != nil || !ok || len(scan.Warnings) != 1 || scan.Warnings[0].Message != "missing status" {
		t.Fatalf("scan = %#v ok=%v err=%v", scan, ok, err)
	}

	events, err := state.Audit.Recent(10)
	if err != nil || len(events) != 2 || events[0].Operation != "scan" || events[1].Operation != "workspace.create" {
		t.Fatalf("audit = %#v, err = %v", events, err)
	}

	filters, err := state.Navigation.Filters()
	if err != nil || len(filters) != 2 {
		t.Fatalf("filters = %#v, err = %v", filters, err)
	}
	names := map[string]bool{}
	for _, filter := range filters {
		names[filter.Name] = true
		if filter.Name == "Drafts" && (filter.WorkspaceID != atlas || filter.Filters["status"] != "draft") {
			t.Fatalf("filter = %#v", filter)
		}
	}
	if !names["Drafts"] || !names["Everything"] {
		t.Fatalf("filters = %#v", filters)
	}
	recents, err := state.Navigation.Recents(10)
	if err != nil || len(recents) != 2 || recents[0].ItemID != atlas+":main:plans/PM-2" {
		t.Fatalf("recents = %#v, err = %v", recents, err)
	}

	settings, err := state.AISettings.Load()
	if err != nil || settings.DefaultProvider != "codex" || !settings.Providers["claude"].Enabled || settings.Providers["codex"].Executable != "codex" {
		t.Fatalf("AI settings = %#v, err = %v", settings, err)
	}

	layout, ok, err := state.Canvas.FindDefault("", atlas, "main")
	if err != nil || !ok || layout.ID != "canvas-4b1e678fb3304923" || layout.Viewport.Zoom != 0.8 || layout.Viewport.X != -40 {
		t.Fatalf("canvas layout = %#v ok=%v err=%v", layout, ok, err)
	}
	placements, err := state.Canvas.Placements(layout.ID)
	if err != nil || len(placements) != 2 {
		t.Fatalf("placements = %#v, err = %v", placements, err)
	}
	for _, placement := range placements {
		if placement.NodeID == "plan-pm-1" && (placement.Position.X != 320 || !placement.Collapsed || placement.EntityRef.ItemPath != "plans/PM-1") {
			t.Fatalf("placement = %#v", placement)
		}
	}

	record, ok, err := state.SessionRecords.Get("session-1")
	if err != nil || !ok || record.WorkspaceID != atlas || record.Provider != "codex" || record.State != "exited" || record.ExitCode == nil || *record.ExitCode != 0 || record.PlanRef == nil || record.PlanRef.Identifier != "PM-1" {
		t.Fatalf("session record = %#v ok=%v err=%v", record, ok, err)
	}
}
