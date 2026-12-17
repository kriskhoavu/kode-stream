package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	gitadapter "kode-stream/internal/git"
	"kode-stream/internal/storage"
	"kode-stream/internal/storage/storagetest"
)

func TestAServerWithSignInStartOnAnEmptyDataDirectoryReportsTheSQLiteStoreReady(t *testing.T) {
	dir := t.TempDir()
	paths := storagetest.Paths(dir)
	runtime := testSignInRuntimeConfig()
	state, err := storage.OpenAppOwnedState(paths, gitadapter.New(), func(string) string { return "" })
	if err != nil {
		t.Fatalf("a start with sign-in and no store setting: %v", err)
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
	if !payload.OK || !payload.Database.OK || payload.Database.MigrationVersion == 0 {
		t.Fatalf("health = %s", response.Body.String())
	}
}
