package ai

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

// ClaudeSessionState says what the process that holds a Claude session does.
type ClaudeSessionState string

const (
	// ClaudeSessionWorking is a process in the middle of a turn.
	ClaudeSessionWorking ClaudeSessionState = "working"
	// ClaudeSessionOpen is a process that waits for the person.
	ClaudeSessionOpen ClaudeSessionState = "open"
)

const processStartTimeout = 2 * time.Second

// runningClaude is what the registry says about a session that runs.
type runningClaude struct {
	state ClaudeSessionState
	// name is a title that the person gave, or empty.
	name string
}

// running reads Claude Code's files of its live processes, one `sessions/<pid>.json` each, for the sessions in ids. The
// files have no document, and a killed process leaves its file behind, so an entry counts only while its process runs.
// The key files beside them are never opened.
func (c *ClaudeSessions) running(configDir string, ids map[string]bool) map[string]runningClaude {
	directory := filepath.Join(configDir, "sessions")
	running := map[string]runningClaude{}
	entries, err := os.ReadDir(directory)
	if err != nil {
		return running
	}
	for _, entry := range entries {
		name, ok := strings.CutSuffix(entry.Name(), ".json")
		pid, err := strconv.Atoi(name)
		if !ok || err != nil || pid <= 0 || !entry.Type().IsRegular() {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(directory, entry.Name()))
		if err != nil {
			continue
		}
		var process struct {
			SessionID  string `json:"sessionId"`
			Status     string `json:"status"`
			ProcStart  string `json:"procStart"`
			Name       string `json:"name"`
			NameSource string `json:"nameSource"`
		}
		if json.Unmarshal(raw, &process) != nil || !ids[process.SessionID] || !sameStart(process.ProcStart, c.startOf(pid)) {
			continue
		}
		session := running[process.SessionID]
		if process.Status == "busy" {
			session.state = ClaudeSessionWorking
		} else if session.state == "" {
			session.state = ClaudeSessionOpen
		}
		// Claude Code derives a name from the directory for a session that has none.
		if process.NameSource == "user" && strings.TrimSpace(process.Name) != "" {
			session.name = shortTopic(process.Name)
		}
		running[process.SessionID] = session
	}
	return running
}

// sameStart compares two times as `ps` writes them. It pads a day of one digit with a second space.
func sameStart(recorded, actual string) bool {
	recorded = strings.Join(strings.Fields(recorded), " ")
	return recorded != "" && recorded == strings.Join(strings.Fields(actual), " ")
}

// processStart asks `ps` in the language and time zone that Claude Code records a start in. It is empty for a process
// that is gone, and on a system without `ps`.
func processStart(pid int) string {
	if runtime.GOOS == "windows" {
		return ""
	}
	ctx, cancel := context.WithTimeout(context.Background(), processStartTimeout)
	defer cancel()
	command := exec.CommandContext(ctx, "ps", "-o", "lstart=", "-p", strconv.Itoa(pid))
	command.Env = []string{"LC_ALL=C", "TZ=UTC"}
	out, err := command.Output()
	if err != nil {
		return ""
	}
	return string(out)
}
