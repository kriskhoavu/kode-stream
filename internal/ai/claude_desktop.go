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
	Archived bool `json:"isArchived"`
	// Prior holds the conversations that the session left, as when the person rewound it: the session then goes on in a
	// copy, and Claude Desktop still shows one session.
	Prior       conversationIDs `json:"priorCliSessionIds"`
	SpawnedFrom *struct {
		ID string `json:"sessionId"`
	} `json:"spawnedFrom"`
}

// conversationIDs reads a list of ids. Claude Desktop documents no record, so a value of another kind gives no id and
// leaves the rest of the record as it is.
type conversationIDs []string

func (c *conversationIDs) UnmarshalJSON(data []byte) error {
	var ids []string
	if json.Unmarshal(data, &ids) == nil {
		*c = ids
	}
	return nil
}

// desktopSessions is what Claude Desktop's records say about the conversations of Claude Code, by their ids.
type desktopSessions struct {
	// parents names the conversation that a conversation was started from.
	parents map[string]string
	// hidden holds the conversations that Claude Desktop shows no more: those of a session that the person put away, and
	// those that a session left for another conversation.
	hidden map[string]bool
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

// desktopRecords reads Claude Desktop's records, and keeps what a record said until its file changes. A record holds far
// more than the five fields read.
type desktopRecords struct {
	// directory is empty when the machine has no such place.
	directory string

	mu sync.Mutex
	// held is replaced whole and never changed, so a reader needs the lock only to take it.
	held map[string]desktopRecord
}

type desktopRecord struct {
	modified time.Time
	size     int64
	session  desktopSession
}

// sessions reads the records. Claude Desktop writes them for itself and documents none of them, so a folder or a field
// that is missing says nothing: every session is then listed, and the sessions stand side by side.
func (d *desktopRecords) sessions() desktopSessions {
	found := desktopSessions{parents: map[string]string{}, hidden: map[string]bool{}}
	conversations, spawnedFrom := map[string]string{}, map[string]string{}
	current, left := map[string]bool{}, map[string]bool{}
	for _, record := range d.read() {
		session := record.session
		if session.ID == "" || session.Conversation == "" {
			continue
		}
		conversations[session.ID] = session.Conversation
		current[session.Conversation] = true
		if session.Archived {
			found.hidden[session.Conversation] = true
		}
		for _, prior := range session.Prior {
			left[prior] = true
		}
		if session.SpawnedFrom != nil && session.SpawnedFrom.ID != "" {
			spawnedFrom[session.Conversation] = session.SpawnedFrom.ID
		}
	}
	// A conversation that one session left and another session holds now is still that session's.
	for prior := range left {
		if !current[prior] {
			found.hidden[prior] = true
		}
	}
	for conversation, parent := range spawnedFrom {
		if of := conversations[parent]; of != "" && of != conversation {
			found.parents[conversation] = of
		}
	}
	return found
}

// read returns the records by their paths. It opens only the files that changed, and forgets the files that are gone.
func (d *desktopRecords) read() map[string]desktopRecord {
	records := map[string]desktopRecord{}
	if d.directory == "" {
		return records
	}
	d.mu.Lock()
	held := d.held
	d.mu.Unlock()
	_ = filepath.WalkDir(d.directory, func(path string, entry fs.DirEntry, err error) error {
		// A folder that cannot be read hides its own records only.
		if err != nil || entry.IsDir() || !strings.HasPrefix(entry.Name(), "local_") || !strings.HasSuffix(entry.Name(), ".json") {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return nil
		}
		record, known := held[path]
		if !known || !record.modified.Equal(info.ModTime()) || record.size != info.Size() {
			record = desktopRecord{modified: info.ModTime(), size: info.Size(), session: readDesktopSession(path)}
		}
		records[path] = record
		return nil
	})
	d.mu.Lock()
	d.held = records
	d.mu.Unlock()
	return records
}

// readDesktopSession is empty for a file that cannot be read.
func readDesktopSession(path string) desktopSession {
	data, err := os.ReadFile(path)
	if err != nil {
		return desktopSession{}
	}
	var session desktopSession
	if json.Unmarshal(data, &session) != nil {
		return desktopSession{}
	}
	return session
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
