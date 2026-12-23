//go:build !windows

package cliprocess

import (
	"bytes"
	"errors"
	"os"
	"os/exec"
	"syscall"
	"testing"
	"time"
)

// The test binary stands in for kode-stream: started with the guard's command, it is the guard.
func TestMain(m *testing.M) {
	if len(os.Args) > 1 && os.Args[1] == GuardCommand {
		os.Exit(RunGuard(os.Args[2:]))
	}
	os.Exit(m.Run())
}

func TestAGuardedCommandEndsWithItsWholeGroupWhenItsStarterIsGone(t *testing.T) {
	cmd, release, err := Guarded(os.Args[0], "/bin/sh", "-c", "sleep 30 & wait")
	if err != nil {
		t.Fatal(err)
	}
	Prepare(cmd)
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	ended := make(chan struct{})
	go func() { _ = cmd.Wait(); close(ended) }()
	time.Sleep(300 * time.Millisecond)
	// The kernel does the same when the starter dies.
	release()
	select {
	case <-ended:
	case <-time.After(4 * time.Second):
		_ = signalGroup(cmd.Process.Pid, true)
		t.Fatal("the guard went on after its starter was gone")
	}
	deadline := time.Now().Add(2 * time.Second)
	for !errors.Is(syscall.Kill(-cmd.Process.Pid, 0), syscall.ESRCH) {
		if time.Now().After(deadline) {
			_ = signalGroup(cmd.Process.Pid, true)
			t.Fatal("a process of the group outlived the guard")
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func TestAGuardedCommandKeepsItsOutputAndItsExitCode(t *testing.T) {
	cmd, release, err := Guarded(os.Args[0], "/bin/sh", "-c", "cat; echo out; exit 3")
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	Prepare(cmd)
	cmd.Stdin = bytes.NewBufferString("in ")
	out, err := cmd.Output()
	var exit *exec.ExitError
	if !errors.As(err, &exit) || exit.ExitCode() != 3 || string(out) != "in out\n" {
		t.Fatalf("out = %q, err = %v", out, err)
	}
}

func TestTheGuardRefusesToRunOutsideItsOwnGroup(t *testing.T) {
	cmd, release, err := Guarded(os.Args[0], "/bin/sh", "-c", "exit 0")
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	var exit *exec.ExitError
	if err := cmd.Run(); !errors.As(err, &exit) || exit.ExitCode() != 2 {
		t.Fatalf("err = %v", err)
	}
}

func TestCommandRunsUnderTheGuardOnceTheServerNamesIt(t *testing.T) {
	plain, release, err := Command("/bin/sh", "-c", "exit 0")
	if err != nil || len(plain.Args) != 3 {
		t.Fatalf("args = %v, err = %v", plain.Args, err)
	}
	release()

	UseGuard(os.Args[0])
	t.Cleanup(func() { UseGuard("") })
	// A command that a signal ended reports as a shell does.
	cmd, release, err := Command("/bin/sh", "-c", "kill -KILL $$")
	if err != nil || cmd.Args[1] != GuardCommand {
		t.Fatalf("args = %v, err = %v", cmd.Args, err)
	}
	defer release()
	Prepare(cmd)
	var exit *exec.ExitError
	if err := cmd.Run(); !errors.As(err, &exit) || exit.ExitCode() != 128+int(syscall.SIGKILL) {
		t.Fatalf("err = %v", err)
	}
}
