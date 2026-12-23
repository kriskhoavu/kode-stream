package server

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kode-stream/internal/chat"
	"kode-stream/internal/common/models"
	fileaccess "kode-stream/internal/filesystem/content"
	appgit "kode-stream/internal/git"
	appitem "kode-stream/internal/item"
	"kode-stream/internal/knowledge"
	appsearch "kode-stream/internal/search"
	"kode-stream/internal/storage/storagetest"
	"kode-stream/internal/workspace/scanner"
)

func TestOnlyALoopbackServerGivesChatTools(t *testing.T) {
	for bind, want := range map[string]string{
		"127.0.0.1": "http://127.0.0.1:4318", "0.0.0.0": "http://127.0.0.1:4318", "": "http://127.0.0.1:4318", "localhost": "http://127.0.0.1:4318",
		"127.0.0.2": "http://127.0.0.2:4318", "[::1]": "http://[::1]:4318", "192.0.2.10": "", "example.com": "",
	} {
		if got := chatToolsURL(bind, 4318); got != want {
			t.Errorf("%q: %q, want %q", bind, got, want)
		}
	}
}

func TestTheChatToolsReadTheIndexesOfTheirWorkspace(t *testing.T) {
	adapter, state := appgit.New(), storagetest.Open(t, appgit.New())
	declarer := state.Workspaces.(interface {
		Declare(models.WorkspaceConfig) (models.WorkspaceConfig, error)
	})
	scan := scanner.New(adapter)
	for _, name := range []string{"docs", "shop"} {
		root := t.TempDir()
		for path, content := range map[string]string{
			"AGENTS.md":                  "# Guide\n",
			"plans/core/ABC-1/README.md": "# ABC-1: Rename the " + name + " button\n\nThe button text of " + name + ".\n",
			"plans/core/ABC-1/plan.yaml": "title: Rename the " + name + " button\nstatus: draft\n",
			"wiki/index.md":              "---\nslug: index\ntitle: Index\npageType: CONCEPT\n---\n\n# Index\n",
			"wiki/billing/invoices.md":   "---\nslug: invoices\ntitle: Invoices\npageType: CONCEPT\nsummary: How " + name + " sends invoices\n---\n\n# Invoices\n\nAn invoice of " + name + ".\n",
		} {
			full := filepath.Join(root, path)
			_ = os.MkdirAll(filepath.Dir(full), 0o755)
			if err := os.WriteFile(full, []byte(content), 0o644); err != nil {
				t.Fatal(err)
			}
		}
		if err := os.Symlink("/etc/hosts", filepath.Join(root, "README.md")); err != nil {
			t.Fatal(err)
		}
		git(t, root, "init", "-q", "-b", "main")
		git(t, root, "add", ".")
		git(t, root, "commit", "-qm", "start")
		workspace, err := declarer.Declare(models.WorkspaceConfig{ID: name, Name: name, Path: root, BaselineBranch: "main", CreatedAt: time.Now(), Sources: []models.WorkspaceSource{
			{Path: "plans", ShownIn: []models.SourceSurface{models.SourceSurfaceWorkstream}}, {Path: "wiki", ShownIn: []models.SourceSurface{models.SourceSurfaceKnowledge}}}})
		if err != nil {
			t.Fatal(err)
		}
		data, err := scan.Scan(workspace)
		if err != nil {
			t.Fatal(err)
		}
		if err := state.Items.ReplaceWorkspace(name, data.Items, data.Warnings, time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	library := chatLibrary{
		search:    appsearch.New(state.Items),
		items:     appitem.New(state.Workspaces, state.Items, fileaccess.New(), nil, adapter),
		knowledge: knowledge.NewService(state.Workspaces, state.Knowledge).ConfigureActions(knowledge.NewDetector(), nil, nil).ConfigureCheckout(adapter),
	}
	ctx := context.Background()

	for _, query := range []string{"abc-1", "button", "how does the button rename work"} {
		items, err := library.SearchItems(ctx, "docs", query, 5)
		if err != nil || len(items) != 1 || items[0].WorkspaceID != "docs" || items[0].Key != "ABC-1" {
			t.Fatalf("%s: items = %+v, err = %v", query, items, err)
		}
	}
	item, err := library.Item(ctx, "docs", "abc-1")
	if err != nil || item.WorkspaceID != "docs" {
		t.Fatalf("item = %+v, err = %v", item, err)
	}
	other, err := library.Item(ctx, "shop", "ABC-1")
	if err != nil || other.ID == item.ID {
		t.Fatalf("item = %+v, err = %v", other, err)
	}
	// An id finds the item of any workspace, and the chat then refuses it.
	if found, err := library.Item(ctx, "docs", other.ID); err != nil || found.WorkspaceID != "shop" {
		t.Fatalf("item = %+v, err = %v", found, err)
	}
	if _, err := library.Item(ctx, "docs", "ABC-2"); !errors.Is(err, chat.ErrNothingFound) {
		t.Fatalf("err = %v", err)
	}
	files, err := library.ItemFiles(ctx, item.ID)
	if err != nil || !strings.Contains(strings.Join(files, " "), "README.md") {
		t.Fatalf("files = %v, err = %v", files, err)
	}
	if file, err := library.ItemFile(ctx, item.ID, "README.md"); err != nil || !strings.Contains(file.Content, "button text of docs") {
		t.Fatalf("file = %+v, err = %v", file, err)
	}
	if _, err := library.ItemFile(ctx, item.ID, "../../../AGENTS.md"); !errors.Is(err, chat.ErrNothingFound) {
		t.Fatalf("a file outside the item: err = %v", err)
	}

	pages, err := library.SearchWiki(ctx, "docs", "invoices sent", 5)
	if err != nil || len(pages) != 1 || pages[0].Root != "wiki" {
		t.Fatalf("pages = %+v, err = %v", pages, err)
	}
	for _, root := range []string{"", "wiki"} {
		if page, err := library.WikiPage(ctx, "docs", root, pages[0].Slug); err != nil || !strings.Contains(page.Content, "invoice of docs") {
			t.Fatalf("page = %+v, err = %v", page, err)
		}
	}
	for _, root := range []string{"plans", "../wiki"} {
		if _, err := library.WikiPage(ctx, "docs", root, pages[0].Slug); !errors.Is(err, chat.ErrNothingFound) {
			t.Fatalf("root %s: err = %v", root, err)
		}
	}

	workspace, found, err := (chatWorkspaces{state.Workspaces}).Get(ctx, "docs")
	if err != nil || !found || strings.Join(workspace.Guides, " ") != "AGENTS.md" || strings.Join(workspace.Sources, " ") != "plans wiki" {
		t.Fatalf("workspace = %+v, err = %v", workspace, err)
	}
	if _, err := declarer.Declare(models.WorkspaceConfig{ID: "server", Name: "server", Path: t.TempDir(), BaselineBranch: "main", CreatedAt: time.Now(), AccessMode: models.WorkspaceAccessModeHosted}); err != nil {
		t.Fatal(err)
	}
	if server, found, err := (chatWorkspaces{state.Workspaces}).Get(ctx, "server"); err != nil || !found || !server.Hosted || workspace.Hosted {
		t.Fatalf("server = %+v, docs = %+v, err = %v", server, workspace, err)
	}
}
