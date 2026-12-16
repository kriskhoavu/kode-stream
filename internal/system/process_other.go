//go:build !linux

package system

// HideProcessMemory does nothing here: a shared server runs on Linux.
func HideProcessMemory() error { return nil }
