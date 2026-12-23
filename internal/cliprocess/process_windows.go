//go:build windows

package cliprocess

import (
	"fmt"
	"os"
	"os/exec"
)

func Prepare(*exec.Cmd) {}

func signalGroup(pid int, _ bool) error {
	process, err := os.FindProcess(pid)
	if err != nil {
		return err
	}
	return process.Kill()
}

// Guarded runs name with no guard: Windows passes no extra pipe to a command.
func Guarded(_, name string, args ...string) (*exec.Cmd, func(), error) {
	return exec.Command(name, args...), func() {}, nil
}

func RunGuard([]string) int {
	fmt.Fprintln(os.Stderr, GuardCommand+" does not run on Windows")
	return 2
}
