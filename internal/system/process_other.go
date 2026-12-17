//go:build !linux

package system

// HideProcessMemory does nothing here: a server with sign-in runs on Linux.
func HideProcessMemory() error { return nil }
