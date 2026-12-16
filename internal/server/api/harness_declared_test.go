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
