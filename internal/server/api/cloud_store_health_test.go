package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	gitadapter "kode-stream/internal/git"
	"kode-stream/internal/storage"
	"kode-stream/internal/system"
)

func TestASharedServerStartOnAnEmptyDataDirectoryReportsTheSQLiteStoreReady(t *testing.T) {
	dir := t.TempDir()
	paths := system.Paths{
		Dir:                  dir,
		RegistryFile:         filepath.Join(dir, "workspaces.yaml"),
		PlanIndexFile:        filepath.Join(dir, "item-index.yaml"),
		SQLiteDatabaseFile:   filepath.Join(dir, "kode-stream.db"),
		KnowledgeIndexFile:   filepath.Join(dir, "knowledge-index.yaml"),
		AuditLogFile:         filepath.Join(dir, "audit-log.jsonl"),
		SavedFiltersFile:     filepath.Join(dir, "saved-filters.yaml"),
		RecentItemsFile:      filepath.Join(dir, "recent-items.yaml"),
		AISettingsFile:       filepath.Join(dir, "ai-settings.yaml"),
		CanvasFile:           filepath.Join(dir, "canvases.yaml"),
		AISessionRecordsFile: filepath.Join(dir, "ai-session-records.yaml"),
	}
	runtime := testCloudRuntimeConfig()
	state, err := storage.OpenAppOwnedState(paths, runtime, gitadapter.New(), func(string) string { return "" })
	if err != nil {
		t.Fatalf("a Cloud start with no store setting: %v", err)
	}
	defer state.SQLStore.Close()
	workspaces, err := state.Workspaces.List()
	if err != nil || len(workspaces) != 0 {
		t.Fatalf("workspaces = %#v err = %v, want none", workspaces, err)
	}

	apiHandler, _, _, _ := reliabilityTestAPI(t)
	apiHandler.health.database = state.SQLStore
	handler := withTestRuntime(apiHandler, runtime).Routes()
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/health", nil))
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", response.Code, response.Body.String())
	}
	var payload struct {
		OK       bool                   `json:"ok"`
		Database storage.DatabaseHealth `json:"database"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if !payload.OK || !payload.Database.OK || payload.Database.Driver != storage.StorageDriverSQLite || payload.Database.MigrationVersion == 0 {
		t.Fatalf("health = %s", response.Body.String())
	}
}
