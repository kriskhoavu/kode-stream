package ai

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const (
	// ClaudeDesktopEntrypoint is what Claude Desktop writes in the transcripts of its conversations.
	ClaudeDesktopEntrypoint = "claude-desktop"
	// claudeHeadlessEntrypoint marks a conversation that a tool ran, not a person.
	claudeHeadlessEntrypoint = "sdk-cli"
)

// ClaudeSession is a Claude Code conversation that Kode Stream did not start.
type ClaudeSession struct {
	ID         string
	Title      string
	Directory  string
	Entrypoint string
	// ParentID is the session that this one was started from, when the list holds it.
	ParentID string
	// State is empty when no process holds the session.
	State    ClaudeSessionState
	Messages int
	// UpdatedAt is the time of the last line. The file's own time also moves when an app only opens the session.
	UpdatedAt time.Time
}

// ClaudeSessions reads the person's own Claude Code conversations from the CLI's files. It writes nothing there.
type ClaudeSessions struct {
	records SessionRecordRepository
	// own are the directories that Kode Stream runs its own conversations in.
	own []string
	// startsOf is when each of these processes started, as `ps` says it. A process that is gone has no entry.
	startsOf func(ctx context.Context, pids []int) map[int]string
	// desktop says what a session was started from, and which ones the person put away.
	desktop *desktopRecords
	chats   chatTranscripts
}

func NewClaudeSessions(records SessionRecordRepository, own ...string) *ClaudeSessions {
	return &ClaudeSessions{records: records, own: own, startsOf: processStarts, desktop: &desktopRecords{directory: claudeDesktopSessionsDir()}}
}

// LeaveOutChats names the transcripts of Kode Stream's chats. A chat on a checkout has its transcript among the person's.
func (c *ClaudeSessions) LeaveOutChats(transcripts func(context.Context) ([]string, error)) *ClaudeSessions {
	c.chats = transcripts
	return c
}

// List returns the sessions whose files changed last, the last active first.
func (c *ClaudeSessions) List(ctx context.Context) ([]ClaudeSession, error) {
	configDir, err := claudeConfigDir()
	if err != nil {
		return nil, err
	}
	desktop := c.desktop.sessions()
	listed, err := c.scan(ctx, configDir, desktop.archived)
	if err != nil {
		return nil, err
	}
	ids := make(map[string]bool, len(listed))
	for _, found := range listed {
		ids[found.session.ID] = true
	}
	running := c.running(ctx, configDir, ids)
	sessions := make([]ClaudeSession, 0, len(listed))
	for _, found := range listed {
		session := found.session
		process := running[session.ID]
		session.State = process.state
		if process.name != "" {
			session.Title = process.name
		}
		sessions = append(sessions, session)
	}
	sort.SliceStable(sessions, func(i, j int) bool { return sessions[i].UpdatedAt.After(sessions[j].UpdatedAt) })
	withParents(sessions, desktop.parents)
	return sessions, nil
}

// Page reads a part of a listed session, as ReadClaudeTranscriptPage does. It answers ErrNotFound for any other id: the
// path comes from the scan, never from the id.
func (c *ClaudeSessions) Page(ctx context.Context, id string, before, limit int) (ClaudeTranscriptPage, error) {
	configDir, err := claudeConfigDir()
	if err != nil {
		return ClaudeTranscriptPage{}, err
	}
	listed, err := c.scan(ctx, configDir, c.desktop.sessions().archived)
	if err != nil {
		return ClaudeTranscriptPage{}, err
	}
	for _, found := range listed {
		if found.session.ID == id {
			return ReadClaudeTranscriptPage(found.path, before, limit)
		}
	}
	return ClaudeTranscriptPage{}, ErrNotFound
}

type listedTranscript struct {
	session ClaudeSession
	path    string
}

// scan reads every project folder. When two folders hold a file with one id, the file that changed last is the session.
// It leaves out the sessions in archived, which the person put away in Claude Desktop.
func (c *ClaudeSessions) scan(ctx context.Context, configDir string, archived map[string]bool) ([]listedTranscript, error) {
	projects := filepath.Join(configDir, "projects")
	folders, err := os.ReadDir(projects)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	cutoff := time.Now().Add(-claudeTranscriptWindow)
	files := []transcriptFile{}
	for _, folder := range folders {
		if !folder.IsDir() {
			continue
		}
		// One folder that cannot be read hides its own sessions only.
		if recent, err := recentTranscripts(filepath.Join(projects, folder.Name()), cutoff); err == nil {
			files = append(files, recent...)
		}
	}
	newestFirst(files)
	known, err := claudeConversationsWithRecords(c.records, "")
	if err != nil {
		return nil, err
	}
	if err := c.chats.addTo(ctx, known); err != nil {
		return nil, err
	}
	own := withResolved(c.own)
	listed := []listedTranscript{}
	for _, file := range files {
		if len(listed) == claudeTranscriptMaxFiles {
			break
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		id := strings.TrimSuffix(filepath.Base(file.path), ".jsonl")
		if known[id] || archived[id] {
			continue
		}
		known[id] = true
		found, err := transcriptCache.scan(file.path, file.info, nil)
		if err != nil || found.summary.Messages == 0 || found.entrypoint == claudeHeadlessEntrypoint || insideAny(own, found.cwd) {
			continue
		}
		listed = append(listed, listedTranscript{path: file.path, session: ClaudeSession{
			ID: id, Title: found.summary.Topic, Directory: found.cwd, Entrypoint: found.entrypoint,
			Messages: found.summary.Messages, UpdatedAt: found.summary.LastActiveAt,
		}})
	}
	return listed, nil
}

// withResolved adds the real path of each directory, which is the one Claude Code records.
func withResolved(directories []string) []string {
	all := []string{}
	for _, directory := range directories {
		if directory == "" {
			continue
		}
		all = append(all, directory)
		if resolved, err := filepath.EvalSymlinks(directory); err == nil {
			all = append(all, resolved)
		}
	}
	return all
}

func insideAny(roots []string, directory string) bool {
	for _, candidate := range withResolved([]string{directory}) {
		for _, root := range roots {
			if inside, err := filepath.Rel(root, candidate); err == nil && filepath.IsLocal(inside) {
				return true
			}
		}
	}
	return false
}
