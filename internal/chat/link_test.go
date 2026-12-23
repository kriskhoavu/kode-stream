package chat_test

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"kode-stream/internal/chat"
)

func text(value string) *string { return &value }

type fakeWorkspaces map[string]chat.Workspace

func (f fakeWorkspaces) List(context.Context) ([]chat.Workspace, error) {
	all := []chat.Workspace{}
	for _, workspace := range f {
		all = append(all, workspace)
	}
	return all, nil
}

func (f fakeWorkspaces) Get(_ context.Context, id string) (chat.Workspace, bool, error) {
	workspace, found := f[id]
	return workspace, found, nil
}

// fakeLibrary holds the item docs-1 of docs and shop-1 of shop.
type fakeLibrary struct{}

func (fakeLibrary) SearchItems(_ context.Context, workspaceID, _ string, _ int) ([]chat.Item, error) {
	return []chat.Item{{ID: workspaceID + "-1", WorkspaceID: workspaceID, Key: "KEY-1", Title: "Plan of " + workspaceID}}, nil
}
func (fakeLibrary) Item(_ context.Context, _, id string) (chat.Item, error) {
	workspaceID, _, _ := strings.Cut(id, "-")
	return chat.Item{ID: id, WorkspaceID: workspaceID, Key: "KEY-1"}, nil
}
func (fakeLibrary) ItemFiles(context.Context, string) ([]string, error) {
	return []string{"notes.md", "README.md"}, nil
}
func (fakeLibrary) ItemFile(_ context.Context, _, path string) (chat.ItemFile, error) {
	return chat.ItemFile{Path: path, Content: strings.Repeat("ä", 60<<10)}, nil
}
func (fakeLibrary) SearchWiki(context.Context, string, string, int) ([]chat.WikiPage, error) {
	return nil, nil
}
func (fakeLibrary) WikiPage(_ context.Context, workspaceID, _, slug string) (chat.WikiPage, error) {
	return chat.WikiPage{Title: slug, Content: "Page of " + workspaceID}, nil
}

func (f *fixture) link(id, workspaceID string) chat.Chat {
	f.t.Helper()
	changed, err := f.service.Update(context.Background(), owner, id, chat.Change{WorkspaceID: &workspaceID})
	if err != nil {
		f.t.Fatal(err)
	}
	return changed
}

func (f *fixture) timeline(id string) string {
	f.t.Helper()
	events, err := f.service.Timeline(context.Background(), owner, id)
	if err != nil {
		f.t.Fatal(err)
	}
	lines := []string{}
	for _, event := range events {
		lines = append(lines, string(event.Kind)+" "+event.WorkspaceName+" by "+string(event.Actor))
	}
	return strings.Join(lines, ", ")
}

// running starts a turn that waits, and returns the token of its chat tools.
func (f *fixture) running(id string) string {
	f.t.Helper()
	before := len(f.engine.invocations())
	f.send(id, "Go")
	f.until(f.open(id, ""), chat.EventText)
	return f.engine.invocations()[before].Tools.Token
}

func (f *fixture) call(token, tool, input string) (string, error) {
	return f.service.CallTool(context.Background(), token, tool, json.RawMessage(input))
}

func TestAPersonLinksMovesAndUnlinksAChat(t *testing.T) {
	f := newFixture(t)
	id := f.create()
	if linked := f.link(id, "docs"); linked.Workspace == nil || *linked.Workspace != (chat.Link{WorkspaceID: "docs", Name: "DOCS", By: chat.ActorPerson}) {
		t.Fatalf("link = %+v", linked.Workspace)
	}
	f.link(id, "docs") // changes nothing, so it leaves no event
	f.link(id, "shop")
	if removed := f.link(id, ""); removed.Workspace != nil {
		t.Fatalf("link = %+v", removed.Workspace)
	}
	if got, want := f.timeline(id), "linked DOCS by person, linked SHOP by person, unlinked SHOP by person"; got != want {
		t.Fatalf("timeline = %q, want %q", got, want)
	}
	var invalid chat.InvalidError
	if _, err := f.service.Update(context.Background(), owner, id, chat.Change{WorkspaceID: text("gone"), Title: text("New")}); !errors.As(err, &invalid) {
		t.Fatalf("err = %v", err)
	}
	if _, err := f.service.Update(context.Background(), "ben", id, chat.Change{WorkspaceID: text("docs")}); !errors.Is(err, chat.ErrNotFound) {
		t.Fatalf("err = %v", err)
	}
	if _, err := f.service.Timeline(context.Background(), "ben", id); !errors.Is(err, chat.ErrNotFound) {
		t.Fatalf("err = %v", err)
	}
}

func TestEachTurnGetsTheWorkspaceAndTheBriefOfItsLink(t *testing.T) {
	f := newFixture(t)
	id := f.create()
	turn := func() chat.Invocation {
		f.send(id, "Go")
		f.settled(id)
		calls := f.engine.invocations()
		return calls[len(calls)-1]
	}
	if first := turn(); first.Workspace != "" || !strings.Contains(first.Brief, "no workspace yet") || strings.Contains(first.Brief, "removed this chat") {
		t.Fatalf("an unlinked turn = %+v", first)
	}
	f.link(id, "docs")
	linked := turn()
	if linked.Workspace != f.spaces["docs"].Path || !linked.Resume || !strings.Contains(linked.Brief, `"DOCS"`) || !strings.Contains(linked.Brief, "AGENTS.md") || strings.Contains(linked.Brief, "no workspace yet") {
		t.Fatalf("a linked turn = %+v", linked)
	}
	for _, never := range []string{"ticket", "attached"} {
		if strings.Contains(strings.ToLower(linked.Brief), never) {
			t.Errorf("the brief speaks of a %s", never)
		}
	}
	moved := f.spaces["docs"]
	moved.Path += "-moved"
	f.spaces["docs"] = moved
	if lost := turn(); lost.Workspace != "" || !strings.Contains(lost.Brief, "missing") {
		t.Fatalf("a turn without the directory = %+v", lost)
	}
	f.link(id, "")
	if again := turn(); again.Workspace != "" || !strings.Contains(again.Brief, "removed this chat's last link") {
		t.Fatalf("a turn after the removal = %+v", again)
	}
	delete(f.spaces, "docs")
	if left, err := f.service.List(context.Background(), owner); err != nil || left[0].Workspace != nil {
		t.Fatalf("chats = %+v, err = %v", left, err)
	}
}

func TestTheAgentLinksAChatOnceAndThePersonUndoesIt(t *testing.T) {
	f := newFixture(t)
	f.engine.hold = make(chan struct{})
	id := f.create()
	token := f.running(id)
	if _, err := f.call(token, "search_items", `{"query":"x"}`); !errors.Is(err, chat.ErrNotLinked) {
		t.Fatalf("err = %v", err)
	}
	stream := f.open(id, "")
	if _, err := f.call(token, "link_workspace", `{"workspaceId":"docs"}`); err != nil {
		t.Fatal(err)
	}
	seen := f.until(stream, chat.EventLink)
	event := seen[len(seen)-1]
	if event.Link.Actor != chat.ActorAgent || event.Link.WorkspaceName != "DOCS" || event.Chat.Workspace == nil || event.Chat.State != chat.StateAnswering || event.At == nil {
		t.Fatalf("event = %+v", event)
	}
	for _, workspace := range []string{"shop", "docs"} {
		if _, err := f.call(token, "link_workspace", `{"workspaceId":"`+workspace+`"}`); !errors.Is(err, chat.ErrLinked) {
			t.Fatalf("a second link to %s: err = %v", workspace, err)
		}
	}
	if found, err := f.call(token, "search_items", `{"query":"x"}`); err != nil || !strings.Contains(found, "Plan of docs") {
		t.Fatalf("found = %q, err = %v", found, err)
	}
	// Undo ends the answer that works on the workspace.
	if undone := f.link(id, ""); undone.Workspace != nil || undone.State != chat.StateIdle {
		t.Fatalf("undone = %+v", undone)
	}
	if got, want := f.timeline(id), "linked DOCS by agent, unlinked DOCS by person"; got != want {
		t.Fatalf("timeline = %q", got)
	}
	if _, err := f.call(f.running(id), "read_item", `{"item":"docs-1"}`); !errors.Is(err, chat.ErrNotLinked) || !strings.Contains(err.Error(), "removed the link") {
		t.Fatalf("err = %v", err)
	}
}

func TestAChatTakesNoHostedWorkspace(t *testing.T) {
	f := newFixture(t)
	f.engine.hold = make(chan struct{})
	host := func() {
		shop := f.spaces["shop"]
		shop.Hosted = true
		f.spaces["shop"] = shop
	}
	before, id := f.create(), f.create()
	f.link(before, "shop")
	host()
	if _, err := f.service.Update(context.Background(), owner, id, chat.Change{WorkspaceID: text("shop")}); !errors.Is(err, chat.ErrHosted) {
		t.Fatalf("a person's link: err = %v", err)
	}
	token := f.running(id)
	if _, err := f.call(token, "link_workspace", `{"workspaceId":"shop"}`); !errors.Is(err, chat.ErrHosted) {
		t.Fatalf("the agent's link: err = %v", err)
	}
	if listed, err := f.call(token, "list_workspaces", ""); err != nil || !strings.Contains(listed, "DOCS") || strings.Contains(listed, "SHOP") {
		t.Fatalf("listed = %q, err = %v", listed, err)
	}
	if got := f.timeline(id); got != "" {
		t.Fatalf("timeline = %q", got)
	}

	// A link that the store still holds gives the chat nothing to read.
	if _, err := f.call(f.running(before), "search_items", `{"query":"x"}`); !errors.Is(err, chat.ErrNotLinked) {
		t.Fatalf("err = %v", err)
	}
	calls := f.engine.invocations()
	if turn := calls[len(calls)-1]; turn.Workspace != "" || !strings.Contains(turn.Brief, "no workspace yet") {
		t.Fatalf("turn = %+v", turn)
	}
	if moved := f.link(before, "docs"); moved.Workspace == nil || moved.Workspace.WorkspaceID != "docs" {
		t.Fatalf("link = %+v", moved.Workspace)
	}
}

func TestAPersonsFirstLinkLetsTheAnswerFinish(t *testing.T) {
	f := newFixture(t)
	f.engine.hold = make(chan struct{})
	id := f.create()
	token := f.running(id)
	if linked := f.link(id, "docs"); linked.State != chat.StateAnswering {
		t.Fatalf("chat = %+v", linked)
	}
	if _, err := f.call(token, "link_workspace", `{"workspaceId":"shop"}`); !errors.Is(err, chat.ErrLinked) {
		t.Fatalf("err = %v", err)
	}
	if moved := f.link(id, "shop"); moved.State != chat.StateIdle || moved.Workspace.WorkspaceID != "shop" {
		t.Fatalf("chat = %+v", moved)
	}
}

func TestATokenReachesItsOwnChatWhileItsTurnRuns(t *testing.T) {
	f := newFixture(t)
	f.engine.hold = make(chan struct{})
	one, two := f.create(), f.create()
	f.link(one, "docs")
	f.link(two, "shop")
	first, second := f.running(one), f.running(two)
	if first == "" || first == second {
		t.Fatal("two turns share a token")
	}
	if found, err := f.call(first, "search_items", `{"query":"x"}`); err != nil || !strings.Contains(found, "Plan of docs") || strings.Contains(found, "shop") {
		t.Fatalf("found = %q, err = %v", found, err)
	}
	if _, err := f.call(first, "read_item", `{"item":"shop-1"}`); !errors.Is(err, chat.ErrOtherWorkspace) {
		t.Fatalf("an item of another workspace: err = %v", err)
	}
	// No argument can name a chat or a workspace, so the token alone decides.
	for _, input := range []string{`{"query":"x","chatId":"` + two + `"}`, `{"query":"x","workspaceId":"shop"}`, `{"query":""}`, `{"query":7}`, `[]`, `{"query":"` + strings.Repeat("x", 201) + `"}`} {
		var invalid chat.InvalidError
		if _, err := f.call(first, "search_items", input); !errors.As(err, &invalid) {
			t.Errorf("%s: err = %v", input, err)
		}
	}
	for _, token := range []string{"", "x", first + "x"} {
		if _, err := f.call(token, "list_workspaces", ""); !errors.Is(err, chat.ErrToolToken) {
			t.Errorf("token %q: err = %v", token, err)
		}
	}
	if _, err := f.service.Stop(context.Background(), owner, one); err != nil {
		t.Fatal(err)
	}
	if _, err := f.call(first, "list_workspaces", ""); !errors.Is(err, chat.ErrToolToken) {
		t.Fatalf("the token outlives its turn: err = %v", err)
	}
	if _, err := f.call(second, "list_workspaces", ""); err != nil {
		t.Fatal(err)
	}
	if next := f.running(one); next == first {
		t.Fatal("a later turn has the same token")
	}
}

func TestAToolResultIsBoundedAndReadsTheReadme(t *testing.T) {
	f := newFixture(t)
	f.engine.hold = make(chan struct{})
	id := f.create()
	f.link(id, "docs")
	read, err := f.call(f.running(id), "read_item", `{"item":"docs-1"}`)
	if err != nil || len(read) > 49<<10 || !strings.Contains(read, "Text of README.md") || !strings.Contains(read, "cut this result") || strings.Contains(read, "\uFFFD") {
		t.Fatalf("%d bytes, err = %v", len(read), err)
	}
}

func TestTheListOfChatTools(t *testing.T) {
	names := []string{}
	for _, tool := range chat.Tools() {
		var schema struct {
			Type                 string
			AdditionalProperties *bool
		}
		if err := json.Unmarshal(tool.InputSchema, &schema); err != nil || schema.Type != "object" || schema.AdditionalProperties == nil || *schema.AdditionalProperties {
			t.Errorf("%s: schema = %s, err = %v", tool.Name, tool.InputSchema, err)
		}
		names = append(names, tool.Name)
	}
	if got, want := strings.Join(names, " "), "list_workspaces link_workspace search_items read_item search_wiki read_wiki_page create_request get_task"; got != want {
		t.Fatalf("tools = %q", got)
	}
}
