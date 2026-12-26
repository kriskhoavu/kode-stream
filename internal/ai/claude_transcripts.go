package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"kode-stream/internal/common/environ"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"

	"github.com/google/uuid"

	"kode-stream/internal/common/models"
)

// Transcripts hold prompts and output, so these readers read on request and store nothing.

const (
	claudeTranscriptWindow   = 14 * 24 * time.Hour
	claudeTranscriptMaxFiles = 50
	claudeTranscriptMaxLine  = 16 << 20
	claudeTurnMaxText        = 4000
	ClaudeTranscriptMaxTail  = 50
)

var ErrClaudeTranscriptsUnavailable = errors.New("claude transcripts are read only on a server nobody signs in to")

type ClaudeTranscript struct {
	SessionID    string    `json:"sessionId"`
	Branch       string    `json:"branch,omitempty"`
	StartedAt    time.Time `json:"startedAt"`
	LastActiveAt time.Time `json:"lastActiveAt"`
	Messages     int       `json:"messages"`
	// Topic says what the conversation is about: the title Claude Code gave it, else its first prompt.
	Topic   string   `json:"topic,omitempty"`
	ItemIDs []string `json:"itemIds"`
}

type ClaudeTurn struct {
	Role string    `json:"role"`
	Text string    `json:"text"`
	At   time.Time `json:"at,omitempty"`
}

type claudeTranscriptLine struct {
	Type        string    `json:"type"`
	SessionID   string    `json:"sessionId"`
	Cwd         string    `json:"cwd"`
	GitBranch   string    `json:"gitBranch"`
	Timestamp   time.Time `json:"timestamp"`
	IsSidechain bool      `json:"isSidechain"`
	IsMeta      bool      `json:"isMeta"`
	CustomTitle string    `json:"customTitle"`
	AITitle     string    `json:"aiTitle"`
	Summary     string    `json:"summary"`
	Entrypoint  string    `json:"entrypoint"`
	Message     *struct {
		Role    string          `json:"role"`
		Content json.RawMessage `json:"content"`
	} `json:"message"`
}

type claudeTranscriptScan struct {
	size     int64
	modified time.Time
	summary  ClaudeTranscript
	cwd      string
	needles  string
	title    string
	prompt   string
	// entrypoint is the app that ran the conversation: the first one a person used, else the headless one.
	entrypoint string
	// mentions counts, per needle, the lines that name it.
	mentions map[string]int
}

func claudeConfigDir() (string, error) {
	if dir := strings.TrimSpace(environ.Get("CLAUDE_CONFIG_DIR")); dir != "" {
		return dir, nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".claude"), nil
}

// Claude Code replaces every rune that is not an ASCII letter or digit with '-'.
func claudeProjectDirName(path string) string {
	var name strings.Builder
	for _, r := range path {
		if r < unicode.MaxASCII && (unicode.IsLetter(r) || unicode.IsDigit(r)) {
			name.WriteRune(r)
			continue
		}
		name.WriteByte('-')
	}
	return name.String()
}

func ClaudeTranscriptPath(workingDir, sessionID string) (string, error) {
	configDir, err := claudeConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(configDir, "projects", claudeProjectDirName(workingDir), sessionID+".jsonl"), nil
}

func (s *Service) claudeProject(workspaceID string) (models.WorkspaceConfig, string, error) {
	if !s.readsHome {
		return models.WorkspaceConfig{}, "", ErrClaudeTranscriptsUnavailable
	}
	if s.launch == nil || s.launch.registry == nil {
		return models.WorkspaceConfig{}, "", ErrClaudeTranscriptsUnavailable
	}
	workspace, found, err := s.launch.registry.Get(strings.TrimSpace(workspaceID))
	if err != nil {
		return models.WorkspaceConfig{}, "", err
	}
	if !found {
		return models.WorkspaceConfig{}, "", ErrNotFound
	}
	configDir, err := claudeConfigDir()
	if err != nil {
		return models.WorkspaceConfig{}, "", err
	}
	return workspace, filepath.Join(configDir, "projects", claudeProjectDirName(workspace.Path)), nil
}

func (s *Service) ClaudeTranscripts(workspaceID, branch string) ([]ClaudeTranscript, error) {
	workspace, projectDir, err := s.claudeProject(workspaceID)
	if err != nil {
		return nil, err
	}
	candidates, err := recentTranscripts(projectDir, time.Now().Add(-claudeTranscriptWindow))
	if err != nil {
		return nil, err
	}
	newestFirst(candidates)
	if len(candidates) > claudeTranscriptMaxFiles {
		candidates = candidates[:claudeTranscriptMaxFiles]
	}
	known, err := claudeConversationsWithRecords(s.records, workspace.ID)
	if err != nil {
		return nil, err
	}
	if err := s.chats.addTo(context.Background(), known); err != nil {
		return nil, err
	}
	items := []models.ItemSummary{}
	if s.launch.index != nil {
		if items, err = s.launch.index.BranchItems(workspace.ID, strings.TrimSpace(branch)); err != nil {
			return nil, err
		}
	}
	needles := transcriptNeedles(items)
	transcripts := []ClaudeTranscript{}
	for _, candidate := range candidates {
		scan, err := transcriptCache.scan(candidate.path, candidate.info, needles)
		if err != nil || !sameDirectory(scan.cwd, workspace.Path) || known[scan.summary.SessionID] || scan.summary.Messages == 0 {
			continue
		}
		summary := scan.summary
		summary.ItemIDs = matchedItemIDs(items, scan.mentions)
		transcripts = append(transcripts, summary)
	}
	return transcripts, nil
}

type transcriptFile struct {
	path string
	info os.FileInfo
}

// recentTranscripts lists the conversations of one project folder that changed since cutoff.
func recentTranscripts(projectDir string, cutoff time.Time) ([]transcriptFile, error) {
	entries, err := os.ReadDir(projectDir)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	files := []transcriptFile{}
	for _, entry := range entries {
		id, ok := strings.CutSuffix(entry.Name(), ".jsonl")
		if !ok || !entry.Type().IsRegular() || uuid.Validate(id) != nil {
			continue
		}
		info, err := entry.Info()
		if err != nil || info.ModTime().Before(cutoff) {
			continue
		}
		files = append(files, transcriptFile{path: filepath.Join(projectDir, entry.Name()), info: info})
	}
	return files, nil
}

func newestFirst(files []transcriptFile) {
	sort.SliceStable(files, func(i, j int) bool { return files[i].info.ModTime().After(files[j].info.ModTime()) })
}

func (s *Service) ClaudeTranscriptTail(workspaceID, sessionID string, limit int) ([]ClaudeTurn, error) {
	path, err := s.claudeTranscriptPath(workspaceID, sessionID)
	if err != nil {
		return nil, err
	}
	return ReadClaudeTranscriptTail(path, limit)
}

// Claude Code creates the file on its first turn, so a missing file reads as no turns.
func ReadClaudeTranscriptTail(path string, limit int) ([]ClaudeTurn, error) {
	if limit <= 0 || limit > ClaudeTranscriptMaxTail {
		limit = ClaudeTranscriptMaxTail
	}
	turns := []ClaudeTurn{}
	err := readTranscriptLines(path, func(line claudeTranscriptLine, _ []byte) {
		if turn, ok := transcriptTurn(line); ok {
			turns = append(turns, turn)
			if len(turns) > limit {
				turns = turns[1:]
			}
		}
	})
	if errors.Is(err, os.ErrNotExist) {
		return turns, nil
	}
	if err != nil {
		return nil, err
	}
	return turns, nil
}

func (s *Service) claudeTranscriptPath(workspaceID, sessionID string) (string, error) {
	workspace, projectDir, err := s.claudeProject(workspaceID)
	if err != nil {
		return "", err
	}
	sessionID = strings.TrimSpace(sessionID)
	if uuid.Validate(sessionID) != nil {
		return "", launchError("invalid_claude_session", "Claude session ID must be a UUID")
	}
	path := filepath.Join(projectDir, sessionID+".jsonl")
	info, err := os.Stat(path)
	if errors.Is(err, os.ErrNotExist) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	scan, err := transcriptCache.scan(path, info, nil)
	if err != nil {
		return "", err
	}
	if !sameDirectory(scan.cwd, workspace.Path) {
		return "", ErrNotFound
	}
	return path, nil
}

// chatTranscripts lists the transcripts of Kode Stream's chats. Nil lists none.
type chatTranscripts func(context.Context) ([]string, error)

func (c chatTranscripts) addTo(ctx context.Context, known map[string]bool) error {
	if c == nil {
		return nil
	}
	paths, err := c(ctx)
	if err != nil {
		return err
	}
	for _, path := range paths {
		known[strings.TrimSuffix(filepath.Base(path), ".jsonl")] = true
	}
	return nil
}

// A Claude session record ID is embedded-<conversation>[-<suffix>].
// An empty workspaceID reads the records of every workspace.
func claudeConversationsWithRecords(repository SessionRecordRepository, workspaceID string) (map[string]bool, error) {
	known := map[string]bool{}
	if repository == nil {
		return known, nil
	}
	records, err := repository.List(workspaceID, "")
	if err != nil {
		return nil, err
	}
	for _, record := range records {
		if conversation, ok := claudeConversationOf(record.ID); ok {
			known[conversation] = true
		}
	}
	return known, nil
}

func claudeConversationOf(recordID string) (string, bool) {
	rest, ok := strings.CutPrefix(recordID, "embedded-")
	if !ok || len(rest) < 36 {
		return "", false
	}
	conversation := rest[:36]
	if uuid.Validate(conversation) != nil || (len(rest) > 36 && rest[36] != '-') {
		return "", false
	}
	return conversation, true
}

func transcriptTurn(line claudeTranscriptLine) (ClaudeTurn, bool) {
	if (line.Type != "user" && line.Type != "assistant") || line.IsSidechain || line.IsMeta || line.Message == nil {
		return ClaudeTurn{}, false
	}
	text := strings.TrimSpace(transcriptText(line.Message.Content))
	if text == "" || strings.HasPrefix(text, "<") {
		return ClaudeTurn{}, false
	}
	if runes := []rune(text); len(runes) > claudeTurnMaxText {
		text = string(runes[:claudeTurnMaxText]) + "…"
	}
	return ClaudeTurn{Role: line.Type, Text: text, At: line.Timestamp}, true
}

func transcriptText(content json.RawMessage) string {
	var plain string
	if json.Unmarshal(content, &plain) == nil {
		return plain
	}
	var blocks []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	if json.Unmarshal(content, &blocks) != nil {
		return ""
	}
	parts := []string{}
	for _, block := range blocks {
		if block.Type == "text" && strings.TrimSpace(block.Text) != "" {
			parts = append(parts, block.Text)
		}
	}
	return strings.Join(parts, "\n\n")
}

// Claude Code attaches context, such as the git status, inside these tags. A plan it lists is not one the person names.
var attachedContext = regexp.MustCompile(`(?s)<system-reminder>.*?</system-reminder>`)

// Tool output is left out: a search result that lists a plan's files says nothing about the work. So is the context
// Claude Code attaches to a person's message.
func authoredText(line claudeTranscriptLine) []byte {
	return attachedContext.ReplaceAll(writtenText(line), nil)
}

func writtenText(line claudeTranscriptLine) []byte {
	if (line.Type != "user" && line.Type != "assistant") || line.IsMeta || line.Message == nil {
		return nil
	}
	var plain string
	if json.Unmarshal(line.Message.Content, &plain) == nil {
		if line.Type == "user" {
			return []byte(plain)
		}
		return nil
	}
	var blocks []struct {
		Type  string          `json:"type"`
		Text  string          `json:"text"`
		Input json.RawMessage `json:"input"`
	}
	if json.Unmarshal(line.Message.Content, &blocks) != nil {
		return nil
	}
	var text bytes.Buffer
	for _, block := range blocks {
		switch {
		case block.Type == "text":
			text.WriteString(block.Text)
		case block.Type == "tool_use" && line.Type == "assistant":
			text.Write(block.Input)
		default:
			continue
		}
		text.WriteByte('\n')
	}
	return text.Bytes()
}

func sameDirectory(a, b string) bool {
	if a == "" || b == "" {
		return false
	}
	if filepath.Clean(a) == filepath.Clean(b) {
		return true
	}
	resolvedA, errA := filepath.EvalSymlinks(a)
	resolvedB, errB := filepath.EvalSymlinks(b)
	return errA == nil && errB == nil && resolvedA == resolvedB
}

const transcriptTopicLimit = 160

// firstPromptLine is the first line the person wrote that is not a command or attached markup, cut to a short topic.
func firstPromptLine(authored []byte) string {
	for _, line := range strings.Split(string(authored), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "<") || strings.HasPrefix(line, "/") || strings.HasPrefix(line, "[Image") {
			continue
		}
		return shortTopic(line)
	}
	return ""
}

func shortTopic(text string) string {
	text = strings.Join(strings.Fields(text), " ")
	runes := []rune(text)
	if len(runes) <= transcriptTopicLimit {
		return text
	}
	return strings.TrimSpace(string(runes[:transcriptTopicLimit-1])) + "…"
}
