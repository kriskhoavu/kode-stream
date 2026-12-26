package ai

import (
	"path"
	"strings"
	"time"

	"kode-stream/internal/common/models"
)

const (
	// ChatIntent marks the session record of a chat. Such a record has no terminal.
	ChatIntent       = "chat"
	chatRecordPrefix = "chat-"
)

// ChatSession is a chat that belongs to a card, as the lists of sessions show it.
type ChatSession struct {
	ChatID      string
	WorkspaceID string
	// ItemKey is the key of the card.
	ItemKey string
	// State is StateRunning while the chat answers, and how its last turn ended otherwise.
	State string
}

func isChatRecord(id string) bool { return strings.HasPrefix(id, chatRecordPrefix) }

// KeepChatSession writes the session record of a chat. A turn that starts reads the checkout: the record starts again on
// a branch that the chat did not work on before. The end of a turn changes the state alone.
func (s *Service) KeepChatSession(session ChatSession) error {
	if s.records == nil || s.launch == nil || s.launch.registry == nil {
		return nil
	}
	now := s.sessionNow()
	if session.State != StateRunning {
		return s.changeChatRecord(session.ChatID, func(record *SessionRecord, found bool) bool {
			record.State, record.EndedAt, record.LastKnownAt = session.State, now, now
			return found
		})
	}
	workspace, found, err := s.launch.registry.Get(session.WorkspaceID)
	if err != nil || !found {
		return err
	}
	branch, commit, err := s.validateSessionBranch(workspace, "", "")
	if err != nil {
		return err
	}
	plan, err := s.planOfKey(workspace.ID, branch, commit, session.ItemKey)
	if err != nil {
		return err
	}
	return s.changeChatRecord(session.ChatID, func(record *SessionRecord, found bool) bool {
		if !found || record.WorkspaceID != workspace.ID || record.RequestedBranch != branch {
			*record = SessionRecord{ID: record.ID, WorkspaceID: workspace.ID, Provider: "claude", Intent: ChatIntent, RequestedBranch: branch, ObservedCommit: commit, StartedAt: now}
		}
		record.PlanRef, record.State, record.EndedAt, record.LastKnownAt = plan, StateRunning, time.Time{}, now
		return true
	})
}

func (s *Service) changeChatRecord(chatID string, change func(record *SessionRecord, found bool) bool) error {
	s.sessionRecordMu.Lock()
	defer s.sessionRecordMu.Unlock()
	id := chatRecordPrefix + chatID
	record, found, err := s.records.Get(id)
	if err != nil {
		return err
	}
	record.ID = id
	if !change(&record, found) {
		return nil
	}
	_, err = s.records.Upsert(record)
	return err
}

// DropChatSession removes the session record of a chat that was deleted or left its card.
func (s *Service) DropChatSession(chatID string) error {
	if s.records == nil {
		return nil
	}
	s.sessionRecordMu.Lock()
	defer s.sessionRecordMu.Unlock()
	_, err := s.records.Delete(chatRecordPrefix + chatID)
	return err
}

// planOfKey finds the card of a key on the checkout. A key without a plan there has no reference.
func (s *Service) planOfKey(workspaceID, branch, commit, key string) (*SessionPlanRef, error) {
	if s.launch.index == nil {
		return nil, nil
	}
	items, err := s.launch.index.BranchItems(workspaceID, branch)
	if err != nil {
		return nil, err
	}
	for _, item := range items {
		if itemKey(item) == key {
			return &SessionPlanRef{ItemID: item.ID, ItemPath: item.ItemPath, Identifier: item.Identifier, BranchKey: branch, ObservedCommit: commit}, nil
		}
	}
	return nil, nil
}

// itemKey is what a card is called: its identifier, or the name of its folder.
func itemKey(item models.ItemSummary) string {
	if key := strings.TrimSpace(item.Identifier); key != "" {
		return key
	}
	return path.Base(strings.Trim(item.ItemPath, "/"))
}

// LiveTerminalOf returns the id of the live embedded session that holds a Claude conversation, or nothing.
func (s *Service) LiveTerminalOf(conversation string) string {
	if s.embedded == nil || conversation == "" {
		return ""
	}
	for _, session := range s.embedded.List() {
		if held, ok := claudeConversationOf(session.ID); ok && held == conversation && (session.State == StateStarting || session.State == StateRunning) {
			return session.ID
		}
	}
	return ""
}

// ChatTerminal is a chat's conversation that a person takes on in a terminal.
type ChatTerminal struct {
	Conversation string
	WorkspaceID  string
	ItemKey      string
	// Dir is where the conversation runs. Claude Code finds a conversation only from there.
	Dir string
}

// OpenChatTerminal resumes a chat's conversation in an embedded terminal, as Continue here does for a person's own. It
// returns the id of the session.
func (s *Service) OpenChatTerminal(chat ChatTerminal) (string, error) {
	if s.embedded == nil || s.launch == nil || s.launch.registry == nil {
		return "", launchError("launch_failed", "embedded AI sessions are unavailable")
	}
	s.embeddedLaunchMu.Lock()
	defer s.embeddedLaunchMu.Unlock()
	workspace, found, err := s.launch.registry.Get(chat.WorkspaceID)
	if err != nil {
		return "", launchErrorWith("launch_failed", err)
	}
	if !found {
		return "", launchError("workspace_not_found", "workspace not found")
	}
	branch, commit, err := s.validateSessionBranch(workspace, "", "")
	if err != nil {
		return "", err
	}
	var plan *SessionPlanRef
	if chat.ItemKey != "" {
		if plan, err = s.planOfKey(workspace.ID, branch, commit, chat.ItemKey); err != nil {
			return "", launchErrorWith("launch_failed", err)
		}
	}
	request := StartRequest{ItemIdentifier: chat.ItemKey, Dir: chat.Dir}
	if plan != nil {
		request.ItemID = plan.ItemID
	}
	result, err := s.startResumedClaude(chat.Conversation, SessionRecord{WorkspaceID: workspace.ID, PlanRef: plan, RequestedBranch: branch, ObservedCommit: commit}, request)
	return result.Session.ID, err
}

// CardPrompt is what a chat needs to start from a card.
type CardPrompt struct {
	WorkspaceID string `json:"workspaceId"`
	ItemKey     string `json:"itemKey"`
	// Title names the chat by its card. Without it the chat would be named by the first line of the prompt.
	Title  string `json:"title"`
	Prompt string `json:"prompt"`
}

// CardPrompt returns the text that a terminal of the same input would get as its prompt. It refuses what a terminal
// would refuse, so a chat never starts on a card that is not on the checkout.
func (s *Service) CardPrompt(itemID string, input EmbeddedInput) (CardPrompt, error) {
	if s.launch == nil || s.launch.registry == nil || s.launch.index == nil {
		return CardPrompt{}, launchError("launch_failed", "AI sessions are unavailable")
	}
	item, workspace, err := s.embeddedTarget(itemID, input.ExpectedWorkspaceID)
	if err != nil {
		return CardPrompt{}, err
	}
	requestedBranch, observedCommit, err := embeddedRevision(item, input)
	if err != nil {
		return CardPrompt{}, err
	}
	if _, _, err := s.validateSessionBranch(workspace, requestedBranch, observedCommit); err != nil {
		return CardPrompt{}, err
	}
	mode := strings.TrimSpace(input.ContextMode)
	if err := checkEmbeddedContext(mode, item, workspace); err != nil {
		return CardPrompt{}, err
	}
	provider, _, err := s.embeddedProvider(strings.TrimSpace(input.Provider))
	if err != nil {
		return CardPrompt{}, err
	}
	prompt, _, err := s.composePrompt(input.Provider, itemID, input.ContextMode, input.PresetID, input.PromptDraft, input.CustomPrompt, input.SelectedSkills, input.SelectedAgents)
	if err != nil {
		return CardPrompt{}, err
	}
	key := itemKey(item.ItemSummary)
	title := strings.TrimSpace(key + " · " + strings.TrimSpace(item.Title))
	return CardPrompt{WorkspaceID: workspace.ID, ItemKey: key, Title: strings.TrimSuffix(title, " ·"), Prompt: promptText(mode, provider.Args, embeddedValues(workspace, item, mode, prompt))}, nil
}

// promptText is the text among the arguments that a session starts with. The other arguments are the CLI's options.
func promptText(mode string, args []string, values map[string]string) string {
	if mode == "workspace_only" {
		return strings.TrimSpace(values["prompt"])
	}
	texts := []string{}
	for _, arg := range args {
		if strings.Contains(arg, "{") {
			texts = append(texts, expand(arg, values))
		}
	}
	if !containsPlaceholder(args, "{prompt}") {
		texts = append(texts, values["prompt"])
	}
	return strings.TrimSpace(strings.Join(texts, "\n\n"))
}
