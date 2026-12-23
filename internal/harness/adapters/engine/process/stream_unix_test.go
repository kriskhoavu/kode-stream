//go:build !windows

package process

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"

	"kode-stream/internal/cliprocess"
	"kode-stream/internal/harness/ports"
)

// The test binary stands in for kode-stream: started with the guard's command, it is the guard.
func TestMain(m *testing.M) {
	if len(os.Args) > 1 && os.Args[1] == cliprocess.GuardCommand {
		os.Exit(cliprocess.RunGuard(os.Args[2:]))
	}
	os.Exit(m.Run())
}

type lastLine struct{ text string }

func (p *lastLine) Line(raw []byte, _ func(ports.EngineEvent)) { p.text = string(raw) }
func (p *lastLine) Result() (ports.Result, bool) {
	return ports.Result{FinalText: p.text}, p.text != ""
}

func script(t *testing.T, body string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "engine")
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"+body+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestTheCleanupRunsOnceForAnEngineThatEndsAndForOneThatNeverStarts(t *testing.T) {
	cleaned := 0
	cleanup := func() { cleaned++ }
	handle, err := Start(context.Background(), Spec{Path: script(t, "echo done"), Cleanup: cleanup}, &lastLine{})
	if err != nil {
		t.Fatal(err)
	}
	if handle.Wait(); cleaned != 1 {
		t.Fatalf("cleaned %d times after an engine ended", cleaned)
	}
	if _, err := Start(context.Background(), Spec{Path: filepath.Join(t.TempDir(), "missing"), Cleanup: cleanup}, &lastLine{}); err == nil || cleaned != 2 {
		t.Fatalf("err = %v, cleaned %d times after an engine that is not there", err, cleaned)
	}
	cliprocess.UseGuard(filepath.Join(t.TempDir(), "missing"))
	t.Cleanup(func() { cliprocess.UseGuard("") })
	if _, err := Start(context.Background(), Spec{Path: script(t, "echo done"), Cleanup: cleanup}, &lastLine{}); err == nil || cleaned != 3 {
		t.Fatalf("err = %v, cleaned %d times after a guard that is not there", err, cleaned)
	}
}

func TestAnEngineUnderTheGuardGivesTheSameResultAndEndsItsGroupOnCancel(t *testing.T) {
	cliprocess.UseGuard(os.Args[0])
	t.Cleanup(func() { cliprocess.UseGuard("") })

	handle, err := Start(context.Background(), Spec{Path: script(t, "cat; echo done; exit 3"), Stdin: "brief "}, &lastLine{})
	if err != nil {
		t.Fatal(err)
	}
	if result := handle.Wait(); result.FinalText != "brief done" || result.ExitCode != 3 || !result.IsError {
		t.Fatalf("result = %+v", result)
	}

	pidFile := filepath.Join(t.TempDir(), "pid")
	handle, err = Start(context.Background(), Spec{Path: script(t, "sleep 30 &\necho $! > '"+pidFile+"'\nwait")}, &lastLine{})
	if err != nil {
		t.Fatal(err)
	}
	for range 100 {
		if data, _ := os.ReadFile(pidFile); len(data) > 0 {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	started := time.Now()
	handle.Cancel()
	if result := handle.Wait(); result.StopReason != "cancelled" || time.Since(started) > 4*time.Second {
		t.Fatalf("result = %+v after %s", result, time.Since(started))
	}
	data, _ := os.ReadFile(pidFile)
	var child int
	for _, digit := range data {
		if digit >= '0' && digit <= '9' {
			child = child*10 + int(digit-'0')
		}
	}
	deadline := time.Now().Add(2 * time.Second)
	for child > 0 && !errors.Is(syscall.Kill(child, 0), syscall.ESRCH) {
		if time.Now().After(deadline) {
			t.Fatal("the engine's child outlived the cancel")
		}
		time.Sleep(20 * time.Millisecond)
	}
}
