package server

import (
	"context"
	"errors"
	"net"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"

	"kode-stream/internal/chat"
	apperrors "kode-stream/internal/common"
	"kode-stream/internal/common/models"
	appitem "kode-stream/internal/item"
	"kode-stream/internal/knowledge"
	appsearch "kode-stream/internal/search"
	"kode-stream/internal/workspace/registry"
)

// chatToolsURL is where a turn's process calls this server. A server that listens on one address of a network has no
// loopback address, so its chats get no chat tools.
func chatToolsURL(bindAddress string, port int) string {
	host := strings.Trim(strings.TrimSpace(bindAddress), "[]")
	switch ip := net.ParseIP(host); {
	case host == "" || host == "localhost" || (ip != nil && ip.IsUnspecified()):
		host = "127.0.0.1"
	case ip == nil || !ip.IsLoopback():
		return ""
	}
	return "http://" + net.JoinHostPort(host, strconv.Itoa(port))
}

// chatWorkspaces shows the registry to the chats.
type chatWorkspaces struct{ registry registry.Repository }

func (w chatWorkspaces) List(context.Context) ([]chat.Workspace, error) {
	records, err := w.registry.List()
	if err != nil {
		return nil, err
	}
	workspaces := make([]chat.Workspace, 0, len(records))
	for _, record := range records {
		workspaces = append(workspaces, chatWorkspace(record))
	}
	return workspaces, nil
}

func (w chatWorkspaces) Get(_ context.Context, id string) (chat.Workspace, bool, error) {
	record, found, err := w.registry.Get(id)
	if err != nil || !found {
		return chat.Workspace{}, false, err
	}
	workspace := chatWorkspace(record)
	for _, name := range []string{"AGENTS.md", "CLAUDE.md", "README.md"} {
		// Lstat keeps out a link, which may lead outside the workspace.
		if info, err := os.Lstat(filepath.Join(record.Path, name)); err == nil && info.Mode().IsRegular() {
			workspace.Guides = append(workspace.Guides, name)
		}
	}
	return workspace, true, nil
}

func chatWorkspace(record models.WorkspaceConfig) chat.Workspace {
	workspace := chat.Workspace{ID: record.ID, Name: record.Name, Hosted: record.AccessMode == models.WorkspaceAccessModeHosted, Path: record.Path, Branch: record.BaselineBranch}
	for _, source := range record.Sources {
		workspace.Sources = append(workspace.Sources, source.Path)
	}
	return workspace
}

// chatLibrary gives the chat tools the services that the pages use.
type chatLibrary struct {
	search    *appsearch.SearchService
	items     *appitem.Service
	knowledge *knowledge.KnowledgeService
}

func (l chatLibrary) SearchItems(ctx context.Context, workspaceID, query string, limit int) ([]chat.Item, error) {
	results, err := l.search.SearchContext(ctx, models.SearchQuery{Text: query, WorkspaceID: workspaceID, Limit: limit})
	if err != nil {
		return nil, err
	}
	// The search wants every word in one field. An agent often writes a whole question, so then each word counts alone.
	if words := strings.Fields(query); len(results) == 0 && len(words) > 1 {
		if results, err = l.searchWords(ctx, workspaceID, words, limit); err != nil {
			return nil, err
		}
	}
	known, err := l.items.List(appitem.ListInput{WorkspaceID: workspaceID})
	if err != nil {
		return nil, err
	}
	byID := make(map[string]models.ItemSummary, len(known))
	for _, item := range known {
		byID[item.ID] = item
	}
	items := []chat.Item{}
	for _, result := range results {
		if item, ok := byID[result.ItemID]; ok {
			items = append(items, chatItem(item))
		}
	}
	return items, nil
}

// searchWords ranks an item by the number of words that find it.
func (l chatLibrary) searchWords(ctx context.Context, workspaceID string, words []string, limit int) ([]models.SearchResult, error) {
	hits, found := map[string]int{}, []models.SearchResult{}
	for _, word := range words {
		if len([]rune(word)) < 3 {
			continue
		}
		results, err := l.search.SearchContext(ctx, models.SearchQuery{Text: word, WorkspaceID: workspaceID, Limit: 100})
		if err != nil {
			return nil, err
		}
		for _, result := range results {
			if hits[result.ItemID] == 0 {
				found = append(found, result)
			}
			hits[result.ItemID]++
		}
	}
	sort.SliceStable(found, func(i, j int) bool { return hits[found[i].ItemID] > hits[found[j].ItemID] })
	return found[:min(limit, len(found))], nil
}

func chatItem(item models.ItemSummary) chat.Item {
	return chat.Item{ID: item.ID, WorkspaceID: item.WorkspaceID, Key: item.Identifier, Title: item.Title, Status: string(item.Status), Branch: item.Branch, Path: item.ItemPath, Description: item.Description}
}

func (l chatLibrary) Item(_ context.Context, workspaceID, idOrKey string) (chat.Item, error) {
	detail, err := l.items.Detail(idOrKey)
	if err == nil {
		return chatItem(detail.ItemSummary), nil
	}
	if !errors.Is(err, apperrors.ErrItemNotFound) {
		return chat.Item{}, err
	}
	known, err := l.items.List(appitem.ListInput{WorkspaceID: workspaceID})
	if err != nil {
		return chat.Item{}, err
	}
	// One plan may be on several branches. The checkout's own copy comes first.
	var match *models.ItemSummary
	for i, item := range known {
		if strings.EqualFold(item.Identifier, idOrKey) && (match == nil || (match.SourceMode == "snapshot" && item.SourceMode != "snapshot")) {
			match = &known[i]
		}
	}
	if match == nil {
		return chat.Item{}, chat.ErrNothingFound
	}
	return chatItem(*match), nil
}

func (l chatLibrary) ItemFiles(ctx context.Context, itemID string) ([]string, error) {
	nodes, err := l.items.FilesContext(ctx, itemID, "")
	if err != nil {
		return nil, err
	}
	paths := []string{}
	for _, file := range itemFiles(nodes) {
		paths = append(paths, file.Path)
	}
	return paths, nil
}

func (l chatLibrary) ItemFile(ctx context.Context, itemID, path string) (chat.ItemFile, error) {
	nodes, err := l.items.FilesContext(ctx, itemID, "")
	if err != nil {
		return chat.ItemFile{}, err
	}
	for _, file := range itemFiles(nodes) {
		if file.Path != path {
			continue
		}
		content, err := l.items.FileContentContext(ctx, itemID, file.ID, "")
		if err != nil {
			return chat.ItemFile{}, err
		}
		if content.Content == "" && content.SizeBytes > 0 {
			return chat.ItemFile{}, chat.InvalidError{Message: "this file is not text"}
		}
		return chat.ItemFile{Path: file.Path, Content: content.Content}, nil
	}
	return chat.ItemFile{}, chat.ErrNothingFound
}

func itemFiles(nodes []models.FileNode) []models.FileNode {
	files := []models.FileNode{}
	for _, node := range nodes {
		if node.Type == "file" {
			files = append(files, node)
		}
		files = append(files, itemFiles(node.Children)...)
	}
	return files
}

func (l chatLibrary) SearchWiki(ctx context.Context, workspaceID, query string, limit int) ([]chat.WikiPage, error) {
	wikis, err := l.knowledge.WikisContext(ctx, workspaceID)
	if err != nil {
		return nil, err
	}
	type match struct {
		page  chat.WikiPage
		score int
	}
	matches := []match{}
	words := strings.Fields(strings.ToLower(query))
	for _, wiki := range wikis {
		for _, page := range wiki.Pages {
			if score := wikiScore(page, words); score > 0 {
				matches = append(matches, match{chatWikiPage(wiki.Root, page), score})
			}
		}
	}
	sort.SliceStable(matches, func(i, j int) bool { return matches[i].score > matches[j].score })
	pages := []chat.WikiPage{}
	for _, match := range matches[:min(limit, len(matches))] {
		pages = append(pages, match.page)
	}
	return pages, nil
}

// wikiScore counts the words that a page's facts hold. A word in the title or the slug counts more.
func wikiScore(page knowledge.KnowledgePage, words []string) int {
	name := strings.ToLower(page.Title + " " + page.Slug)
	facts := strings.ToLower(strings.Join(append([]string{page.Summary, page.Domain, page.Area, page.Path}, page.Topics...), " "))
	score := 0
	for _, word := range words {
		switch {
		case strings.Contains(name, word):
			score += 3
		case strings.Contains(facts, word):
			score++
		}
	}
	return score
}

func chatWikiPage(root string, page knowledge.KnowledgePage) chat.WikiPage {
	return chat.WikiPage{Root: root, Slug: page.Slug, Title: page.Title, Path: page.Path, Summary: page.Summary}
}

func (l chatLibrary) WikiPage(ctx context.Context, workspaceID, root, slug string) (chat.WikiPage, error) {
	roots := []string{root}
	if root == "" {
		wikis, err := l.knowledge.WikisContext(ctx, workspaceID)
		if err != nil {
			return chat.WikiPage{}, err
		}
		roots = nil
		for _, wiki := range wikis {
			roots = append(roots, wiki.Root)
		}
	}
	for _, root := range roots {
		detail, err := l.knowledge.PageContext(ctx, workspaceID, root, slug)
		if errors.Is(err, knowledge.ErrPageNotFound) || errors.Is(err, knowledge.ErrWikiNotFound) || errors.Is(err, knowledge.ErrUnsafePath) || errors.Is(err, knowledge.ErrKnowledgeDisabled) {
			continue
		}
		if err != nil {
			return chat.WikiPage{}, err
		}
		page := chatWikiPage(root, detail.KnowledgePage)
		page.Content = detail.Content.Content
		return page, nil
	}
	return chat.WikiPage{}, chat.ErrNothingFound
}
