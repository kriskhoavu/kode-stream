package hosted

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kode-stream/internal/common/models"
	appgit "kode-stream/internal/git"
	"kode-stream/internal/storage/storagetest"
)

// httpRemote serves a bare repository over Git's dumb HTTP transport, below /team/.
func httpRemote(t *testing.T) (string, string, func()) {
	t.Helper()
	dir := t.TempDir()
	remote := filepath.Join(dir, "team", "sandbox.git")
	if err := os.MkdirAll(filepath.Dir(remote), 0o755); err != nil {
		t.Fatal(err)
	}
	run(t, dir, "git", "init", "-q", "--bare", "-b", "trunk", remote)
	seed := filepath.Join(dir, "seed")
	run(t, dir, "git", "clone", "-q", remote, seed)
	run(t, seed, "git", "checkout", "-q", "-b", "trunk")
	commit(t, seed, "plans/README.md", "plans")
	publish := func() {
		run(t, seed, "git", "push", "-q", "origin", "trunk")
		run(t, remote, "git", "update-server-info")
	}
	publish()
	server := httptest.NewServer(http.FileServer(http.Dir(dir)))
	t.Cleanup(server.Close)
	return server.URL, seed, publish
}

func newManager(t *testing.T, allowed ...string) (*Manager, Store, *[][]Result) {
	t.Helper()
	list, err := ParseAllowed(allowed)
	if err != nil {
		t.Fatal(err)
	}
	store := storagetest.Open(t, appgit.New()).Workspaces.(Store)
	reports := &[][]Result{}
	manager := &Manager{Syncer: Syncer{Root: t.TempDir(), Registry: store}, Allowed: list, Store: store, Report: func(_ context.Context, results []Result) {
		*reports = append(*reports, results)
	}}
	return manager, store, reports
}

func settled(t *testing.T, manager *Manager, id string) Entry {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		for _, entry := range manager.Entries() {
			if entry.ID == id && entry.State != StateCloning {
				// The clone reports to the harness after it settles.
				manager.work.Lock()
				manager.work.Unlock()
				return entry
			}
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("workspace %s did not settle: %#v", id, manager.Entries())
	return Entry{}
}

func TestAnAdminAddsAHostedWorkspaceFromAnAllowedRemote(t *testing.T) {
	origin, seed, publish := httpRemote(t)
	manager, store, reports := newManager(t, origin+"/team")

	entry, err := manager.Add(AddInput{RemoteURL: origin + "/team/sandbox.git"})
	if err != nil || entry.ID != "sandbox" || entry.State != StateCloning || entry.Declared {
		t.Fatalf("add = %#v, %v", entry, err)
	}
	if _, err := manager.Add(AddInput{RemoteURL: origin + "/team/sandbox.git"}); !errors.Is(err, ErrBusy) && !errors.Is(err, ErrTaken) {
		t.Fatalf("a second add of the same id = %v", err)
	}
	entry = settled(t, manager, "sandbox")
	// The workspace follows the remote's own default branch when the admin names none.
	if entry.State != StateReady || entry.DefaultBranch != "trunk" || entry.Name != "sandbox" {
		t.Fatalf("settled = %#v", entry)
	}
	stored, found, err := store.Get("sandbox")
	if err != nil || !found || stored.AccessMode != models.WorkspaceAccessModeHosted || stored.BaselineBranch != "trunk" || stored.RemoteURL != origin+"/team/sandbox.git" {
		t.Fatalf("registered = %#v found=%v err=%v", stored, found, err)
	}
	if last := (*reports)[len(*reports)-1]; len(last) != 1 || !last[0].Ready || last[0].Workspace.ID != "sandbox" {
		t.Fatalf("report = %#v", last)
	}
	if _, err := manager.Add(AddInput{RemoteURL: origin + "/team/sandbox.git"}); !errors.Is(err, ErrTaken) {
		t.Fatalf("an id a workspace holds must be refused: %v", err)
	}

	// A restart fetches the added workspace again, from the registry's record.
	commit(t, seed, "plans/next.md", "next")
	publish()
	restarted := &Manager{Syncer: manager.Syncer, Allowed: manager.Allowed, Store: store}
	restarted.Start(context.Background(), File{Version: 1})
	if entries := restarted.Entries(); len(entries) != 1 || entries[0].State != StateReady || entries[0].Declared {
		t.Fatalf("after a restart = %#v", entries)
	}
	if _, err := os.Stat(filepath.Join(manager.Syncer.Root, "sandbox", "plans", "next.md")); err != nil {
		t.Fatalf("a restart did not fetch the added workspace: %v", err)
	}

	// A remote that left the list keeps its record and is not fetched.
	other, _ := ParseAllowed([]string{origin + "/elsewhere"})
	narrowed := &Manager{Syncer: manager.Syncer, Allowed: other, Store: store}
	narrowed.Start(context.Background(), File{Version: 1})
	if entries := narrowed.Entries(); len(entries) != 1 || entries[0].State != StateFailed || !strings.Contains(entries[0].Error, EnvAllowedRemotes) {
		t.Fatalf("after the list narrowed = %#v", entries)
	}

	removed, forgot := "", ""
	narrowed.Forget = func(_ context.Context, id string) error { forgot = id; return nil }
	if err := narrowed.Remove(context.Background(), "sandbox", func(id string) error { removed = id; return nil }); err != nil || removed != "sandbox" {
		t.Fatalf("remove = %v, removed %q", err, removed)
	}
	// The harness drops the workspace's settings, or its next save names a workspace nobody registered.
	if forgot != "sandbox" {
		t.Fatalf("the harness was not told to forget the workspace: %q", forgot)
	}
	if _, err := os.Stat(filepath.Join(manager.Syncer.Root, "sandbox")); !os.IsNotExist(err) {
		t.Fatalf("the checkout must be gone: %v", err)
	}
	if len(narrowed.Entries()) != 0 {
		t.Fatalf("entries after a removal = %#v", narrowed.Entries())
	}

	// The id follows the name an admin gives, so one repository serves a second workspace under another name.
	named, err := manager.Add(AddInput{RemoteURL: origin + "/team/sandbox.git", Name: "Shop Sandbox"})
	if err != nil || named.ID != "shop-sandbox" || named.Name != "Shop Sandbox" {
		t.Fatalf("a named add = %#v, %v", named, err)
	}
	if entry := settled(t, manager, "shop-sandbox"); entry.State != StateReady {
		t.Fatalf("the named workspace = %#v", entry)
	}
}

func TestAddRefusesARemoteOutsideTheListAndLeavesNoCheckoutAfterAFailedClone(t *testing.T) {
	origin, _, _ := httpRemote(t)
	manager, store, _ := newManager(t, origin+"/team")

	if _, err := manager.Add(AddInput{RemoteURL: origin + "/other/sandbox.git"}); !errors.Is(err, ErrNotAllowed) {
		t.Fatalf("a remote outside the list = %v", err)
	}
	if _, err := manager.Add(AddInput{RemoteURL: origin + "/team/sandbox.git", ID: "Not An Id"}); err == nil {
		t.Fatal("an id with spaces must be refused")
	}
	closed, _, _ := newManager(t)
	if _, err := closed.Add(AddInput{RemoteURL: origin + "/team/sandbox.git"}); !errors.Is(err, ErrNotAllowed) {
		t.Fatalf("a server with no list = %v", err)
	}

	// The folder is not in the repository, so the clone registers nothing.
	if _, err := manager.Add(AddInput{RemoteURL: origin + "/team/sandbox.git", ID: "docs", Folders: []models.WorkspaceSource{{Path: "docs"}}}); err != nil {
		t.Fatal(err)
	}
	entry := settled(t, manager, "docs")
	if entry.State != StateFailed || entry.Error == "" {
		t.Fatalf("settled = %#v", entry)
	}
	if _, found, _ := store.Get("docs"); found {
		t.Fatal("a failed add must register nothing")
	}
	if _, err := os.Stat(filepath.Join(manager.Syncer.Root, "docs")); !os.IsNotExist(err) {
		t.Fatalf("a failed add must leave no checkout: %v", err)
	}
	// The admin corrects the folder and adds it again under the same id.
	if _, err := manager.Add(AddInput{RemoteURL: origin + "/team/sandbox.git", ID: "docs", Folders: []models.WorkspaceSource{{Path: "plans"}}}); err != nil {
		t.Fatalf("a failed add must be open to a second try: %v", err)
	}
	if entry := settled(t, manager, "docs"); entry.State != StateReady {
		t.Fatalf("second try = %#v", entry)
	}
}

func TestRemoveRefusesADeclaredWorkspaceAndAnUnknownOne(t *testing.T) {
	origin, _, _ := httpRemote(t)
	manager, store, _ := newManager(t, origin)
	file := File{Version: 1, Workspaces: []Workspace{{ID: "declared", RemoteURL: origin + "/team/sandbox.git", DefaultBranch: "trunk"}}}
	if err := file.Workspaces[0].normalize(); err != nil {
		t.Fatal(err)
	}
	manager.Start(context.Background(), file)
	if entries := manager.Entries(); len(entries) != 1 || !entries[0].Declared || entries[0].State != StateReady {
		t.Fatalf("entries = %#v", entries)
	}
	never := func(string) error { t.Fatal("nothing may be deleted"); return nil }
	if err := manager.Remove(context.Background(), "declared", never); !errors.Is(err, ErrDeclared) {
		t.Fatalf("remove a declared workspace = %v", err)
	}
	if _, err := manager.Add(AddInput{RemoteURL: origin + "/team/sandbox.git", ID: "declared"}); !errors.Is(err, ErrDeclared) {
		t.Fatalf("add under a declared id = %v", err)
	}
	if err := manager.Remove(context.Background(), "absent", never); !errors.Is(err, ErrUnknown) {
		t.Fatalf("remove an unknown workspace = %v", err)
	}
	if err := manager.Remove(context.Background(), "../declared", never); !errors.Is(err, ErrUnknown) {
		t.Fatalf("remove a path = %v", err)
	}
	if _, found, _ := store.Get("declared"); !found {
		t.Fatal("the declared workspace must stay")
	}
}

func TestAnAddedWorkspaceReusesAJiraConnectionOfTheWorkspacesFile(t *testing.T) {
	origin, _, _ := httpRemote(t)
	manager, store, _ := newManager(t, origin+"/team")
	jira := &models.JiraConnection{DeploymentType: "server", BaseURL: "https://jira.example.com", ProjectKey: "SHOP", TokenEnvVar: "JIRA_API_TOKEN"}
	declared := Workspace{ID: "main", Name: "Main", RemoteURL: origin + "/team/sandbox.git", DefaultBranch: "trunk", Folders: []models.WorkspaceSource{{Path: "plans"}}, Jira: jira}
	manager.Start(context.Background(), File{Workspaces: []Workspace{declared}})

	// The list names the host and the workspace. It never carries the token's variable.
	options := manager.JiraOptions()
	if len(options) != 1 || options[0].From != "main" || options[0].Host != "jira.example.com" || options[0].ProjectKey != "SHOP" {
		t.Fatalf("options = %#v", options)
	}
	if raw, err := json.Marshal(options); err != nil || strings.Contains(string(raw), "JIRA_API_TOKEN") || strings.Contains(string(raw), "https://") {
		t.Fatalf("the listed options = %s, %v", raw, err)
	}

	for name, input := range map[string]AddInput{
		"a workspace that declares no Jira": {RemoteURL: origin + "/team/sandbox.git", Name: "Ops", JiraFrom: "other", JiraProjectKey: "OPS"},
		"a project with no connection":      {RemoteURL: origin + "/team/sandbox.git", Name: "Ops", JiraProjectKey: "OPS"},
	} {
		if _, err := manager.Add(input); !errors.Is(err, ErrNoJira) {
			t.Fatalf("add with %s = %v", name, err)
		}
	}
	for name, input := range map[string]AddInput{
		"no project":         {RemoteURL: origin + "/team/sandbox.git", Name: "Ops", JiraFrom: "main"},
		"an invalid project": {RemoteURL: origin + "/team/sandbox.git", Name: "Ops", JiraFrom: "main", JiraProjectKey: "not a key"},
	} {
		if _, err := manager.Add(input); err == nil {
			t.Fatalf("add with %s was accepted", name)
		}
	}

	if _, err := manager.Add(AddInput{RemoteURL: origin + "/team/sandbox.git", Name: "Ops", JiraFrom: "main", JiraProjectKey: "OPS"}); err != nil {
		t.Fatal(err)
	}
	if entry := settled(t, manager, "ops"); entry.State != StateReady {
		t.Fatalf("settled = %#v", entry)
	}
	stored, _, err := store.Get("ops")
	want := models.JiraConnection{DeploymentType: "server", BaseURL: "https://jira.example.com", ProjectKey: "OPS", TokenEnvVar: "JIRA_API_TOKEN"}
	if err != nil || stored.Jira == nil || *stored.Jira != want {
		t.Fatalf("stored Jira = %#v, %v", stored.Jira, err)
	}

	// A restart keeps the connection while the file declares it.
	manager.Start(context.Background(), File{Workspaces: []Workspace{declared}})
	if stored, _, _ := store.Get("ops"); stored.Jira == nil || *stored.Jira != want {
		t.Fatalf("after a restart with the connection, Jira = %#v", stored.Jira)
	}
	// Once the file drops the connection, the added workspace has none.
	declared.Jira = nil
	manager.Start(context.Background(), File{Workspaces: []Workspace{declared}})
	if stored, found, err := store.Get("ops"); err != nil || !found || stored.Jira != nil {
		t.Fatalf("after the file dropped the connection: %#v found=%v err=%v", stored.Jira, found, err)
	}
	if len(manager.JiraOptions()) != 0 {
		t.Fatalf("options = %#v", manager.JiraOptions())
	}
}
