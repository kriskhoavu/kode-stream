package chat

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"
)

const (
	// maxToolResult bounds what one tool gives the engine, in bytes.
	maxToolResult = 48 << 10
	// maxToolQuery bounds a search, in characters. The item search refuses a longer one.
	maxToolQuery = 200
	toolResults  = 20
)

var (
	// ErrToolToken refuses a call without the token of a running turn.
	ErrToolToken = errors.New("this call names no running turn")
	// ErrLinked refuses the agent's link on a chat that has one.
	ErrLinked = errors.New("this chat already has a workspace, and only the person can change it")
	// ErrHosted refuses a link to a hosted workspace.
	ErrHosted = errors.New("a hosted workspace takes no chat action")
	// ErrNotLinked refuses a tool that reads a workspace.
	ErrNotLinked = errors.New("this chat has no workspace")
	// ErrOtherWorkspace refuses a read outside the chat's workspace.
	ErrOtherWorkspace = errors.New("this belongs to another workspace. A chat reads only the workspace it is linked to")
	// ErrNothingFound is a tool call for something that does not exist.
	ErrNothingFound = errors.New("nothing was found")
)

// Tool is one chat tool as the engine sees it.
type Tool struct {
	Name        string          `json:"name"`
	Description string          `json:"description"`
	InputSchema json.RawMessage `json:"inputSchema"`
}

// ToolServer is how a turn's process reaches the chat tools.
type ToolServer struct {
	URL string
	// Token names the turn. It lives in memory, and goes to the process in its environment only.
	Token string
	Tools []string
}

// Item is a plan or a task of a workspace.
type Item struct {
	ID          string
	WorkspaceID string
	Key         string
	Title       string
	Status      string
	Branch      string
	// Path is the item's folder or file inside the workspace.
	Path        string
	Description string
}

type ItemFile struct {
	// Path is relative to the item's folder.
	Path    string
	Content string
}

type WikiPage struct {
	Root    string
	Slug    string
	Title   string
	Path    string
	Summary string
	Content string
}

// Library reads the plans and the wiki of the workspaces. A read of something that does not exist answers
// ErrNothingFound.
type Library interface {
	SearchItems(ctx context.Context, workspaceID, query string, limit int) ([]Item, error)
	// Item finds an item by its id in any workspace, or by its key in this one.
	Item(ctx context.Context, workspaceID, idOrKey string) (Item, error)
	ItemFiles(ctx context.Context, itemID string) ([]string, error)
	ItemFile(ctx context.Context, itemID, path string) (ItemFile, error)
	SearchWiki(ctx context.Context, workspaceID, query string, limit int) ([]WikiPage, error)
	// WikiPage finds a page by its slug. An empty root looks in every wiki of the workspace.
	WikiPage(ctx context.Context, workspaceID, root, slug string) (WikiPage, error)
}

type toolArguments struct {
	WorkspaceID string `json:"workspaceId"`
	Query       string `json:"query"`
	Item        string `json:"item"`
	File        string `json:"file"`
	Root        string `json:"root"`
	Slug        string `json:"slug"`
	Title       string `json:"title"`
	Text        string `json:"text"`
	Task        string `json:"task"`
}

// toolCall is one call, by the chat that the token named.
type toolCall struct {
	owner string
	chat  Chat
	turn  *liveTurn
	// removed says that the person took the chat's last link away.
	removed   bool
	arguments toolArguments
}

const (
	createRequestTool = "create_request"
	getTaskTool       = "get_task"
)

type toolDefinition struct {
	name        string
	description string
	// properties names each argument and says what it is.
	properties [][2]string
	required   []string
	run        func(s *Service, ctx context.Context, call toolCall) (string, error)
}

func toolDefinitions() []toolDefinition {
	return []toolDefinition{
		{
			name:        "list_workspaces",
			description: "Lists the workspaces that a chat can be linked to, with the id that link_workspace needs.",
			run:         (*Service).listWorkspaces,
		},
		{
			name:        "link_workspace",
			description: "Links this chat to one workspace, once. The person sees the link and can undo it. A chat that has a workspace keeps it.",
			properties:  [][2]string{{"workspaceId", "The id of the workspace, from list_workspaces."}},
			required:    []string{"workspaceId"},
			run:         (*Service).linkWorkspace,
		},
		{
			name:        "search_items",
			description: "Searches the plans and tasks of the linked workspace by key, title, description, owner and tag.",
			properties:  [][2]string{{"query", "One to three words, or a key. Fewer words find more."}},
			required:    []string{"query"},
			run:         (*Service).searchItems,
		},
		{
			name:        "read_item",
			description: "Reads one plan or task of the linked workspace: its facts, the list of its files, and the text of one file.",
			properties:  [][2]string{{"item", "The id or the key of the item, from search_items."}, {"file", "A file from the item's list. Without it, the main file is read."}},
			required:    []string{"item"},
			run:         (*Service).readItem,
		},
		{
			name:        "search_wiki",
			description: "Searches the wiki pages of the linked workspace by title, summary and topic.",
			properties:  [][2]string{{"query", "One to three words. Fewer words find more."}},
			required:    []string{"query"},
			run:         (*Service).searchWiki,
		},
		{
			name:        "read_wiki_page",
			description: "Reads one wiki page of the linked workspace.",
			properties:  [][2]string{{"slug", "The slug of the page, from search_wiki."}, {"root", "The wiki that holds the page, from search_wiki. It is needed only when two wikis share a slug."}},
			required:    []string{"slug"},
			run:         (*Service).readWikiPage,
		},
		{
			name:        createRequestTool,
			description: "Creates a request in the linked workspace: a task that other agents carry out after the person starts it. Call it only after the person agreed to it in this conversation. It starts nothing.",
			properties:  [][2]string{{"title", "What changes, in one short line."}, {"text", "What the request says, in Markdown: what is wrong or wanted, where, and how a reader sees that it is done. It must make sense to a reader who did not see this conversation."}},
			required:    []string{"title", "text"},
			run:         (*Service).createRequest,
		},
		{
			name:        getTaskTool,
			description: "Reads a task that this chat created: the state of its run, the decisions it waits for, and what the request says.",
			properties:  [][2]string{{"task", "The key or the id of the task."}},
			required:    []string{"task"},
			run:         (*Service).getTask,
		},
	}
}

// Tools lists the chat tools.
func Tools() []Tool {
	tools := []Tool{}
	for _, definition := range toolDefinitions() {
		properties := map[string]map[string]string{}
		for _, property := range definition.properties {
			properties[property[0]] = map[string]string{"type": "string", "description": property[1]}
		}
		schema := map[string]any{"type": "object", "properties": properties, "additionalProperties": false}
		if len(definition.required) > 0 {
			schema["required"] = definition.required
		}
		encoded, _ := json.Marshal(schema)
		tools = append(tools, Tool{Name: definition.name, Description: definition.description, InputSchema: encoded})
	}
	return tools
}

// toolNames leaves out the task tools on a server whose harness is off.
func (s *Service) toolNames() []string {
	names := []string{}
	for _, definition := range toolDefinitions() {
		if s.tasks == nil && (definition.name == createRequestTool || definition.name == getTaskTool) {
			continue
		}
		names = append(names, definition.name)
	}
	return names
}

func newToolToken() string {
	secret := make([]byte, 32)
	_, _ = rand.Read(secret) // it never fails: the program ends without a source of randomness
	return base64.RawURLEncoding.EncodeToString(secret)
}

// toolTurn finds the running turn that a token names.
func (s *Service) toolTurn(token string) (*liveTurn, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var named *liveTurn
	for _, turn := range s.turns {
		if turn.token != "" && subtle.ConstantTimeCompare([]byte(turn.token), []byte(token)) == 1 {
			named = turn
		}
	}
	if named == nil || named.ctx.Err() != nil {
		return nil, ErrToolToken
	}
	return named, nil
}

// CallTool runs one chat tool for the turn that the token names. The call names no chat, so a token reaches its own chat
// only.
func (s *Service) CallTool(ctx context.Context, token, name string, input json.RawMessage) (string, error) {
	turn, err := s.toolTurn(token)
	if err != nil {
		return "", err
	}
	for _, definition := range toolDefinitions() {
		if definition.name != name {
			continue
		}
		arguments, err := definition.arguments(input)
		if err != nil {
			return "", err
		}
		chat, err := s.Get(ctx, turn.owner, turn.chatID)
		if err != nil {
			return "", err
		}
		removed, err := s.linkRemoved(ctx, chat)
		if err != nil {
			return "", err
		}
		text, err := definition.run(s, ctx, toolCall{owner: turn.owner, chat: chat, turn: turn, removed: removed, arguments: arguments})
		return bounded(text), err
	}
	return "", InvalidError{"no chat tool is called " + clip(name, 80)}
}

func (d toolDefinition) arguments(input json.RawMessage) (toolArguments, error) {
	given := map[string]string{}
	if input = bytes.TrimSpace(input); len(input) > 0 && !bytes.Equal(input, []byte("null")) {
		if err := json.Unmarshal(input, &given); err != nil {
			return toolArguments{}, InvalidError{"the arguments of " + d.name + " must be an object of texts"}
		}
	}
	known := map[string]string{}
	for _, property := range d.properties {
		if value, ok := given[property[0]]; ok {
			known[property[0]] = strings.TrimSpace(value)
			delete(given, property[0])
		}
	}
	for name := range given {
		return toolArguments{}, InvalidError{d.name + " takes no argument " + clip(name, 80)}
	}
	for _, name := range d.required {
		if known[name] == "" {
			return toolArguments{}, InvalidError{d.name + " needs " + name}
		}
	}
	if utf8.RuneCountInString(known["query"]) > maxToolQuery {
		return toolArguments{}, InvalidError{fmt.Sprintf("a query holds at most %d characters", maxToolQuery)}
	}
	return toolArguments{WorkspaceID: known["workspaceId"], Query: known["query"], Item: known["item"], File: known["file"], Root: known["root"], Slug: known["slug"], Title: known["title"], Text: known["text"], Task: known["task"]}, nil
}

func (s *Service) listWorkspaces(ctx context.Context, call toolCall) (string, error) {
	workspaces, err := s.workspaces.List(ctx)
	if err != nil {
		return "", err
	}
	var text strings.Builder
	for _, workspace := range workspaces {
		if workspace.Hosted {
			continue
		}
		fmt.Fprintf(&text, "- %s (id: %s)", workspace.Name, workspace.ID)
		if len(workspace.Sources) > 0 {
			fmt.Fprintf(&text, ", folders: %s", strings.Join(workspace.Sources, ", "))
		}
		if call.chat.Workspace != nil && call.chat.Workspace.WorkspaceID == workspace.ID {
			text.WriteString(", linked to this chat")
		}
		text.WriteString("\n")
	}
	if text.Len() == 0 {
		return "Kode Stream has no workspace that a chat can read.", nil
	}
	return text.String(), nil
}

func (s *Service) linkWorkspace(ctx context.Context, call toolCall) (string, error) {
	workspace, err := s.link(ctx, call.owner, call.chat.ID, call.arguments.WorkspaceID, ActorAgent)
	if err != nil {
		return "", err
	}
	// The process started without the workspace's directory, and only the next one gets it.
	return fmt.Sprintf("This chat is now linked to %s. The item and wiki tools read it from now on. Its files can be read from the person's next message on, not in this answer. When the question needs a file, answer what you can and say that.", workspace.Name), nil
}

// workspaceID refuses a call for a chat without a workspace.
func (c toolCall) workspaceID() (string, error) {
	if c.chat.Workspace == nil {
		// The conversation still says that the chat was linked, and the agent believes it more than the brief.
		if c.removed {
			return "", fmt.Errorf("%w now. The person removed the link that you made or used before. Do not link it again unless the person asks. Tell the person that they can link a workspace with the button at the top of the page, or ask you to do it", ErrNotLinked)
		}
		return "", fmt.Errorf("%w yet. Link one with link_workspace, or ask the person which one they mean", ErrNotLinked)
	}
	return c.chat.Workspace.WorkspaceID, nil
}

func (s *Service) searchItems(ctx context.Context, call toolCall) (string, error) {
	workspaceID, err := call.workspaceID()
	if err != nil {
		return "", err
	}
	items, err := s.library.SearchItems(ctx, workspaceID, call.arguments.Query, toolResults)
	if err != nil {
		return "", err
	}
	if len(items) == 0 {
		return "No plan or task matches. Try one other word.", nil
	}
	var text strings.Builder
	for _, item := range items {
		fmt.Fprintf(&text, "- %s\n", item.line())
		if item.Description != "" {
			fmt.Fprintf(&text, "  %s\n", clip(oneLine(item.Description), 300))
		}
	}
	return text.String(), nil
}

func (i Item) line() string {
	facts := []string{"id: " + i.ID}
	for _, fact := range [][2]string{{"status", i.Status}, {"branch", i.Branch}, {"path", i.Path}} {
		if fact[1] != "" {
			facts = append(facts, fact[0]+": "+fact[1])
		}
	}
	return fmt.Sprintf("%s: %s (%s)", i.Key, oneLine(i.Title), strings.Join(facts, ", "))
}

func (s *Service) readItem(ctx context.Context, call toolCall) (string, error) {
	workspaceID, err := call.workspaceID()
	if err != nil {
		return "", err
	}
	item, err := s.library.Item(ctx, workspaceID, call.arguments.Item)
	if err != nil {
		return "", err
	}
	if item.WorkspaceID != workspaceID {
		return "", ErrOtherWorkspace
	}
	files, err := s.library.ItemFiles(ctx, item.ID)
	if err != nil {
		return "", err
	}
	path := call.arguments.File
	if path == "" {
		path = mainFile(files)
	}
	var text strings.Builder
	fmt.Fprintf(&text, "%s\n", item.line())
	if len(files) > 0 {
		fmt.Fprintf(&text, "Files: %s\n", clip(strings.Join(files, ", "), 4000))
	}
	if path == "" {
		if item.Description != "" {
			fmt.Fprintf(&text, "\n%s\n", item.Description)
		}
		return text.String(), nil
	}
	file, err := s.library.ItemFile(ctx, item.ID, path)
	if err != nil {
		return "", err
	}
	fmt.Fprintf(&text, "\nText of %s:\n\n%s", file.Path, file.Content)
	return text.String(), nil
}

// mainFile is the README of a plan, or else its first Markdown file.
func mainFile(files []string) string {
	for _, file := range files {
		if strings.EqualFold(file, "README.md") {
			return file
		}
	}
	for _, file := range files {
		if strings.HasSuffix(strings.ToLower(file), ".md") {
			return file
		}
	}
	return ""
}

func (s *Service) searchWiki(ctx context.Context, call toolCall) (string, error) {
	workspaceID, err := call.workspaceID()
	if err != nil {
		return "", err
	}
	pages, err := s.library.SearchWiki(ctx, workspaceID, call.arguments.Query, toolResults)
	if err != nil {
		return "", err
	}
	if len(pages) == 0 {
		return "No wiki page matches. Try one other word.", nil
	}
	var text strings.Builder
	for _, page := range pages {
		fmt.Fprintf(&text, "- %s (slug: %s, root: %s)\n", oneLine(page.Title), page.Slug, page.Root)
		if page.Summary != "" {
			fmt.Fprintf(&text, "  %s\n", clip(oneLine(page.Summary), 300))
		}
	}
	return text.String(), nil
}

func (s *Service) readWikiPage(ctx context.Context, call toolCall) (string, error) {
	workspaceID, err := call.workspaceID()
	if err != nil {
		return "", err
	}
	page, err := s.library.WikiPage(ctx, workspaceID, call.arguments.Root, call.arguments.Slug)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%s (%s)\n\n%s", oneLine(page.Title), page.Path, page.Content), nil
}

func oneLine(text string) string { return strings.Join(strings.Fields(text), " ") }

func clip(text string, characters int) string {
	runes := []rune(text)
	if len(runes) <= characters {
		return text
	}
	return string(runes[:characters]) + "…"
}

func bounded(text string) string {
	if len(text) <= maxToolResult {
		return text
	}
	cut := maxToolResult
	for cut > 0 && !utf8.RuneStart(text[cut]) {
		cut--
	}
	return text[:cut] + fmt.Sprintf("\n\n[Kode Stream cut this result at %d KB. Read the file itself with Read for the rest.]", maxToolResult>>10)
}
