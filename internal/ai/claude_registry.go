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

// claudeProcess is Claude Code's file of one of its processes.
type claudeProcess struct {
	pid        int
	SessionID  string `json:"sessionId"`
	Status     string `json:"status"`
	ProcStart  string `json:"procStart"`
	Name       string `json:"name"`
	NameSource string `json:"nameSource"`
}

// running says what the registry holds about the sessions in ids. A killed process leaves its file behind, so an entry
// counts only while its process runs.
func (c *ClaudeSessions) running(ctx context.Context, configDir string, ids map[string]bool) map[string]runningClaude {
	processes := registeredProcesses(filepath.Join(configDir, "sessions"), ids)
	running := map[string]runningClaude{}
	if len(processes) == 0 {
		return running
	}
	pids := make([]int, 0, len(processes))
	for _, process := range processes {
		pids = append(pids, process.pid)
	}
	starts := c.startsOf(ctx, pids)
	for _, process := range processes {
		if !sameStart(process.ProcStart, starts[process.pid]) {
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

// registeredProcesses reads the registry's files, one `<pid>.json` for each process, for the sessions in ids. The files
// have no document. The key files beside them are never opened.
func registeredProcesses(directory string, ids map[string]bool) []claudeProcess {
	entries, err := os.ReadDir(directory)
	if err != nil {
		return nil
	}
	processes := []claudeProcess{}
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
		process := claudeProcess{pid: pid}
		if json.Unmarshal(raw, &process) == nil && ids[process.SessionID] {
			processes = append(processes, process)
		}
	}
	return processes
}

// sameStart compares two times as `ps` writes them. It pads a day of one digit with a second space.
func sameStart(recorded, actual string) bool {
	recorded = strings.Join(strings.Fields(recorded), " ")
	return recorded != "" && recorded == strings.Join(strings.Fields(actual), " ")
}

// processStarts asks `ps` once for all processes, in the language and time zone that Claude Code records a start in. It is
// empty on a system without `ps`.
func processStarts(ctx context.Context, pids []int) map[int]string {
	starts := map[int]string{}
	if runtime.GOOS == "windows" {
		return starts
	}
	list := make([]string, 0, len(pids))
	for _, pid := range pids {
		list = append(list, strconv.Itoa(pid))
	}
	ctx, cancel := context.WithTimeout(ctx, processStartTimeout)
	defer cancel()
	command := exec.CommandContext(ctx, "ps", "-o", "pid=,lstart=", "-p", strings.Join(list, ","))
	command.Env = []string{"LC_ALL=C", "TZ=UTC"}
	// `ps` fails when it finds none of them. What it wrote counts either way.
	out, _ := command.Output()
	for line := range strings.Lines(string(out)) {
		number, start, _ := strings.Cut(strings.TrimSpace(line), " ")
		if pid, err := strconv.Atoi(number); err == nil {
			starts[pid] = start
		}
	}
	return starts
}
