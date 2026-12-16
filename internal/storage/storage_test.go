package storage

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"gopkg.in/yaml.v3"

	"kode-stream/internal/ai"
	"kode-stream/internal/audit"
	"kode-stream/internal/canvas"
	"kode-stream/internal/common/models"
	gitadapter "kode-stream/internal/git"
	itemindex "kode-stream/internal/item/index"
	"kode-stream/internal/navigation"
	"kode-stream/internal/system"
	"kode-stream/internal/workspace/registry"
)

func TestOpenAppOwnedStateRunsSQLiteMigrations(t *testing.T) {
	dataDir := t.TempDir()
	paths := system.Paths{
		Dir:                dataDir,
		RegistryFile:       filepath.Join(dataDir, "workspaces.yaml"),
		PlanIndexFile:      filepath.Join(dataDir, "item-index.yaml"),
		SQLiteDatabaseFile: filepath.Join(dataDir, "kode-stream.db"),
		KnowledgeIndexFile: filepath.Join(dataDir, "knowledge-index.yaml"),
		AuditLogFile:       filepath.Join(dataDir, "audit-log.jsonl"),
		SavedFiltersFile:   filepath.Join(dataDir, "saved-filters.yaml"),
		RecentItemsFile:    filepath.Join(dataDir, "recent-items.yaml"),
		AISettingsFile:     filepath.Join(dataDir, "ai-settings.yaml"),
	}
	state, err := OpenAppOwnedState(paths, nil, emptyEnv)
	if err != nil {
		t.Fatalf("OpenAppOwnedState returned error: %v", err)
	}
	defer state.SQLStore.Close()
	health := state.SQLStore.Health(context.Background())
	if !health.OK {
		t.Fatalf("health = %#v", health)
	}
	if health.MigrationVersion != 18 {
		t.Fatalf("health = %#v, want sqlite version 18", health)
	}
	for _, table := range []string{"workspaces", "branch_scans", "indexed_items", "import_status", "canvas_layouts", "canvas_placements", "ai_session_records", "harness_tasks", "harness_events", "harness_settings"} {
		var name string
		err := state.SQLStore.db.QueryRow(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`, table).Scan(&name)
		if err != nil {
			t.Fatalf("table %s was not created: %v", table, err)
		}
	}
	var hiddenColumn string
	if err := state.SQLStore.db.QueryRow(`SELECT name FROM pragma_table_info('canvas_placements') WHERE name = 'hidden'`).Scan(&hiddenColumn); err != nil || hiddenColumn != "hidden" {
		t.Fatalf("canvas placement hidden column was not created: %q %v", hiddenColumn, err)
	}
	for _, column := range []string{"width", "height"} {
		var name string
		if err := state.SQLStore.db.QueryRow(`SELECT name FROM pragma_table_info('canvas_placements') WHERE name = ?`, column).Scan(&name); err != nil || name != column {
			t.Fatalf("canvas placement %s column was not created: %q %v", column, name, err)
		}
	}
}

func TestSQLiteOwnershipMigrationsUpgradeExistingSchemaWithoutReset(t *testing.T) {
	path := filepath.Join(t.TempDir(), "existing.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	migrations := sqliteMigrations()
	if _, err := ensureMigrations(context.Background(), db, migrations[:4]); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO saved_filters (id, name, route, filters_json, created_at, updated_at) VALUES ('legacy-filter', 'Legacy', '/workstream', '{}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`); err != nil {
		t.Fatal(err)
	}
	for index := 0; index < 51; index++ {
		if _, err := db.Exec(`INSERT INTO recent_items (item_id, workspace_id, title, route, opened_at) VALUES (?, 'workspace', 'Recent', '/items/recent', ?)`, fmt.Sprintf("recent-%02d", index), fmt.Sprintf("2026-01-01T00:%02d:00Z", index)); err != nil {
			t.Fatal(err)
		}
	}
	if version, err := ensureMigrations(context.Background(), db, migrations); err != nil || version != 18 {
		t.Fatalf("upgrade version=%d err=%v", version, err)
	}
	var owner string
	if err := db.QueryRow(`SELECT owner_user_id FROM saved_filters WHERE id = 'legacy-filter'`).Scan(&owner); err != nil || owner != navigation.LocalOwner {
		t.Fatalf("legacy owner=%q err=%v", owner, err)
	}
	if _, err := db.Exec(`INSERT INTO saved_filters (owner_user_id, id, name, route, filters_json, created_at, updated_at) VALUES ('other-owner', 'legacy-filter', 'Other', '/workstream', '{}', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`); err != nil {
		t.Fatalf("composite owner key not installed: %v", err)
	}
	var retained, quarantined, reported int
	if err := db.QueryRow(`SELECT COUNT(*) FROM recent_items WHERE owner_user_id = ?`, navigation.LocalOwner).Scan(&retained); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT COUNT(*) FROM pruned_recent_items_v6 WHERE owner_user_id = ?`, navigation.LocalOwner).Scan(&quarantined); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT affected_rows FROM migration_repairs WHERE migration_version = 6 AND repair_name = 'recent_items_retention'`).Scan(&reported); err != nil {
		t.Fatal(err)
	}
	if retained != 50 || quarantined != 1 || reported != 1 {
		t.Fatalf("recent retention retained=%d quarantined=%d reported=%d", retained, quarantined, reported)
	}
}

func TestOrphanRepairMigrationQuarantinesRowsBeforeDeletion(t *testing.T) {
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "orphans.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	migrations := sqliteMigrations()
	if _, err := ensureMigrations(context.Background(), db, migrations[:6]); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO indexed_items (id, workspace_id, branch, scope, identifier, title, status, item_path, source_mode, editable, metadata_json, updated_at) VALUES ('item', 'missing', 'main', 'plans', 'PM-1', 'Lost', 'draft', 'plans/PM-1', 'working_tree', 1, '{"preserve":true}', '2026-01-01T00:00:00Z');
INSERT INTO branch_scans (workspace_id, branch, source_mode, editable, scanned_at) VALUES ('missing', 'main', 'working_tree', 1, '2026-01-01T00:00:00Z');
INSERT INTO scan_warnings (workspace_id, branch, item_path, code, message) VALUES ('missing', 'main', 'plans/PM-1', 'warning', 'preserve me')`); err != nil {
		t.Fatal(err)
	}
	if _, err := ensureMigrations(context.Background(), db, migrations); err != nil {
		t.Fatal(err)
	}
	for _, check := range []struct{ table, value string }{
		{"orphaned_indexed_items_v7", "item"},
		{"orphaned_branch_scans_v7", "missing"},
		{"orphaned_scan_warnings_v7", "preserve me"},
	} {
		var count int
		if err := db.QueryRow("SELECT COUNT(*) FROM "+check.table+" WHERE id = ?", check.value).Scan(&count); err != nil {
			query := map[string]string{
				"orphaned_branch_scans_v7":  "SELECT COUNT(*) FROM orphaned_branch_scans_v7 WHERE workspace_id = ?",
				"orphaned_scan_warnings_v7": "SELECT COUNT(*) FROM orphaned_scan_warnings_v7 WHERE message = ?",
			}[check.table]
			if query == "" || db.QueryRow(query, check.value).Scan(&count) != nil {
				t.Fatalf("query quarantine %s: %v", check.table, err)
			}
		}
		if count != 1 {
			t.Fatalf("quarantine %s count = %d", check.table, count)
		}
	}
	for _, table := range []string{"indexed_items", "branch_scans", "scan_warnings"} {
		var count int
		if err := db.QueryRow("SELECT COUNT(*) FROM " + table + " WHERE workspace_id = 'missing'").Scan(&count); err != nil || count != 0 {
			t.Fatalf("active table %s count=%d err=%v", table, count, err)
		}
	}
}

func TestOpenAppOwnedStateImportsLegacyAppOwnedFiles(t *testing.T) {
	dataDir := t.TempDir()
	workspaceRoot := t.TempDir()
	runGit(t, workspaceRoot, "init")
	runGit(t, workspaceRoot, "config", "user.email", "test@example.com")
	runGit(t, workspaceRoot, "config", "user.name", "Test User")
	if err := os.Mkdir(filepath.Join(workspaceRoot, "plans"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(workspaceRoot, "plans", "README.md"), []byte("# item"), 0o644); err != nil {
		t.Fatal(err)
	}
	runGit(t, workspaceRoot, "add", ".")
	runGit(t, workspaceRoot, "commit", "-m", "initial")

	paths := testPaths(dataDir)
	git := gitadapter.New()
	legacyRegistry := registry.New(paths.RegistryFile, git)
	workspace, err := legacyRegistry.Create(models.WorkspaceInput{Name: "Workspace", Path: workspaceRoot, BaselineBranch: "master", Sources: models.SourceList("plans")})
	if err != nil {
		t.Fatal(err)
	}
	item := models.ItemDetail{ItemSummary: models.ItemSummary{ID: "item-1", WorkspaceID: workspace.ID, WorkspaceName: workspace.Name, Branch: "master", Scope: "plans", Identifier: "README", Title: "Readme", Status: models.StatusDraft, ItemPath: "plans", SourceMode: "working_tree", Editable: true, UpdatedAt: time.Now().UTC()}}
	if err := itemindex.New(paths.PlanIndexFile).ReplaceWorkspaceBranch(workspace.ID, "master", []models.ItemDetail{item}, models.BranchScanMetadata{WorkspaceID: workspace.ID, Branch: "master", SourceMode: "working_tree", Editable: true, ScannedAt: time.Now().UTC(), Warnings: []models.ScanWarning{{ItemPath: "plans", Message: "warning"}}}); err != nil {
		t.Fatal(err)
	}
	if _, err := audit.New(paths.AuditLogFile).Append(models.AuditEvent{WorkspaceID: workspace.ID, Operation: "scan", Status: models.AuditStatusSuccess, Message: "ok"}); err != nil {
		t.Fatal(err)
	}
	nav := navigation.New(paths.SavedFiltersFile, paths.RecentItemsFile)
	if _, err := nav.SaveFilter(models.SavedFilter{Name: "Drafts", Route: "/items", Filters: map[string]any{"status": "draft"}}); err != nil {
		t.Fatal(err)
	}
	if err := nav.RecordRecent(models.RecentItem{ItemID: item.ID, WorkspaceID: workspace.ID, Title: item.Title, Route: "/items/item-1"}); err != nil {
		t.Fatal(err)
	}
	if _, err := ai.NewSettingsRepository(paths.AISettingsFile).Save(ai.Settings{DefaultProvider: "codex", Providers: map[string]ai.LaunchTemplate{"codex": {Enabled: true, Executable: "codex"}}, Terminals: map[string]ai.LaunchTemplate{}}); err != nil {
		t.Fatal(err)
	}

	state, err := OpenAppOwnedState(paths, git, emptyEnv)
	if err != nil {
		t.Fatalf("OpenAppOwnedState returned error: %v", err)
	}
	defer state.SQLStore.Close()
	workspaces, err := state.Workspaces.List()
	if err != nil || len(workspaces) != 1 {
		t.Fatalf("workspaces = %#v, err = %v", workspaces, err)
	}
	items, err := state.Items.BranchItems(workspace.ID, "master")
	if err != nil || len(items) != 1 || items[0].ID != item.ID {
		t.Fatalf("items = %#v, err = %v", items, err)
	}
	metadata, ok, err := state.Items.BranchScan(workspace.ID, "master")
	if err != nil || !ok || len(metadata.Warnings) != 1 {
		t.Fatalf("metadata = %#v ok=%v err=%v", metadata, ok, err)
	}
	events, err := state.Audit.Recent(10)
	if err != nil || len(events) != 1 {
		t.Fatalf("events = %#v, err = %v", events, err)
	}
	filters, err := state.Navigation.Filters()
	if err != nil || len(filters) != 1 {
		t.Fatalf("filters = %#v, err = %v", filters, err)
	}
	settings, err := state.AISettings.Load()
	if err != nil || settings.DefaultProvider != "codex" {
		t.Fatalf("settings = %#v, err = %v", settings, err)
	}
	if _, err := os.Stat(paths.RegistryFile); err != nil {
		t.Fatalf("legacy source file was changed or removed: %v", err)
	}
}

func TestSQLiteItemRepositoryDefaultsMissingUpdatedAt(t *testing.T) {
	dataDir := t.TempDir()
	paths := testPaths(dataDir)
	state, err := OpenAppOwnedState(paths, nil, emptyEnv)
	if err != nil {
		t.Fatalf("OpenAppOwnedState returned error: %v", err)
	}
	defer state.SQLStore.Close()

	scannedAt := time.Date(2026, 7, 17, 14, 6, 0, 0, time.UTC)
	item := models.ItemDetail{ItemSummary: models.ItemSummary{
		ID:          "item-1",
		WorkspaceID: "workspace-1",
		Branch:      "main",
		Scope:       "plans",
		Identifier:  "PM-001",
		Title:       "Plan",
		Status:      models.StatusDraft,
		ItemPath:    "plans/PM-001",
		SourceMode:  "snapshot",
	}}
	err = state.Items.ReplaceWorkspaceBranch("workspace-1", "main", []models.ItemDetail{item}, models.BranchScanMetadata{
		WorkspaceID: "workspace-1",
		Branch:      "main",
		SourceMode:  "snapshot",
		ScannedAt:   scannedAt,
	})
	if err != nil {
		t.Fatalf("ReplaceWorkspaceBranch returned error: %v", err)
	}

	stored, ok, err := state.Items.Get("item-1")
	if err != nil {
		t.Fatalf("Get returned error: %v", err)
	}
	if !ok {
		t.Fatal("stored item was not found")
	}
	if !stored.UpdatedAt.Equal(scannedAt) {
		t.Fatalf("updatedAt = %v, want %v", stored.UpdatedAt, scannedAt)
	}
	operational, err := state.Items.Query(itemindex.Query{WorkspaceID: "workspace-1"})
	if err != nil || len(operational) != 0 {
		t.Fatalf("snapshot leaked into operational query: items=%#v err=%v", operational, err)
	}
	review, err := state.Items.BranchItems("workspace-1", "main")
	if err != nil || len(review) != 1 || review[0].ID != item.ID {
		t.Fatalf("review items=%#v err=%v", review, err)
	}
}

func TestSQLiteWorkspaceRepositoryDeclaresUnderTheGivenID(t *testing.T) {
	state, err := OpenAppOwnedState(testPaths(t.TempDir()), nil, emptyEnv)
	if err != nil {
		t.Fatal(err)
	}
	defer state.SQLStore.Close()
	exerciseDeclaredWorkspaces(t, state.Workspaces.(*SQLiteWorkspaceRepository))
}

func exerciseDeclaredWorkspaces(t *testing.T, repository *SQLiteWorkspaceRepository) {
	t.Helper()
	created := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	first := models.WorkspaceConfig{ID: "hosted-a", Name: "Hosted", Path: "/data/hosted/hosted-a", AccessMode: models.WorkspaceAccessModeHosted, BaselineBranch: "main", RegistrationMode: models.WorkspaceRegistrationModeRemoteClone, RemoteURL: "/srv/a.git", Sources: models.SourceList("plans"), CreatedAt: created}
	if _, err := repository.Declare(first); err != nil {
		t.Fatal(err)
	}
	renamed := first
	renamed.Name, renamed.CreatedAt = "Renamed", time.Now().UTC()
	if _, err := repository.Declare(renamed); err != nil {
		t.Fatal(err)
	}
	stored, found, err := repository.Get("hosted-a")
	if err != nil || !found || stored.Name != "Renamed" || !stored.CreatedAt.Equal(created) || stored.AccessMode != models.WorkspaceAccessModeHosted {
		t.Fatalf("declared = %#v found=%v err=%v", stored, found, err)
	}
	clash := first
	clash.ID = "hosted-b"
	if _, err := repository.Declare(clash); err == nil {
		t.Fatal("a second id on the same checkout was accepted")
	}
}

func TestSQLiteSharedAppOwnedRepositoryContract(t *testing.T) {
	paths := testPaths(t.TempDir())
	state, err := OpenAppOwnedState(paths, nil, emptyEnv)
	if err != nil {
		t.Fatal(err)
	}
	defer state.SQLStore.Close()
	runSQLAppOwnedRepositoryContract(t, state, "sqlite-shared")
}

func runSQLAppOwnedRepositoryContract(t *testing.T, state *AppOwnedState, prefix string) {
	t.Helper()
	now := time.Now().UTC().Truncate(time.Millisecond)
	sources := []models.WorkspaceSource{
		{Path: "plans", ShownIn: []models.SourceSurface{models.SourceSurfaceWorkstream}},
		{Path: "specs", ShownIn: []models.SourceSurface{models.SourceSurfaceWorkstream}, PlanBranches: []string{"feature/*"}},
		{Path: "notes", ShownIn: []models.SourceSurface{models.SourceSurfaceWorkstream}, PlanBranches: []string{}},
	}
	workspace := models.WorkspaceConfig{ID: prefix + "-workspace", Name: "Contract", Path: ".../contract", BaselineBranch: "main", RegistrationMode: models.WorkspaceRegistrationModeExisting, Sources: sources, ClonePathManaged: true, CreatedAt: now}
	workspaces := state.Workspaces.(*SQLiteWorkspaceRepository)
	if err := workspaces.upsert(workspace); err != nil {
		t.Fatal(err)
	}
	loadedWorkspace, ok, err := workspaces.Get(workspace.ID)
	if err != nil || !ok || !loadedWorkspace.ClonePathManaged {
		t.Fatalf("workspace=%#v ok=%v err=%v", loadedWorkspace, ok, err)
	}
	if !reflect.DeepEqual(loadedWorkspace.Sources, sources) {
		t.Fatalf("plan branches round trip = %#v", loadedWorkspace.Sources)
	}
	item := models.ItemDetail{ItemSummary: models.ItemSummary{ID: prefix + "-item", WorkspaceID: workspace.ID, Branch: "main", Title: "Contract", SourceMode: "working_tree", Editable: true, UpdatedAt: now}}
	if err := state.Items.ReplaceWorkspaceBranch(workspace.ID, "main", []models.ItemDetail{item}, models.BranchScanMetadata{WorkspaceID: workspace.ID, Branch: "main", SourceMode: "working_tree", Editable: true, ScannedAt: now}); err != nil {
		t.Fatal(err)
	}
	if metadata, ok, err := state.Items.BranchScan(workspace.ID, "main"); err != nil || !ok || !metadata.Editable {
		t.Fatalf("branch=%#v ok=%v err=%v", metadata, ok, err)
	}
	if _, err := state.Audit.Append(models.AuditEvent{OwnerUserID: prefix + "-owner", ActorUserID: prefix + "-actor", WorkspaceID: workspace.ID, Operation: "contract", Status: models.AuditStatusSuccess, Time: now}); err != nil {
		t.Fatal(err)
	}
	if events, err := state.Audit.QueryContext(context.Background(), audit.Query{OwnerUserID: prefix + "-owner", WorkspaceID: workspace.ID, Limit: 1}); err != nil || len(events) != 1 {
		t.Fatalf("audit=%#v err=%v", events, err)
	}
	navigationRepository := state.Navigation.(navigation.OwnedRepository)
	if _, err := navigationRepository.SaveFilterForOwner(prefix+"-owner", models.SavedFilter{Name: "Contract", Route: "/workstream", Filters: map[string]any{}}); err != nil {
		t.Fatal(err)
	}
	if filters, err := navigationRepository.FiltersForOwner(prefix + "-owner"); err != nil || len(filters) != 1 || filters[0].Name != "Contract" {
		t.Fatalf("filters=%#v err=%v", filters, err)
	}
	layout, _, err := state.Canvas.ResolveDefault(prefix+"-owner", workspace.ID, "main")
	if err != nil {
		t.Fatal(err)
	}
	if placements, err := state.Canvas.PatchPlacements(layout.ID, []canvas.PlacementPatch{{NodeID: "workspace", EntityRef: canvas.EntityRef{Kind: canvas.EntityWorkspace, WorkspaceID: workspace.ID}, Position: canvas.Position{X: 1, Y: 2}}}); err != nil || len(placements) != 1 {
		t.Fatalf("canvas=%#v err=%v", placements, err)
	}
	record := ai.SessionRecord{ID: prefix + "-session", WorkspaceID: workspace.ID, Provider: "codex", Intent: "implement", RequestedBranch: "main", State: ai.StateInterrupted, StartedAt: now, LastKnownAt: now}
	if _, err := state.SessionRecords.Upsert(record); err != nil {
		t.Fatal(err)
	}
	if loaded, ok, err := state.SessionRecords.Get(record.ID); err != nil || !ok || loaded.State != record.State {
		t.Fatalf("session=%#v ok=%v err=%v", loaded, ok, err)
	}
	if err := workspaces.DeleteWorkspaceState(workspace.ID); err != nil {
		t.Fatal(err)
	}
	if _, ok, err := workspaces.Get(workspace.ID); err != nil || ok {
		t.Fatalf("deleted workspace ok=%v err=%v", ok, err)
	}
	if items, err := state.Items.BranchItems(workspace.ID, "main"); err != nil || len(items) != 0 {
		t.Fatalf("deleted items=%#v err=%v", items, err)
	}
	if _, ok, err := state.SessionRecords.Get(record.ID); err != nil || ok {
		t.Fatalf("deleted session ok=%v err=%v", ok, err)
	}
}

func TestSQLiteAuditQueryFiltersBeforeLimitWithAdversarialInterleaving(t *testing.T) {
	store, err := openSQLStore(filepath.Join(t.TempDir(), "audit.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	repository := &SQLiteAuditRepository{db: store.db, now: time.Now}
	for index := 0; index < 30; index++ {
		workspace := "other"
		if index == 0 || index == 5 || index == 10 {
			workspace = "wanted"
		}
		if _, err := repository.Append(models.AuditEvent{OwnerUserID: "owner", WorkspaceID: workspace, Operation: "event", Time: time.Unix(int64(index), 0)}); err != nil {
			t.Fatal(err)
		}
	}
	events, err := repository.QueryContext(context.Background(), audit.Query{OwnerUserID: "owner", WorkspaceID: "wanted", Limit: 3})
	if err != nil || len(events) != 3 {
		t.Fatalf("events=%#v err=%v", events, err)
	}
}

func TestNavigationRepositoryContractFileAndSQLite(t *testing.T) {
	t.Run("file", func(t *testing.T) {
		dir := t.TempDir()
		runOwnedNavigationContract(t, navigation.New(filepath.Join(dir, "filters.yaml"), filepath.Join(dir, "recents.yaml")))
	})
	t.Run("sqlite", func(t *testing.T) {
		store, err := openSQLStore(filepath.Join(t.TempDir(), "navigation.db"))
		if err != nil {
			t.Fatal(err)
		}
		defer store.Close()
		runOwnedNavigationContract(t, &SQLiteNavigationRepository{db: store.db, now: time.Now})
	})
}

func runOwnedNavigationContract(t *testing.T, repository navigation.OwnedRepository) {
	t.Helper()
	created, err := repository.SaveFilterForOwner("owner-a", models.SavedFilter{Name: "First", Route: "/workstream"})
	if err != nil || created.ID == "" {
		t.Fatalf("create filter=%#v err=%v", created, err)
	}
	created.Name = "Updated"
	updated, err := repository.SaveFilterForOwner("owner-a", created)
	if err != nil || updated.Name != "Updated" || updated.CreatedAt != created.CreatedAt {
		t.Fatalf("update filter=%#v err=%v", updated, err)
	}
	if filters, err := repository.FiltersForOwner("owner-b"); err != nil || len(filters) != 0 {
		t.Fatalf("owner isolation=%#v err=%v", filters, err)
	}
	if deleted, err := repository.DeleteFilterForOwner("owner-b", created.ID); err != nil || deleted {
		t.Fatalf("cross-owner delete=%v err=%v", deleted, err)
	}

	for index := 0; index < 51; index++ {
		if err := repository.RecordRecentForOwner("owner-a", models.RecentItem{ItemID: fmt.Sprintf("item-%02d", index), WorkspaceID: "workspace", Title: "Item", Route: "/items/x"}); err != nil {
			t.Fatal(err)
		}
	}
	if err := repository.RecordRecentForOwner("owner-b", models.RecentItem{ItemID: "item-50", WorkspaceID: "workspace", Title: "Other", Route: "/items/x"}); err != nil {
		t.Fatal(err)
	}
	recents, err := repository.RecentsForOwner("owner-a", 100)
	if err != nil || len(recents) != 50 {
		t.Fatalf("retention=%d err=%v", len(recents), err)
	}
	other, err := repository.RecentsForOwner("owner-b", 100)
	if err != nil || len(other) != 1 {
		t.Fatalf("owner retention=%#v err=%v", other, err)
	}
}

func TestSQLWorkspaceDeletionRollsBackAllOwnedStateOnFailure(t *testing.T) {
	store, err := openSQLStore(filepath.Join(t.TempDir(), "delete.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	workspaces := newSQLiteWorkspaceRepository(store, testPaths(t.TempDir()), nil)
	workspace := models.WorkspaceConfig{ID: "workspace-delete", Name: "Delete", Path: ".../delete", BaselineBranch: "main", Sources: models.SourceList(), CreatedAt: time.Now().UTC()}
	if err := workspaces.upsert(workspace); err != nil {
		t.Fatal(err)
	}
	items := &SQLiteItemRepository{db: store.db}
	if err := items.ReplaceWorkspaceBranch(workspace.ID, "main", []models.ItemDetail{{ItemSummary: models.ItemSummary{ID: "item", WorkspaceID: workspace.ID, Branch: "main", Title: "Item", UpdatedAt: time.Now().UTC()}}}, models.BranchScanMetadata{WorkspaceID: workspace.ID, Branch: "main", ScannedAt: time.Now().UTC()}); err != nil {
		t.Fatal(err)
	}
	if _, err := store.db.Exec(`CREATE TRIGGER fail_workspace_delete BEFORE DELETE ON workspaces BEGIN SELECT RAISE(ABORT, 'injected failure'); END`); err != nil {
		t.Fatal(err)
	}
	if err := workspaces.DeleteWorkspaceState(workspace.ID); err == nil {
		t.Fatal("expected injected deletion failure")
	}
	if _, ok, err := workspaces.Get(workspace.ID); err != nil || !ok {
		t.Fatalf("workspace was not rolled back: %v, %v", ok, err)
	}
	if branchItems, err := items.BranchItems(workspace.ID, "main"); err != nil || len(branchItems) != 1 {
		t.Fatalf("items were not rolled back: %#v, %v", branchItems, err)
	}
}

func TestLegacyItemImportPreservesSameIDAcrossBranchesWarningsAndTimestamps(t *testing.T) {
	paths := testPaths(t.TempDir())
	legacy := itemindex.New(paths.PlanIndexFile)
	updated := time.Date(2026, 8, 1, 2, 3, 4, 123000000, time.UTC)
	for _, branch := range []string{"main", "feature"} {
		item := models.ItemDetail{ItemSummary: models.ItemSummary{ID: "shared-id", WorkspaceID: "workspace", Branch: branch, Title: branch, SourceMode: "snapshot", Editable: false, UpdatedAt: updated}}
		metadata := models.BranchScanMetadata{WorkspaceID: "workspace", Branch: branch, SourceMode: "snapshot", Editable: false, ScannedAt: updated, Warnings: []models.ScanWarning{{ItemPath: branch + "/plan.md", Message: "warning " + branch}}}
		if err := legacy.ReplaceWorkspaceBranch("workspace", branch, []models.ItemDetail{item}, metadata); err != nil {
			t.Fatal(err)
		}
	}
	state, err := OpenAppOwnedState(paths, nil, emptyEnv)
	if err != nil {
		t.Fatal(err)
	}
	defer state.SQLStore.Close()
	for _, branch := range []string{"main", "feature"} {
		items, err := state.Items.BranchItems("workspace", branch)
		if err != nil || len(items) != 1 || items[0].Title != branch || !items[0].UpdatedAt.Equal(updated) {
			t.Fatalf("branch %s items=%#v err=%v", branch, items, err)
		}
		metadata, ok, err := state.Items.BranchScan("workspace", branch)
		if err != nil || !ok || len(metadata.Warnings) != 1 || !metadata.ScannedAt.Equal(updated) {
			t.Fatalf("branch %s metadata=%#v ok=%v err=%v", branch, metadata, ok, err)
		}
	}
	if err := ImportLegacyFiles(paths, nil, state); err != nil {
		t.Fatal(err)
	}
}

func TestLegacyItemRepairRollsBackPartialReplacementAndRetrySucceeds(t *testing.T) {
	paths := testPaths(t.TempDir())
	state, err := OpenAppOwnedState(paths, nil, emptyEnv)
	if err != nil {
		t.Fatal(err)
	}
	defer state.SQLStore.Close()
	runLegacyRepairRollbackContract(t, state, paths.PlanIndexFile, "workspace")
}

func TestConcurrentLegacyItemImportPublishesOneIdempotentSnapshot(t *testing.T) {
	paths := testPaths(t.TempDir())
	state, err := OpenAppOwnedState(paths, nil, emptyEnv)
	if err != nil {
		t.Fatal(err)
	}
	defer state.SQLStore.Close()
	snapshot := fileIndexState{Items: []models.ItemDetail{{ItemSummary: models.ItemSummary{ID: "item", WorkspaceID: "workspace", Branch: "main", Title: "Concurrent", UpdatedAt: time.Now().UTC()}}}}
	if err := writeYAMLFile(paths.PlanIndexFile, snapshot); err != nil {
		t.Fatal(err)
	}
	if _, err := state.SQLStore.db.Exec(`DELETE FROM import_status WHERE source_name = 'item-index.yaml'`); err != nil {
		t.Fatal(err)
	}
	errorsChannel := make(chan error, 2)
	var wait sync.WaitGroup
	for range 2 {
		wait.Add(1)
		go func() { defer wait.Done(); errorsChannel <- importLegacyItemsAtomic(paths.PlanIndexFile, state, false) }()
	}
	wait.Wait()
	close(errorsChannel)
	for err := range errorsChannel {
		if err != nil {
			t.Fatalf("concurrent import error: %v", err)
		}
	}
	items, err := state.Items.BranchItems("workspace", "main")
	if err != nil || len(items) != 1 || items[0].ID != "item" {
		t.Fatalf("items=%#v err=%v", items, err)
	}
	var completed int
	if err := state.SQLStore.db.QueryRow(`SELECT COUNT(*) FROM import_status WHERE source_name = 'item-index.yaml'`).Scan(&completed); err != nil || completed != 1 {
		t.Fatalf("completion rows=%d err=%v", completed, err)
	}
}

func runLegacyRepairRollbackContract(t *testing.T, state *AppOwnedState, path, workspaceID string) {
	t.Helper()
	existing := models.ItemDetail{ItemSummary: models.ItemSummary{ID: "existing", WorkspaceID: workspaceID, Branch: "main", Title: "Existing", UpdatedAt: time.Now().UTC()}}
	if err := state.Items.ReplaceWorkspaceBranch(workspaceID, "main", []models.ItemDetail{existing}, models.BranchScanMetadata{WorkspaceID: workspaceID, Branch: "main", ScannedAt: time.Now().UTC()}); err != nil {
		t.Fatal(err)
	}
	duplicate := fileIndexState{Items: []models.ItemDetail{
		{ItemSummary: models.ItemSummary{ID: "duplicate", WorkspaceID: workspaceID, Branch: "main", Title: "One", UpdatedAt: time.Now().UTC()}},
		{ItemSummary: models.ItemSummary{ID: "duplicate", WorkspaceID: workspaceID, Branch: "main", Title: "Two", UpdatedAt: time.Now().UTC()}},
	}}
	if err := writeYAMLFile(path, duplicate); err != nil {
		t.Fatal(err)
	}
	if err := RepairLegacyItemImport(path, state); err == nil {
		t.Fatal("expected duplicate import failure")
	}
	items, err := state.Items.BranchItems(workspaceID, "main")
	if err != nil || len(items) != 1 || items[0].ID != existing.ID {
		t.Fatalf("rollback items=%#v err=%v", items, err)
	}
	valid := fileIndexState{Items: duplicate.Items[:1]}
	if err := writeYAMLFile(path, valid); err != nil {
		t.Fatal(err)
	}
	if err := RepairLegacyItemImport(path, state); err != nil {
		t.Fatal(err)
	}
	items, err = state.Items.BranchItems(workspaceID, "main")
	if err != nil || len(items) != 1 || items[0].ID != "duplicate" {
		t.Fatalf("retry items=%#v err=%v", items, err)
	}
}

func testPaths(dataDir string) system.Paths {
	return system.Paths{
		Dir:                  dataDir,
		RegistryFile:         filepath.Join(dataDir, "workspaces.yaml"),
		PlanIndexFile:        filepath.Join(dataDir, "item-index.yaml"),
		SQLiteDatabaseFile:   filepath.Join(dataDir, "kode-stream.db"),
		KnowledgeIndexFile:   filepath.Join(dataDir, "knowledge-index.yaml"),
		AuditLogFile:         filepath.Join(dataDir, "audit-log.jsonl"),
		SavedFiltersFile:     filepath.Join(dataDir, "saved-filters.yaml"),
		RecentItemsFile:      filepath.Join(dataDir, "recent-items.yaml"),
		AISettingsFile:       filepath.Join(dataDir, "ai-settings.yaml"),
		CanvasFile:           filepath.Join(dataDir, "canvases.yaml"),
		AISessionRecordsFile: filepath.Join(dataDir, "ai-session-records.yaml"),
	}
}

func runGit(t *testing.T, dir string, args ...string) {
	t.Helper()
	command := exec.Command("git", args...)
	command.Dir = dir
	if out, err := command.CombinedOutput(); err != nil {
		t.Fatalf("git %v failed: %v\n%s", args, err, out)
	}
}

func emptyEnv(string) string { return "" }

func TestSQLiteReviewMigrationRenamesThePullRequestApproval(t *testing.T) {
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "review.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	migrations := sqliteMigrations()
	if _, err := ensureMigrations(context.Background(), db, migrations[:12]); err != nil {
		t.Fatal(err)
	}
	for _, statement := range []string{
		`INSERT INTO harness_runs (id, task_id, workspace_id, state, revision, data_json, started_at) VALUES ('run', 'task', 'ws', 'running', 1, '{"id":"run","currentStageKind":"pr_approval"}', '2026-01-01T00:00:00Z')`,
		`INSERT INTO harness_stages (id, run_id, kind, ordinal, state, revision, data_json, created_at) VALUES ('stage', 'run', 'pr_approval', 5, 'awaiting_approval', 1, '{"id":"stage","kind":"pr_approval"}', '2026-01-01T00:00:00Z')`,
		`INSERT INTO harness_approvals (id, run_id, task_id, stage_id, gate, state, revision, requested_at, data_json) VALUES ('approval', 'run', 'task', 'stage', 'draft_pr', 'requested', 1, '2026-01-01T00:00:00Z', '{"id":"approval","gate":"draft_pr"}')`,
	} {
		if _, err := db.Exec(statement); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := ensureMigrations(context.Background(), db, migrations); err != nil {
		t.Fatal(err)
	}
	var run, kind, stage, gate, approval string
	if err := db.QueryRow(`SELECT r.data_json, s.kind, s.data_json, a.gate, a.data_json FROM harness_runs r, harness_stages s, harness_approvals a`).Scan(&run, &kind, &stage, &gate, &approval); err != nil {
		t.Fatal(err)
	}
	if kind != "review" || gate != "review" || !strings.Contains(run, `"currentStageKind":"review"`) || !strings.Contains(stage, `"kind":"review"`) || !strings.Contains(approval, `"gate":"review"`) {
		t.Fatalf("run=%s kind=%s stage=%s gate=%s approval=%s", run, kind, stage, gate, approval)
	}
}

var cloudAccessStateTables = []string{"cloud_workspaces", "cloud_agents", "cloud_agent_enrollment_tokens", "cloud_provider_instances", "cloud_provider_connections"}

func TestSQLiteDropsCloudAccessStateOnAHoldingAndAFreshDatabase(t *testing.T) {
	migrations := sqliteMigrations()
	holding, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "holding.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer holding.Close()
	if _, err := ensureMigrations(context.Background(), holding, migrations[:14]); err != nil {
		t.Fatal(err)
	}
	for _, statement := range []string{
		`INSERT INTO cloud_workspaces (owner_user_id, id, workspace_json, updated_at) VALUES ('owner', 'ws', '{}', '2026-01-01T00:00:00Z')`,
		`INSERT INTO cloud_agents (owner_user_id, id, agent_json, last_seen_at) VALUES ('owner', 'agent', '{}', '2026-01-01T00:00:00Z')`,
		`INSERT INTO cloud_agent_enrollment_tokens (id, expires_at, consumed_at) VALUES ('token', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
		`INSERT INTO cloud_provider_instances (owner_user_id, id, instance_json, updated_at) VALUES ('system', 'github', '{}', '2026-01-01T00:00:00Z')`,
		`INSERT INTO cloud_provider_connections (owner_user_id, provider_instance_id, encrypted_credentials, connection_json, updated_at) VALUES ('owner', 'github', 'v1:x', '{}', '2026-01-01T00:00:00Z')`,
	} {
		if _, err := holding.Exec(statement); err != nil {
			t.Fatal(err)
		}
	}
	fresh, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "fresh.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer fresh.Close()
	for name, db := range map[string]*sql.DB{"holding": holding, "fresh": fresh} {
		if version, err := ensureMigrations(context.Background(), db, migrations); err != nil || version != 18 {
			t.Fatalf("%s: version=%d err=%v", name, version, err)
		}
		for _, table := range cloudAccessStateTables {
			var count int
			if err := db.QueryRow(`SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?`, table).Scan(&count); err != nil || count != 0 {
				t.Errorf("%s: table %s remains: count=%d err=%v", name, table, count, err)
			}
		}
	}
}

func writeYAMLFile(path string, value any) error {
	data, err := yaml.Marshal(value)
	if err != nil {
		return err
	}
	return os.WriteFile(path, data, 0o600)
}

func TestStartRefusesTheSettingsOfTheRemovedStores(t *testing.T) {
	paths := testPaths(t.TempDir())
	for _, name := range []string{"KODE_STREAM_STORAGE_OPTION", "KODE_STREAM_STORAGE_DRIVER", "KODE_STREAM_DATABASE_URL", "KODE_STREAM_MIGRATIONS"} {
		t.Run(name, func(t *testing.T) {
			getenv := func(key string) string {
				if key == name {
					return "set"
				}
				return ""
			}
			if _, err := ResolveConfig(paths, getenv); err == nil || !strings.Contains(err.Error(), name) {
				t.Fatalf("ResolveConfig() error = %v, want one that names %s", err, name)
			}
			state, err := OpenAppOwnedState(paths, gitadapter.New(), getenv)
			if err == nil {
				_ = state.SQLStore.Close()
				t.Fatalf("OpenAppOwnedState() started with %s set", name)
			}
			if name == "KODE_STREAM_DATABASE_URL" && !strings.Contains(err.Error(), "starts empty") {
				t.Fatalf("error = %v, want it to say the store starts empty", err)
			}
		})
	}
	if _, err := os.Stat(paths.SQLiteDatabaseFile); !os.IsNotExist(err) {
		t.Fatalf("a refused start created the store: %v", err)
	}
}

func TestTheSQLitePathSettingMovesTheStore(t *testing.T) {
	paths := testPaths(t.TempDir())
	moved := filepath.Join(t.TempDir(), "moved.db")
	config, err := ResolveConfig(paths, func(key string) string {
		if key == EnvSQLitePath {
			return moved
		}
		return ""
	})
	if err != nil || config.SQLitePath != moved {
		t.Fatalf("ResolveConfig() = %+v, %v, want %s", config, err, moved)
	}
	config, err = ResolveConfig(paths, emptyEnv)
	if err != nil || config.SQLitePath != paths.SQLiteDatabaseFile {
		t.Fatalf("ResolveConfig() = %+v, %v, want %s", config, err, paths.SQLiteDatabaseFile)
	}
}
