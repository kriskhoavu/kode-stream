package chat

import (
	"context"
	"os"
	"time"
)

// Actor is who changed a chat's link.
type Actor string

const (
	ActorPerson Actor = "person"
	ActorAgent  Actor = "agent"
)

// Link is the workspace a chat belongs to.
type Link struct {
	WorkspaceID string `json:"id"`
	Name        string `json:"name"`
	By          Actor  `json:"linkedBy"`
}

type TimelineKind string

const (
	TimelineLinked   TimelineKind = "linked"
	TimelineUnlinked TimelineKind = "unlinked"
	// TimelineTaskCreated is a request that the agent created, or a run that the person started here for the chat's card.
	// The harness holds the task.
	TimelineTaskCreated TimelineKind = "task_created"
)

// TimelineEvent is what happened to a chat between its messages. The page places it by its time.
type TimelineEvent struct {
	ID   int64        `json:"id"`
	Kind TimelineKind `json:"kind"`
	// Actor is empty when the workspace was removed from Kode Stream.
	Actor       Actor  `json:"actor,omitempty"`
	WorkspaceID string `json:"workspaceId,omitempty"`
	// WorkspaceName is empty for a workspace that was removed.
	WorkspaceName string `json:"workspaceName,omitempty"`
	// TaskID is set on TimelineTaskCreated only.
	TaskID string    `json:"taskId,omitempty"`
	At     time.Time `json:"at"`
}

// TaskAdded is a task that a chat created in its workspace.
type TaskAdded struct {
	Actor       Actor
	TaskID      string
	WorkspaceID string
	At          time.Time
}

// LinkChange sets a chat's link, or removes it when WorkspaceID is empty.
type LinkChange struct {
	WorkspaceID string
	Actor       Actor
	At          time.Time
}

// Workspace is what a chat knows of a workspace.
type Workspace struct {
	ID   string
	Name string
	// Hosted says that the server owns the checkout. No chat links or reads such a workspace.
	Hosted  bool
	Path    string
	Branch  string
	Sources []string
	// Guides are the files at the root that tell an agent how to work there. Only Get fills them.
	Guides []string
}

type Workspaces interface {
	List(ctx context.Context) ([]Workspace, error)
	Get(ctx context.Context, id string) (Workspace, bool, error)
}

// Change is what a person changes on a chat. A nil field stays as it is.
type Change struct {
	Title *string
	// WorkspaceID links the chat, and an empty one removes the link.
	WorkspaceID *string
}

// Update checks the whole change before it applies any of it.
func (s *Service) Update(ctx context.Context, owner, id string, change Change) (Chat, error) {
	title := ""
	if change.Title != nil {
		if title = titleFrom(*change.Title); title == "" {
			return Chat{}, InvalidError{"a chat needs a title"}
		}
	}
	if change.WorkspaceID != nil {
		if _, err := s.link(ctx, owner, id, *change.WorkspaceID, ActorPerson); err != nil {
			return Chat{}, err
		}
	}
	if change.Title != nil {
		if err := s.repository.Rename(ctx, owner, id, title); err != nil {
			return Chat{}, err
		}
	}
	return s.Get(ctx, owner, id)
}

// link changes the chat's link and tells the running turn. A turn that reads a workspace which is no longer the chat's
// ends here.
func (s *Service) link(ctx context.Context, owner, id, workspaceID string, actor Actor) (Workspace, error) {
	var workspace Workspace
	if workspaceID != "" {
		found := false
		var err error
		if workspace, found, err = s.workspaces.Get(ctx, workspaceID); err != nil {
			return Workspace{}, err
		} else if !found {
			return Workspace{}, InvalidError{"no workspace has the id " + workspaceID}
		} else if workspace.Hosted {
			return Workspace{}, ErrHosted
		}
	}
	turn, stale, err := s.applyLink(ctx, owner, id, workspace, actor)
	if err != nil || turn == nil || !stale {
		return workspace, err
	}
	turn.cancel(errStopped)
	select {
	case <-turn.free:
		return workspace, nil
	case <-ctx.Done():
		return workspace, ctx.Err()
	}
}

// applyLink returns the running turn, and whether it works on a workspace that the chat left.
func (s *Service) applyLink(ctx context.Context, owner, id string, workspace Workspace, actor Actor) (*liveTurn, bool, error) {
	// A turn that starts now reads the link before this change or after it, never in between.
	s.linking.Lock()
	defer s.linking.Unlock()
	event, before, err := s.repository.Link(ctx, owner, id, LinkChange{WorkspaceID: workspace.ID, Actor: actor, At: s.now().UTC()})
	if err != nil || event == nil {
		return nil, false, err
	}
	if before != "" {
		// The chat left its card with the workspace.
		s.dropRecord(id)
	}
	s.mu.Lock()
	turn := s.turns[id]
	s.mu.Unlock()
	if turn == nil || !turn.linkRead {
		return nil, false, nil
	}
	if event.WorkspaceName = workspace.Name; event.WorkspaceName == "" {
		if left, found, err := s.workspaces.Get(ctx, event.WorkspaceID); err == nil && found {
			event.WorkspaceName = left.Name
		}
	}
	live := Event{Type: EventLink, Link: event, At: &event.At}
	if chat, err := s.Get(ctx, owner, id); err == nil {
		live.Chat = &chat
	}
	turn.append(live)
	return turn, before != "", nil
}

// Timeline lists what happened to a chat, the oldest first.
func (s *Service) Timeline(ctx context.Context, owner, id string) ([]TimelineEvent, error) {
	events, err := s.repository.Timeline(ctx, owner, id)
	if err != nil {
		return nil, err
	}
	known, err := s.knownWorkspaces(ctx)
	if err != nil {
		return nil, err
	}
	for i := range events {
		events[i].WorkspaceName = known[events[i].WorkspaceID].Name
	}
	return events, nil
}

func (s *Service) knownWorkspaces(ctx context.Context) (map[string]Workspace, error) {
	workspaces, err := s.workspaces.List(ctx)
	if err != nil {
		return nil, err
	}
	known := make(map[string]Workspace, len(workspaces))
	for _, workspace := range workspaces {
		known[workspace.ID] = workspace
	}
	return known, nil
}

// withLink names the chat's workspace. A workspace that Kode Stream no longer has is no link, and a hosted one is none.
func withLink(chat Chat, known map[string]Workspace) Chat {
	if chat.Workspace == nil {
		return chat
	}
	workspace, found := known[chat.Workspace.WorkspaceID]
	if !found || workspace.Hosted {
		chat.Workspace = nil
		return chat
	}
	link := *chat.Workspace
	link.Name = workspace.Name
	chat.Workspace = &link
	return chat
}

// linkedWorkspace is the workspace of a chat, or false without one.
func (s *Service) linkedWorkspace(ctx context.Context, chat Chat) (Workspace, bool, error) {
	if chat.Workspace == nil {
		return Workspace{}, false, nil
	}
	workspace, found, err := s.workspaces.Get(ctx, chat.Workspace.WorkspaceID)
	if err != nil || !found || workspace.Hosted {
		return Workspace{}, false, err
	}
	return workspace, true, nil
}

// linkRemoved says that the chat has no workspace because the person removed the last one.
func (s *Service) linkRemoved(ctx context.Context, chat Chat) (bool, error) {
	if chat.Workspace != nil {
		return false, nil
	}
	events, err := s.repository.Timeline(ctx, chat.Owner, chat.ID)
	if err != nil {
		return false, err
	}
	removed := false
	for _, event := range events {
		switch event.Kind {
		case TimelineLinked:
			removed = false
		case TimelineUnlinked:
			removed = event.Actor == ActorPerson
		}
	}
	return removed, nil
}

func isDirectory(path string) bool {
	info, err := os.Stat(path)
	return path != "" && err == nil && info.IsDir()
}
