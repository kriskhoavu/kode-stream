package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"kode-stream/internal/harness"
	"kode-stream/internal/harness/domain"
	"kode-stream/internal/workspace/settingsfile"
)

func TestHarnessSettingsRefuseADeclaredFieldAndKeepTheRest(t *testing.T) {
	service, _ := newHarnessTestService(t)
	declared := &settingsfile.Harness{
		Tests:     []string{"make verify"},
		Sources:   []settingsfile.Source{{Kind: "local", Enabled: true, Query: "tasks"}},
		Models:    map[domain.Role]settingsfile.Model{domain.RolePlanner: {Engine: "claudecode", Model: "sonnet", MaxTurns: 20}},
		Procedure: map[domain.Role]domain.ProcedureStep{domain.RolePlanner: {Skill: "feature-planning"}},
	}
	parts := settingsfile.File{Version: 1, Harness: declared}.Has()
	if err := service.Declare(context.Background(), []harness.DeclaredWorkspace{{WorkspaceID: "ws", Harness: declared, Parts: parts, Ready: true}}); err != nil {
		t.Fatal(err)
	}
	handler := New(Dependencies{Harness: service}).Routes()

	read := func() harness.DashboardSettings {
		get := serveHarness(handler, http.MethodGet, "/api/harness/settings", "")
		var settings harness.DashboardSettings
		if get.Code != http.StatusOK || json.Unmarshal(get.Body.Bytes(), &settings) != nil {
			t.Fatalf("get = %d body = %s", get.Code, get.Body.String())
		}
		return settings
	}
	settings := read()
	if len(settings.Workspaces) != 1 || strings.Join(settings.Workspaces[0].VerificationCommands, ",") != "make verify" || settings.Workspaces[0].Models[domain.RolePlanner].Model != "sonnet" {
		t.Fatalf("declared settings were not applied: %#v", settings.Workspaces)
	}

	put := func(settings harness.DashboardSettings) *httptest.ResponseRecorder {
		revision := settings.Revision
		settings.ExpectedRevision = &revision
		body, _ := json.Marshal(settings)
		return serveHarness(handler, http.MethodPut, "/api/harness/settings", string(body))
	}
	unchanged := put(settings)
	if unchanged.Code != http.StatusOK {
		t.Fatalf("an unchanged save = %d body = %s", unchanged.Code, unchanged.Body.String())
	}

	settings = read()
	settings.Workspaces[0].VerificationCommands = []string{"true"}
	refused := put(settings)
	if refused.Code != http.StatusConflict || !strings.Contains(refused.Body.String(), `"code":"declared"`) || !strings.Contains(refused.Body.String(), "workspaces.ws.verificationCommands") {
		t.Fatalf("a declared field = %d body = %s", refused.Code, refused.Body.String())
	}

	settings = read()
	settings.Workspaces[0].Models[domain.RolePlanner] = domain.RoleModel{Engine: "claudecode", Model: "opus", MaxTurns: 20}
	refused = put(settings)
	if refused.Code != http.StatusConflict || !strings.Contains(refused.Body.String(), "workspaces.ws.models.planner") {
		t.Fatalf("a declared role = %d body = %s", refused.Code, refused.Body.String())
	}

	settings = read()
	coder := settings.Workspaces[0].Models[domain.RoleCoder]
	coder.MaxTurns = 7
	settings.Workspaces[0].Models[domain.RoleCoder] = coder
	settings.Workspaces[0].Scope = []string{"internal/"}
	allowed := put(settings)
	if allowed.Code != http.StatusOK {
		t.Fatalf("an undeclared field = %d body = %s", allowed.Code, allowed.Body.String())
	}

	status := serveHarness(handler, http.MethodGet, "/api/harness/status", "")
	if !strings.Contains(status.Body.String(), `"workspaces":[{"workspaceId":"ws","ready":true}]`) {
		t.Fatalf("status = %s", status.Body.String())
	}
}

// A removed workspace leaves the settings. A save builds on the stored settings and refuses a workspace nobody
// registered, so one that stayed would refuse every later save.
func TestHarnessSettingsDropARemovedWorkspace(t *testing.T) {
	service, _ := newHarnessTestService(t)
	ctx := context.Background()
	ids := func() string {
		settings, err := service.Settings(ctx)
		if err != nil {
			t.Fatal(err)
		}
		names := make([]string, 0, len(settings.Workspaces))
		for _, workspace := range settings.Workspaces {
			names = append(names, workspace.WorkspaceID)
		}
		return strings.Join(names, ",")
	}
	// The registry holds ws alone.
	if err := service.Declare(ctx, []harness.DeclaredWorkspace{{WorkspaceID: "ws", Ready: true}, {WorkspaceID: "removed", Ready: true}}); err != nil {
		t.Fatal(err)
	}
	if got := ids(); got != "ws,removed" {
		t.Fatalf("declared workspaces = %q", got)
	}
	if err := service.Forget(ctx, "removed"); err != nil {
		t.Fatal(err)
	}
	if got := ids(); got != "ws" {
		t.Fatalf("after a removal = %q", got)
	}
	// A workspace the settings do not hold is no error.
	if err := service.Forget(ctx, "never-there"); err != nil {
		t.Fatal(err)
	}

	// Settings that still name a workspace the registry lost: the dashboard's save drops it and goes through.
	if err := service.Declare(ctx, []harness.DeclaredWorkspace{{WorkspaceID: "ws", Ready: true}, {WorkspaceID: "lost", Ready: true}}); err != nil {
		t.Fatal(err)
	}
	if err := service.Declare(ctx, []harness.DeclaredWorkspace{{WorkspaceID: "ws", Ready: true}}); err != nil {
		t.Fatal(err)
	}
	if got := ids(); got != "ws,lost" {
		t.Fatalf("stored workspaces = %q", got)
	}
	handler := New(Dependencies{Harness: service}).Routes()
	get := serveHarness(handler, http.MethodGet, "/api/harness/settings", "")
	var view harness.DashboardSettings
	if get.Code != http.StatusOK || json.Unmarshal(get.Body.Bytes(), &view) != nil {
		t.Fatalf("get = %d body = %s", get.Code, get.Body.String())
	}
	revision := view.Revision
	view.ExpectedRevision = &revision
	body, _ := json.Marshal(view)
	if put := serveHarness(handler, http.MethodPut, "/api/harness/settings", string(body)); put.Code != http.StatusOK {
		t.Fatalf("a save after a workspace left = %d body = %s", put.Code, put.Body.String())
	}
	if got := ids(); got != "ws" {
		t.Fatalf("after the save = %q", got)
	}
}
