// Package cliprocess holds what it takes to run a coding CLI: its environment, its process group and its output.
package cliprocess

import (
	"bufio"
	"io"
	"os/exec"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const GracePeriod = 5 * time.Second

// The child never gets the server's whole environment.
func Environment(getenv func(string) string, allowed []string, extra map[string]string) []string {
	keys := map[string]string{}
	for _, name := range append([]string{"PATH", "HOME", "USER", "LANG", "TMPDIR"}, allowed...) {
		if value := getenv(name); value != "" {
			keys[name] = value
		}
	}
	for name, value := range extra {
		keys[name] = value
	}
	names := make([]string, 0, len(keys))
	for name := range keys {
		names = append(names, name)
	}
	sort.Strings(names)
	env := make([]string, 0, len(names))
	for _, name := range names {
		env = append(env, name+"="+keys[name])
	}
	return env
}

// Terminate signals the process group only once, whoever calls it.
type Stop struct {
	once sync.Once
	cmd  *exec.Cmd
	done <-chan struct{}
}

func NewStop(cmd *exec.Cmd, done <-chan struct{}) *Stop { return &Stop{cmd: cmd, done: done} }

func (s *Stop) Terminate() {
	s.once.Do(func() {
		if s.cmd.Process == nil {
			return
		}
		_ = signalGroup(s.cmd.Process.Pid, false)
		select {
		case <-s.done:
		case <-time.After(GracePeriod):
			_ = signalGroup(s.cmd.Process.Pid, true)
		}
	})
}

type Ring struct {
	mu    sync.Mutex
	limit int
	data  []byte
}

func NewRing(limit int) *Ring { return &Ring{limit: limit} }

func (r *Ring) Write(p []byte) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.data = append(r.data, p...)
	if len(r.data) > r.limit {
		r.data = append([]byte{}, r.data[len(r.data)-r.limit:]...)
	}
	return len(p), nil
}

func (r *Ring) String() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return string(r.data)
}

// The rest of an over-long line is skipped, so one long line cannot fail the stream.
func Lines(r io.Reader, max int, visit func([]byte)) error {
	reader := bufio.NewReaderSize(r, 64<<10)
	var line []byte
	for {
		chunk, isPrefix, err := reader.ReadLine()
		if len(chunk) > 0 && len(line) < max {
			room := max - len(line)
			if len(chunk) > room {
				chunk = chunk[:room]
			}
			line = append(line, chunk...)
		}
		if err != nil {
			if len(line) > 0 {
				visit(line)
			}
			if err == io.EOF {
				return nil
			}
			return err
		}
		if !isPrefix {
			visit(line)
			line = line[:0]
		}
	}
}

func Summary(text string, limit int) string {
	text = strings.Join(strings.Fields(text), " ")
	runes := []rune(text)
	if len(runes) > limit {
		return string(runes[:limit-1]) + "…"
	}
	return text
}

// GuardCommand is the command of this binary that runs a CLI and ends it when the server is gone. A server that is
// killed cancels nothing, so without the guard its CLI would work on with nobody to read the answer.
const GuardCommand = "guard"

var guard atomic.Pointer[string]

// UseGuard names this binary. From then on Command runs every command under its guard.
func UseGuard(binary string) { guard.Store(&binary) }

// Command makes the command for a CLI or a check that must end with the server. Call release once it has ended.
func Command(name string, args ...string) (*exec.Cmd, func(), error) {
	if binary := guard.Load(); binary != nil && *binary != "" {
		return Guarded(*binary, name, args...)
	}
	return exec.Command(name, args...), func() {}, nil
}
