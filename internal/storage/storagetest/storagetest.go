// Package storagetest opens the store for tests in a temporary data directory. No production code imports it.
package storagetest

import (
	"path/filepath"
	"testing"

	gitadapter "kode-stream/internal/git"
	"kode-stream/internal/storage"
	"kode-stream/internal/system"
)

// Paths names the store and the knowledge index inside dir.
func Paths(dir string) system.Paths {
	return system.Paths{Dir: dir, SQLiteDatabaseFile: filepath.Join(dir, "kode-stream.db"), KnowledgeIndexFile: filepath.Join(dir, "knowledge-index.yaml")}
}

// Open opens an empty store in a new temporary data directory and closes it when the test ends.
func Open(t testing.TB, git *gitadapter.GitAdapter) *storage.AppOwnedState {
	t.Helper()
	return OpenIn(t, t.TempDir(), git)
}

// OpenIn opens the store in dir, so that a test can open the same store again.
func OpenIn(t testing.TB, dir string, git *gitadapter.GitAdapter) *storage.AppOwnedState {
	t.Helper()
	state, err := storage.OpenAppOwnedState(Paths(dir), git, func(string) string { return "" })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = state.SQLStore.Close() })
	return state
}
