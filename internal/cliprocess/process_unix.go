//go:build !windows

package cliprocess

import (
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"syscall"
	"time"
)

func Prepare(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
}

func signalGroup(pid int, kill bool) error {
	signal := syscall.SIGTERM
	if kill {
		signal = syscall.SIGKILL
	}
	return syscall.Kill(-pid, signal)
}

// Guarded makes the command that runs name under this binary's guard. The caller holds the writing end of a pipe, and
// the kernel closes it when the caller is gone, however it went. Call release once the command has ended.
func Guarded(binary, name string, args ...string) (*exec.Cmd, func(), error) {
	watch, hold, err := os.Pipe()
	if err != nil {
		return nil, nil, err
	}
	cmd := exec.Command(binary, append([]string{GuardCommand, name}, args...)...)
	cmd.ExtraFiles = []*os.File{watch}
	return cmd, func() { _ = watch.Close(); _ = hold.Close() }, nil
}

// RunGuard is GuardCommand. It ends its whole process group, so it runs only as the leader of one.
func RunGuard(args []string) int {
	if len(args) == 0 || syscall.Getpgrp() != os.Getpid() {
		fmt.Fprintln(os.Stderr, GuardCommand+" runs only under Kode Stream, as the leader of its process group")
		return 2
	}
	// The signals reach the command too. The guard waits for it, so the one that started both sees one end.
	signal.Notify(make(chan os.Signal, 1), syscall.SIGTERM, syscall.SIGINT, syscall.SIGHUP)
	cmd := exec.Command(args[0], args[1:]...)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	if err := cmd.Start(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 127
	}
	ended := make(chan struct{})
	go func() {
		_, _ = io.Copy(io.Discard, os.NewFile(3, "watch"))
		_ = syscall.Kill(0, syscall.SIGTERM)
		select {
		case <-ended:
		case <-time.After(GracePeriod):
		}
		_ = syscall.Kill(0, syscall.SIGKILL)
	}()
	err := cmd.Wait()
	close(ended)
	if status, ok := cmd.ProcessState.Sys().(syscall.WaitStatus); ok && status.Signaled() {
		return 128 + int(status.Signal())
	}
	if err != nil && cmd.ProcessState.ExitCode() <= 0 {
		return 1
	}
	return cmd.ProcessState.ExitCode()
}
