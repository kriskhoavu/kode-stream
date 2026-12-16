package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kode-stream/internal/common/models"
	"kode-stream/internal/navigation"
)

func TestSharedServerNavigationHTTPIsolatesTwoOwners(t *testing.T) {
	apiHandler, workspace, index, _ := reliabilityTestAPI(t)
	apiHandler = withTestRuntime(apiHandler, testAppOIDCRuntimeConfig())
	store := navigation.New(filepath.Join(t.TempDir(), "filters.yaml"), filepath.Join(t.TempDir(), "recents.yaml"))
	legacy, err := store.SaveFilter(models.SavedFilter{Name: "Legacy local", Route: "/workstream"})
	if err != nil {
		t.Fatal(err)
	}
	apiHandler.navigation = navigation.NewController(store, apiHandler.item.items, func(ctx context.Context) string {
		if session, ok := cloudSessionFromContext(ctx); ok {
			return session.User.ID
		}
		return navigation.LocalOwner
	})
	item := models.ItemDetail{ItemSummary: models.ItemSummary{ID: "item", WorkspaceID: workspace.ID, WorkspaceName: workspace.Name, Title: "Plan", Identifier: "PM-1", UpdatedAt: time.Now().UTC()}}
	if err := index.ReplaceWorkspace(workspace.ID, []models.ItemDetail{item}, nil, time.Now()); err != nil {
		t.Fatal(err)
	}
	handler := apiHandler.Routes()

	ownerA := stableCloudUserID("owner-a")
	filter, err := store.SaveFilterForOwner(ownerA, models.SavedFilter{Name: "Private", Route: "/workstream"})
	if err != nil {
		t.Fatal(err)
	}
	if err := store.RecordRecentForOwner(ownerA, models.RecentItem{ItemID: "item"}); err != nil {
		t.Fatal(err)
	}

	for _, path := range []string{"/api/saved-filters", "/api/recent-items"} {
		response := cloudNavigationRequest(handler, http.MethodGet, path, "", "owner-b")
		if response.Code != http.StatusOK || response.Body.String() != "[]\n" {
			t.Fatalf("owner-b %s status=%d body=%s", path, response.Code, response.Body.String())
		}
	}
	deleted := cloudNavigationRequest(handler, http.MethodDelete, "/api/saved-filters/"+filter.ID, "", "owner-b")
	if deleted.Code != http.StatusNotFound {
		t.Fatalf("cross-owner delete status=%d body=%s", deleted.Code, deleted.Body.String())
	}
	listed := cloudNavigationRequest(handler, http.MethodGet, "/api/saved-filters", "", "owner-a")
	if listed.Code != http.StatusOK || !strings.Contains(listed.Body.String(), filter.ID) || strings.Contains(listed.Body.String(), legacy.ID) {
		t.Fatalf("owner-a filter disappeared: %d %s", listed.Code, listed.Body.String())
	}
	localFilters, err := store.FiltersForOwner(navigation.LocalOwner)
	if err != nil || len(localFilters) != 1 || localFilters[0].ID != legacy.ID {
		t.Fatalf("legacy Local quarantine=%#v err=%v", localFilters, err)
	}
}

func TestSharedServerViewerKeepsOwnNavigation(t *testing.T) {
	apiHandler, workspace, index, _ := reliabilityTestAPI(t)
	apiHandler = withTestRuntime(apiHandler, testAppOIDCRuntimeConfig())
	store := navigation.New(filepath.Join(t.TempDir(), "filters.yaml"), filepath.Join(t.TempDir(), "recents.yaml"))
	apiHandler.navigation = navigation.NewController(store, apiHandler.item.items, func(ctx context.Context) string {
		if session, ok := cloudSessionFromContext(ctx); ok {
			return session.User.ID
		}
		return navigation.LocalOwner
	})
	item := models.ItemDetail{ItemSummary: models.ItemSummary{ID: "item", WorkspaceID: workspace.ID, WorkspaceName: workspace.Name, Title: "Plan", Identifier: "PM-1", UpdatedAt: time.Now().UTC()}}
	if err := index.ReplaceWorkspace(workspace.ID, []models.ItemDetail{item}, nil, time.Now()); err != nil {
		t.Fatal(err)
	}
	handler := apiHandler.Routes()

	saved := cloudNavigationRequest(handler, http.MethodPost, "/api/saved-filters", `{"name":"Drafts","route":"/workstream"}`, "viewer")
	if saved.Code != http.StatusCreated && saved.Code != http.StatusOK {
		t.Fatalf("viewer save status=%d body=%s", saved.Code, saved.Body.String())
	}
	recorded := cloudNavigationRequest(handler, http.MethodPost, "/api/recent-items", `{"itemId":"item"}`, "viewer")
	if recorded.Code >= 300 {
		t.Fatalf("viewer recent status=%d body=%s", recorded.Code, recorded.Body.String())
	}
	filters, err := store.FiltersForOwner(stableCloudUserID("viewer"))
	if err != nil || len(filters) != 1 {
		t.Fatalf("viewer filters=%#v err=%v", filters, err)
	}
	deleted := cloudNavigationRequest(handler, http.MethodDelete, "/api/saved-filters/"+filters[0].ID, "", "viewer")
	if deleted.Code >= 300 {
		t.Fatalf("viewer delete status=%d body=%s", deleted.Code, deleted.Body.String())
	}
}

func cloudNavigationRequest(handler http.Handler, method, path, body, subject string) *httptest.ResponseRecorder {
	response := httptest.NewRecorder()
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	request.Header.Set("X-Forwarded-User", subject)
	signAsProxy(request)
	if isMutatingMethod(method) {
		request.Header.Set(csrfHeader, stableCloudUserID(subject+":csrf"))
	}
	handler.ServeHTTP(response, request)
	return response
}
