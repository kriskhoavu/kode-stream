//go:build linux

package system

import "syscall"

// HideProcessMemory stops another process of the same user from reading this one's environment and memory
// through /proc or ptrace. A child process is such a process, and it starts from a sealed environment.
func HideProcessMemory() error {
	if _, _, errno := syscall.RawSyscall(syscall.SYS_PRCTL, syscall.PR_SET_DUMPABLE, 0, 0); errno != 0 {
		return errno
	}
	return nil
}
