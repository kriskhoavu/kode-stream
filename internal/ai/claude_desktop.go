package ai

import (
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// desktopSession is what Kode Stream reads of Claude Desktop's record of one of its sessions.
type desktopSession struct {
	// ID is Claude Desktop's own id of the session. A session names its parent by this id.
	ID string `json:"sessionId"`
	// Conversation is the Claude Code session that holds the text.
	Conversation string `json:"cliSessionId"`
	// Archived is set when the person put the session away. Claude Desktop then shows it no more.
	Archived    bool `json:"isArchived"`
	SpawnedFrom *struct {
		ID string `json:"sessionId"`
	} `json:"spawnedFrom"`
}

// desktopSessions is what Claude Desktop's records say about the conversations of Claude Code, by their ids.
type desktopSessions struct {
	// parents names the conversation that a conversation was started from.
	parents map[string]string
	// archived holds the conversations that the person put away.
	archived map[string]bool
}

// claudeDesktopSessionsDir is where Claude Desktop keeps one record for each of its sessions, or empty when the
// machine has no place for an app's files.
func claudeDesktopSessionsDir() string {
	config, err := os.UserConfigDir()
	if err != nil {
		return ""
	}
	return filepath.Join(config, "Claude", "claude-code-sessions")
}

// readDesktopSessions reads Claude Desktop's records. Claude Desktop writes them for itself and documents none of them,
// so a folder or a field that is missing says nothing: every session is then listed, and the sessions stand side by
// side.
func readDesktopSessions(directory string) desktopSessions {
	parents, archived := map[string]string{}, map[string]bool{}
	if directory == "" {
		return desktopSessions{parents: parents, archived: archived}
	}
	conversations, spawnedFrom := map[string]string{}, map[string]string{}
	_ = filepath.WalkDir(directory, func(path string, entry fs.DirEntry, err error) error {
		// A folder that cannot be read hides its own records only.
		if err != nil || entry.IsDir() || !strings.HasPrefix(entry.Name(), "local_") || !strings.HasSuffix(entry.Name(), ".json") {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return nil
		}
		record, ok := desktopRecords.read(path, info)
		if !ok || record.ID == "" || record.Conversation == "" {
			return nil
		}
		conversations[record.ID] = record.Conversation
		if record.Archived {
			archived[record.Conversation] = true
		}
		if record.SpawnedFrom != nil && record.SpawnedFrom.ID != "" {
			spawnedFrom[record.Conversation] = record.SpawnedFrom.ID
		}
		return nil
	})
	for conversation, parent := range spawnedFrom {
		if of := conversations[parent]; of != "" && of != conversation {
			parents[conversation] = of
		}
	}
	return desktopSessions{parents: parents, archived: archived}
}

// desktopRecords keeps what a record said until its file changes. A record holds far more than the four fields read.
var desktopRecords = &desktopRecordCache{entries: map[string]desktopRecordEntry{}}

type desktopRecordCache struct {
	mu      sync.Mutex
	entries map[string]desktopRecordEntry
}

type desktopRecordEntry struct {
	modified time.Time
	size     int64
	record   desktopSession
	ok       bool
}

func (c *desktopRecordCache) read(path string, info fs.FileInfo) (desktopSession, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if held, has := c.entries[path]; has && held.modified.Equal(info.ModTime()) && held.size == info.Size() {
		return held.record, held.ok
	}
	entry := desktopRecordEntry{modified: info.ModTime(), size: info.Size()}
	if data, err := os.ReadFile(path); err == nil {
		entry.ok = json.Unmarshal(data, &entry.record) == nil
	}
	c.entries[path] = entry
	return entry.record, entry.ok
}

// withParents gives each session the session it was started from, when the list holds that one. A chain that comes back
// to its start gives no parent.
func withParents(sessions []ClaudeSession, parents map[string]string) {
	listed := make(map[string]bool, len(sessions))
	for _, session := range sessions {
		listed[session.ID] = true
	}
	for i := range sessions {
		parent := parents[sessions[i].ID]
		if !listed[parent] {
			continue
		}
		loops := false
		for at, steps := parent, 0; at != "" && steps <= len(parents); at, steps = parents[at], steps+1 {
			if at == sessions[i].ID {
				loops = true
				break
			}
		}
		if !loops {
			sessions[i].ParentID = parent
		}
	}
}
