package process

import (
	"context"
	"errors"
	"os/exec"
	"strings"
	"sync"
	"time"

	"kode-stream/internal/cliprocess"
	"kode-stream/internal/harness/ports"
)

const MaxLineBytes = 4 << 20

const stderrBytes = 64 << 10

// Line and Result are called from one goroutine.
type Parser interface {
	Line(raw []byte, emit func(ports.EngineEvent))
	Result() (result ports.Result, finished bool)
}

type Spec struct {
	Path    string
	Args    []string
	Dir     string
	Env     []string
	Stdin   string
	Timeout time.Duration
	// SessionID is used until the stream names its own.
	SessionID     string
	TranscriptRef func(sessionID string) string
	// Cleanup runs when the process is gone, and when it never started.
	Cleanup func()
}

func Start(ctx context.Context, spec Spec, parser Parser) (ports.Handle, error) {
	cleanup := spec.Cleanup
	if cleanup == nil {
		cleanup = func() {}
	}
	cmd, release, err := cliprocess.Command(spec.Path, spec.Args...)
	if err != nil {
		cleanup()
		return nil, err
	}
	cmd.Dir = spec.Dir
	cmd.Env = spec.Env
	cmd.Stdin = strings.NewReader(spec.Stdin)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		release()
		cleanup()
		return nil, err
	}
	stderr := cliprocess.NewRing(stderrBytes)
	cmd.Stderr = stderr
	cliprocess.Prepare(cmd)
	started := time.Now()
	if err := cmd.Start(); err != nil {
		release()
		cleanup()
		return nil, err
	}
	done := make(chan struct{})
	h := &handle{events: make(chan ports.EngineEvent, 64), done: done, stop: cliprocess.NewStop(cmd, done)}
	timeout := spec.Timeout
	if timeout <= 0 {
		timeout = 45 * time.Minute
	}
	runCtx, cancel := context.WithTimeout(ctx, timeout)
	go func() {
		select {
		case <-runCtx.Done():
			if errors.Is(runCtx.Err(), context.DeadlineExceeded) {
				h.setStopReason("timeout")
			} else {
				h.setStopReason("cancelled")
			}
			h.stop.Terminate()
		case <-done:
		}
	}()
	go func() {
		defer cancel()
		parseErr := cliprocess.Lines(stdout, MaxLineBytes, func(line []byte) { parser.Line(line, h.emit) })
		waitErr := cmd.Wait()
		release()
		cleanup()
		result, finished := parser.Result()
		if result.SessionID == "" {
			result.SessionID = spec.SessionID
		}
		result.DurationMs = max(result.DurationMs, time.Since(started).Milliseconds())
		result.Stderr = stderr.String()
		var exit *exec.ExitError
		if errors.As(waitErr, &exit) {
			result.ExitCode = exit.ExitCode()
		} else if waitErr != nil {
			result.ExitCode = -1
		}
		h.mu.Lock()
		switch {
		case h.forcedStop != "":
			result.StopReason, result.IsError = h.forcedStop, true
		case !finished:
			result.IsError, result.StopReason = true, "no_result"
			if parseErr != nil {
				result.StopReason = "unreadable_output"
			}
		case result.ExitCode != 0:
			result.IsError = true
		}
		if result.SessionID != "" && spec.TranscriptRef != nil {
			result.TranscriptRef = spec.TranscriptRef(result.SessionID)
		}
		h.result = result
		h.mu.Unlock()
		close(h.events)
		close(done)
	}()
	return h, nil
}

type handle struct {
	events     chan ports.EngineEvent
	done       chan struct{}
	stop       *cliprocess.Stop
	mu         sync.Mutex
	result     ports.Result
	forcedStop string
	finished   bool
}

func (h *handle) Events() <-chan ports.EngineEvent { return h.events }

func (h *handle) Cancel() {
	h.setStopReason("cancelled")
	go h.stop.Terminate()
}

func (h *handle) Wait() ports.Result {
	<-h.done
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.result
}

func (h *handle) setStopReason(reason string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.forcedStop == "" {
		h.forcedStop = reason
	}
}

// A slow reader loses progress events, never the result.
func (h *handle) emit(event ports.EngineEvent) {
	select {
	case h.events <- event:
	default:
	}
}
