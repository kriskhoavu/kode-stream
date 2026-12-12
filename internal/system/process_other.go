//go:build !linux

package system

// HideProcessMemory does nothing here: a Cloud server runs on Linux.
func HideProcessMemory() error { return nil }
