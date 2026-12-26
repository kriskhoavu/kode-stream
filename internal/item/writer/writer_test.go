package itemwriter

import (
	"errors"
	"kode-stream/internal/item/index/indextest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"kode-stream/internal/common/models"
	fileaccess "kode-stream/internal/filesystem/content"
	gitadapter "kode-stream/internal/git"
	itemindex "kode-stream/internal/item/index"
	"kode-stream/internal/workspace/scanner"
)

type failingRefreshIndex struct {
	itemindex.Repository
}

func (failingRefreshIndex) ReplaceWorkspaceBranch(string, string, []models.ItemDetail, models.BranchScanMetadata) error {
	return errors.New("injected index refresh failure")
}

func TestSaveMetadataCreatesPlanYAML(t *testing.T) {
	root := t.TempDir()
	itemRoot := filepath.Join(root, "items", "platform", "PM-002")
	if err := os.MkdirAll(itemRoot, 0o755); err != nil {
		t.Fatal(err)
	}
	writeFile(t, itemRoot, "README.md", "# PM-002\n")

	writer := New(fileaccess.New(), nil, nil, nil)
	workspace := models.WorkspaceConfig{Path: root, Sources: models.SourceList("items")}
	item := models.ItemDetail{ItemSummary: models.ItemSummary{
		ItemPath:   "items/platform/PM-002",
		Scope:      "platform",
		Identifier: "PM-002",
		Title:      "Item Editing",
		Status:     models.StatusDraft,
	}}

	revision, err := writer.MetadataRevision(workspace, item)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := writer.SaveMetadata(workspace, item, models.ItemMetadataUpdateInput{ExpectedRevision: revision, Status: models.StatusInProgress, Owner: "Khoa Vu", Tags: []string{"items", "items", "edit"}}); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(itemRoot, "plan.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	text := string(data)
	for _, want := range []string{"plan:", "title: Item Editing", "status: in_progress", "owner: Khoa Vu", "- items", "- edit"} {
		if !strings.Contains(text, want) {
			t.Fatalf("plan.yaml missing %q:\n%s", want, text)
		}
	}
	for _, redundant := range []string{"identifier:", "scope:", "documents:"} {
		if strings.Contains(text, redundant) {
			t.Fatalf("plan.yaml contains redundant %q:\n%s", redundant, text)
		}
	}
}

func TestSaveMetadataRejectsDocumentationRoots(t *testing.T) {
	writer := New(fileaccess.New(), nil, nil, nil)
	for _, source := range []string{"docs", "wiki"} {
		t.Run(source, func(t *testing.T) {
			workspace := models.WorkspaceConfig{Path: t.TempDir(), Sources: models.SourceList(source)}
			item := models.ItemDetail{ItemSummary: models.ItemSummary{ItemPath: source, MetadataSource: source}}
			if _, err := writer.SaveMetadata(workspace, item, models.ItemMetadataUpdateInput{Status: models.StatusDone}); err == nil {
				t.Fatalf("expected %s root metadata edit to be rejected", source)
			}
		})
	}
}

func TestSaveMetadataPreservesLegacyAndUnknownPlanYAML(t *testing.T) {
	root := t.TempDir()
	itemRoot := filepath.Join(root, "plans", "api", "DI-170")
	writeFile(t, itemRoot, "README.md", "# DI-170: Custom Assortment Level 2\n")
	writeFile(t, itemRoot, "design/design-01-backend.md", "# Backend Design\n")
	writeFile(t, itemRoot, "plan.yaml", `schemaVersion: 1
plan:
  ticket: DI-170
  title: Custom Assortment Level 2
  service: api
  status: draft
  owner: null
  tags: [backend]
  targetDate: null
documents:
  - id: design-backend
    role: design
    track: backend
    path: design/design-01-backend.md
    label: Backend Design
    order: 10
`)

	writer := New(fileaccess.New(), nil, nil, nil)
	workspace := models.WorkspaceConfig{Path: root, Sources: models.SourceList("plans")}
	item := models.ItemDetail{ItemSummary: models.ItemSummary{
		ItemPath: "plans/api/DI-170", Scope: "api", Identifier: "DI-170", Title: "Custom Assortment Level 2", Status: models.StatusDraft,
	}}
	revision, err := writer.MetadataRevision(workspace, item)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := writer.SaveMetadata(workspace, item, models.ItemMetadataUpdateInput{ExpectedRevision: revision, Status: models.StatusDone}); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(itemRoot, "plan.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	text := string(data)
	for _, want := range []string{"schemaVersion: 1", "ticket: DI-170", "service: api", "targetDate: null", "order: 10", "status: done"} {
		if !strings.Contains(text, want) {
			t.Fatalf("plan.yaml lost %q:\n%s", want, text)
		}
	}
}

func TestCreateItemRejectsDuplicate(t *testing.T) {
	root := t.TempDir()
	existing := filepath.Join(root, "items", "platform", "PM-002")
	if err := os.MkdirAll(existing, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(existing, "README.md"), []byte("# PM-002\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	writer := New(fileaccess.New(), nil, nil, nil)
	workspace := models.WorkspaceConfig{Path: root, Sources: models.SourceList("items")}
	_, err := writer.CreateItem(workspace, models.NewItemInput{
		Source:     "items",
		Scope:      "platform",
		Identifier: "PM-002",
		Title:      "Item Editing",
	})
	if err == nil {
		t.Fatal("expected duplicate item to be rejected")
	}
}

func TestCreateItemWritesOnlyEmptyReadme(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "items"), 0o755); err != nil {
		t.Fatal(err)
	}

	writer := New(fileaccess.New(), nil, nil, nil)
	workspace := models.WorkspaceConfig{Path: root, Sources: models.SourceList("items")}
	if _, err := writer.CreateItem(workspace, models.NewItemInput{
		Source:     "items",
		Scope:      "platform",
		Identifier: "free form item",
		Status:     models.StatusDraft,
		Tags:       []string{"platform"},
	}); err != nil {
		t.Fatal(err)
	}

	itemRoot := filepath.Join(root, "items", "platform", "free form item")
	entries, err := os.ReadDir(itemRoot)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != "README.md" {
		t.Fatalf("expected only README.md, got %#v", entries)
	}
	data, err := os.ReadFile(filepath.Join(itemRoot, "README.md"))
	if err != nil {
		t.Fatal(err)
	}
	if len(data) != 0 {
		t.Fatalf("expected an empty README.md, got %q", data)
	}
}

func TestCreateItemUsesSourceStructurePathPattern(t *testing.T) {
	root := t.TempDir()
	plansRoot := filepath.Join(root, "plans")
	if err := os.MkdirAll(plansRoot, 0o755); err != nil {
		t.Fatal(err)
	}
	settings := []byte("version: 1\ncards:\n    - pathPattern: \"{item}\"\n      fields:\n        source: plans\n        item: \"{item}\"\n        title: readme_heading\n        status: draft\n")
	if err := os.WriteFile(filepath.Join(plansRoot, "workspace-settings.yaml"), settings, 0o644); err != nil {
		t.Fatal(err)
	}

	writer := New(fileaccess.New(), nil, nil, nil)
	workspace := models.WorkspaceConfig{Path: root, Sources: models.SourceList("plans")}
	if _, err := writer.CreateItem(workspace, models.NewItemInput{
		Source:     "plans",
		Scope:      "plans",
		Identifier: "TEST_X",
		Status:     models.StatusDraft,
	}); err != nil {
		t.Fatal(err)
	}

	if _, err := os.Stat(filepath.Join(root, "plans", "TEST_X", "README.md")); err != nil {
		t.Fatalf("expected item under source root: %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, "plans", "plans")); !os.IsNotExist(err) {
		t.Fatalf("did not expect nested plans directory, err=%v", err)
	}
}

func TestCreateItemDoesNotDuplicateSourceWhenScopeDefaultsToSource(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "plans"), 0o755); err != nil {
		t.Fatal(err)
	}

	writer := New(fileaccess.New(), nil, nil, nil)
	workspace := models.WorkspaceConfig{Path: root, Sources: models.SourceList("plans", "docs")}
	if _, err := writer.CreateItem(workspace, models.NewItemInput{
		Source:     "plans",
		Scope:      "plans",
		Identifier: "TEST_X",
		Status:     models.StatusDraft,
	}); err != nil {
		t.Fatal(err)
	}

	if _, err := os.Stat(filepath.Join(root, "plans", "TEST_X", "README.md")); err != nil {
		t.Fatalf("expected item under plans root: %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, "plans", "plans")); !os.IsNotExist(err) {
		t.Fatalf("did not expect nested plans directory, err=%v", err)
	}
}

func TestCreateJiraBackedItemWritesReadmeAndMetadata(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "items"), 0o755); err != nil {
		t.Fatal(err)
	}

	writer := New(fileaccess.New(), nil, nil, nil)
	workspace := models.WorkspaceConfig{Path: root, Sources: models.SourceList("items")}
	if _, err := writer.CreateItem(workspace, models.NewItemInput{
		Source:        "items",
		Scope:         "platform",
		Identifier:    "PM-025",
		Title:         "Jira First Workspace",
		Status:        models.StatusInProgress,
		Owner:         "Kim",
		Tags:          []string{"jira", "jira", "planning"},
		JiraKey:       "PM-025",
		InitialReadme: "# PM-025: Jira First Workspace\n\n## Jira Context\n\nTicket summary.\n",
	}); err != nil {
		t.Fatal(err)
	}

	itemRoot := filepath.Join(root, "items", "platform", "PM-025")
	readme, err := os.ReadFile(filepath.Join(itemRoot, "README.md"))
	if err != nil {
		t.Fatal(err)
	}
	if got := string(readme); !strings.Contains(got, "## Jira Context") || !strings.Contains(got, "Ticket summary.") {
		t.Fatalf("README content = %q", got)
	}
	data, err := os.ReadFile(filepath.Join(itemRoot, "plan.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	text := string(data)
	for _, want := range []string{"status: in_progress", "owner: Kim", "- jira", "- planning"} {
		if !strings.Contains(text, want) {
			t.Fatalf("plan.yaml missing %q:\n%s", want, text)
		}
	}
	if strings.Contains(text, "identifier:") || strings.Contains(text, "scope:") || strings.Contains(text, "title:") {
		t.Fatalf("plan.yaml should remain compact:\n%s", text)
	}
}

func TestCreateJiraBackedItemRefreshesIndex(t *testing.T) {
	root := t.TempDir()
	initGitRepo(t, root)
	if err := os.MkdirAll(filepath.Join(root, "items"), 0o755); err != nil {
		t.Fatal(err)
	}

	git := gitadapter.New()
	idx := indextest.New()
	writer := New(fileaccess.New(), scanner.New(git), idx, nil)
	workspace := models.WorkspaceConfig{ID: "workspace-1", Name: "workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("items")}
	result, err := writer.CreateItem(workspace, models.NewItemInput{
		Source:        "items",
		Scope:         "platform",
		Identifier:    "PM-026",
		Title:         "Indexed Jira Item",
		Status:        models.StatusDraft,
		Tags:          []string{"jira"},
		JiraKey:       "PM-026",
		InitialReadme: "# PM-026: Indexed Jira Item\n\nIndexed context.\n",
	})
	if err != nil {
		t.Fatal(err)
	}
	if result.Item.ID == "" || result.Item.Identifier != "PM-026" {
		t.Fatalf("result item=%#v", result.Item)
	}
	items, err := idx.Query(itemindex.Query{WorkspaceID: workspace.ID})
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 || items[0].Identifier != "PM-026" || items[0].Title != "Indexed Jira Item" {
		t.Fatalf("items=%#v", items)
	}
}

func TestSaveMetadataRefreshesIndex(t *testing.T) {
	root := t.TempDir()
	initGitRepo(t, root)
	itemRoot := filepath.Join(root, "items", "platform", "PM-002")
	writeFile(t, itemRoot, "README.md", "# PM-002\n\nEdit items.\n")

	git := gitadapter.New()
	idx := indextest.New()
	writer := New(fileaccess.New(), scanner.New(git), idx, nil)
	workspace := models.WorkspaceConfig{ID: "workspace-1", Name: "workspace", Path: root, BaselineBranch: "main", Sources: models.SourceList("items")}
	item := models.ItemDetail{ItemSummary: models.ItemSummary{
		WorkspaceID: workspace.ID,
		ItemPath:    "items/platform/PM-002",
		Scope:       "platform",
		Identifier:  "PM-002",
		Title:       "Item Editing",
		Status:      models.StatusDraft,
	}}

	revision, err := writer.MetadataRevision(workspace, item)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := writer.SaveMetadata(workspace, item, models.ItemMetadataUpdateInput{ExpectedRevision: revision, Status: models.StatusDone}); err != nil {
		t.Fatal(err)
	}
	items, err := idx.Query(itemindex.Query{WorkspaceID: workspace.ID})
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 {
		t.Fatalf("items = %d, want 1", len(items))
	}
	if items[0].Status != models.StatusDone {
		t.Fatalf("status = %q, want done", items[0].Status)
	}
}

func TestSaveMetadataRequiresFreshRevisionAndReportsCommittedRefreshFailure(t *testing.T) {
	root := t.TempDir()
	initGitRepo(t, root)
	itemRoot := filepath.Join(root, "plans", "platform", "PM-100")
	writeFile(t, itemRoot, "README.md", "# PM-100\n")
	writeFile(t, itemRoot, "plan.yaml", "plan:\n  status: draft\n")
	workspace := models.WorkspaceConfig{ID: "w", Path: root, BaselineBranch: "main", Sources: models.SourceList("plans")}
	item := models.ItemDetail{ItemSummary: models.ItemSummary{ItemPath: "plans/platform/PM-100", Status: models.StatusDraft}}
	writer := New(fileaccess.New(), scanner.New(gitadapter.New()), failingRefreshIndex{}, nil)
	before, err := os.ReadFile(filepath.Join(itemRoot, "plan.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := writer.SaveMetadata(workspace, item, models.ItemMetadataUpdateInput{Status: models.StatusDone}); !errors.Is(err, ErrMetadataRevisionRequired) {
		t.Fatalf("missing revision error = %v", err)
	}
	afterMissing, _ := os.ReadFile(filepath.Join(itemRoot, "plan.yaml"))
	if string(before) != string(afterMissing) {
		t.Fatal("missing revision changed plan")
	}
	revision, err := writer.MetadataRevision(workspace, item)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := writer.SaveMetadata(workspace, item, models.ItemMetadataUpdateInput{ExpectedRevision: "stale", Status: models.StatusDone}); err == nil {
		t.Fatal("expected stale revision")
	}
	result, err := writer.SaveMetadata(workspace, item, models.ItemMetadataUpdateInput{ExpectedRevision: revision, Status: models.StatusDone})
	if err != nil {
		t.Fatal(err)
	}
	if !result.Committed || !result.RefreshRequired || !strings.Contains(result.RefreshError, "injected index refresh failure") {
		t.Fatalf("result=%#v", result)
	}
	data, _ := os.ReadFile(filepath.Join(itemRoot, "plan.yaml"))
	if !strings.Contains(string(data), "status: done") {
		t.Fatalf("committed plan=%s", data)
	}
}

func writeFile(t *testing.T, root, rel, content string) {
	t.Helper()
	path := filepath.Join(root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func initGitRepo(t *testing.T, root string) {
	t.Helper()
	cmd := exec.Command("git", "init")
	cmd.Dir = root
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git init failed: %v\n%s", err, out)
	}
}

func TestCreateItemReusesEmptyLeftoverDirectory(t *testing.T) {
	root := t.TempDir()
	leftover := filepath.Join(root, "items", "platform", "PM-002")
	if err := os.MkdirAll(leftover, 0o755); err != nil {
		t.Fatal(err)
	}

	writer := New(fileaccess.New(), nil, nil, nil)
	workspace := models.WorkspaceConfig{Path: root, Sources: models.SourceList("items")}
	if _, err := writer.CreateItem(workspace, models.NewItemInput{
		Source:     "items",
		Scope:      "platform",
		Identifier: "PM-002",
		Title:      "Item Editing",
	}); err != nil {
		t.Fatalf("expected creation into empty leftover directory to succeed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(leftover, "README.md")); err != nil {
		t.Fatalf("README.md not written: %v", err)
	}
}
