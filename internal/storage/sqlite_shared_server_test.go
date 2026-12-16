package storage

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"sync"
	"testing"
	"time"

	"kode-stream/internal/ai"
	"kode-stream/internal/common/models"
	gitadapter "kode-stream/internal/git"
	"kode-stream/internal/harness/domain"
	"kode-stream/internal/navigation"
	"kode-stream/internal/system"
)

// openCloudSQLiteState opens the store a shared server opens when no database URL is set: SQLite in its data directory.
func openCloudSQLiteState(t testing.TB, dataDir string) *AppOwnedState {
	t.Helper()
	state, err := OpenAppOwnedState(testPaths(dataDir), system.RuntimeConfig{AuthMode: system.AuthModeOAuth2Proxy}, gitadapter.New(), emptyEnv)
	if err != nil {
		t.Fatalf("OpenAppOwnedState on a shared server: %v", err)
	}
	t.Cleanup(func() { _ = state.SQLStore.Close() })
	if state.Config.Driver != StorageDriverSQLite || state.Harness == nil {
		t.Fatalf("shared server state = %#v, want SQLite with a harness repository", state.Config)
	}
	return state
}

func TestSQLiteConcurrentClaimStageNeverClaimsOneStageTwice(t *testing.T) {
	ctx := context.Background()
	repository := openCloudSQLiteState(t, t.TempDir()).Harness
	now := time.Date(2026, 11, 4, 9, 0, 0, 0, time.UTC)
	const stages, claimers = 40, 8
	for i := 0; i < stages; i++ {
		if err := repository.InsertStage(ctx, domain.NewStage(fmt.Sprintf("run-%02d", i), domain.StageQA, 1)); err != nil {
			t.Fatal(err)
		}
	}
	start := make(chan struct{})
	claimedBy := make(chan string, stages*claimers)
	errs := make(chan error, claimers)
	var wg sync.WaitGroup
	for c := 0; c < claimers; c++ {
		wg.Add(1)
		go func(owner string) {
			defer wg.Done()
			<-start
			for {
				stage, ok, err := repository.ClaimStage(ctx, []domain.StageKind{domain.StageQA, domain.StageDraftPR}, domain.Claim{Owner: owner, LeaseUntil: now.Add(time.Hour), Now: now})
				if err != nil {
					errs <- err
					return
				}
				if !ok {
					return
				}
				if stage.LeaseOwner != owner || stage.State != domain.StageRunning {
					errs <- fmt.Errorf("claimed stage = %#v for %s", stage, owner)
					return
				}
				claimedBy <- stage.ID
			}
		}(fmt.Sprintf("claimer-%d", c))
	}
	close(start)
	wg.Wait()
	close(errs)
	close(claimedBy)
	for err := range errs {
		t.Fatal(err)
	}
	seen := map[string]int{}
	for id := range claimedBy {
		seen[id]++
	}
	if len(seen) != stages {
		t.Fatalf("claimed %d distinct stages, want %d", len(seen), stages)
	}
	for id, count := range seen {
		if count != 1 {
			t.Fatalf("stage %s was claimed %d times", id, count)
		}
	}
}

func TestSQLiteTwoClaimsOnOneStageClaimItOnce(t *testing.T) {
	ctx := context.Background()
	repository := openCloudSQLiteState(t, t.TempDir()).Harness
	now := time.Date(2026, 11, 4, 9, 0, 0, 0, time.UTC)
	for round := 0; round < 50; round++ {
		if err := repository.InsertStage(ctx, domain.NewStage(fmt.Sprintf("run-%02d", round), domain.StageDraftPR, 1)); err != nil {
			t.Fatal(err)
		}
		start := make(chan struct{})
		results := make(chan bool, 2)
		var wg sync.WaitGroup
		for c := 0; c < 2; c++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				_, ok, err := repository.ClaimStage(ctx, []domain.StageKind{domain.StageDraftPR}, domain.Claim{Owner: "stages", LeaseUntil: now.Add(time.Hour), Now: now})
				if err != nil {
					t.Error(err)
				}
				results <- ok
			}()
		}
		close(start)
		wg.Wait()
		close(results)
		claims := 0
		for ok := range results {
			if ok {
				claims++
			}
		}
		if claims != 1 {
			t.Fatalf("round %d: %d claims on one stage, want 1", round, claims)
		}
	}
}

func TestSQLiteEventSequenceIsUniqueUnderConcurrentAppends(t *testing.T) {
	ctx := context.Background()
	repository := openCloudSQLiteState(t, t.TempDir()).Harness
	const writers, appends = 8, 50
	start := make(chan struct{})
	seqs := make(chan int64, writers*appends)
	var wg sync.WaitGroup
	for w := 0; w < writers; w++ {
		wg.Add(1)
		go func(writer int) {
			defer wg.Done()
			<-start
			for i := 0; i < appends; i++ {
				event, err := repository.AppendEvent(ctx, domain.Event{Kind: domain.EventAgentProgress, At: time.Now(), RunID: fmt.Sprintf("run-%d", writer)})
				if err != nil {
					t.Error(err)
					return
				}
				seqs <- event.Seq
			}
		}(w)
	}
	close(start)
	wg.Wait()
	close(seqs)
	returned := []int64{}
	seen := map[int64]bool{}
	for seq := range seqs {
		if seen[seq] {
			t.Fatalf("sequence %d was returned twice", seq)
		}
		seen[seq] = true
		returned = append(returned, seq)
	}
	if len(returned) != writers*appends {
		t.Fatalf("returned %d sequences, want %d", len(returned), writers*appends)
	}
	stored, err := repository.EventsAfter(ctx, 0, 1000)
	if err != nil {
		t.Fatal(err)
	}
	if len(stored) != writers*appends {
		t.Fatalf("stored %d events, want %d", len(stored), writers*appends)
	}
	sort.Slice(returned, func(i, j int) bool { return returned[i] < returned[j] })
	for i, event := range stored {
		if event.Seq != returned[i] || (i > 0 && event.Seq <= stored[i-1].Seq) {
			t.Fatalf("event %d has sequence %d, want %d in increasing order", i, event.Seq, returned[i])
		}
	}
}

func TestSQLiteSavedFilterStaysWithItsPerson(t *testing.T) {
	repository := openCloudSQLiteState(t, t.TempDir()).Navigation.(navigation.OwnedRepository)
	ada, err := repository.SaveFilterForOwner("ada@example.com", models.SavedFilter{Name: "Ada's", Route: "/workstream"})
	if err != nil {
		t.Fatal(err)
	}
	// Bob saves a filter under Ada's id. It is Bob's own filter and leaves Ada's untouched.
	bob, err := repository.SaveFilterForOwner("bob@example.com", models.SavedFilter{ID: ada.ID, Name: "Bob's", Route: "/canvas"})
	if err != nil {
		t.Fatal(err)
	}
	if bob.OwnerUserID != "bob@example.com" {
		t.Fatalf("bob's filter owner = %q", bob.OwnerUserID)
	}
	adaFilters, err := repository.FiltersForOwner("ada@example.com")
	if err != nil || len(adaFilters) != 1 || adaFilters[0].Name != "Ada's" || adaFilters[0].Route != "/workstream" {
		t.Fatalf("ada's filters = %#v err=%v", adaFilters, err)
	}
	bobFilters, err := repository.FiltersForOwner("bob@example.com")
	if err != nil || len(bobFilters) != 1 || bobFilters[0].Name != "Bob's" {
		t.Fatalf("bob's filters = %#v err=%v", bobFilters, err)
	}
	if deleted, err := repository.DeleteFilterForOwner("bob@example.com", ada.ID); err != nil || !deleted {
		t.Fatalf("bob deletes his own filter: deleted=%v err=%v", deleted, err)
	}
	if adaFilters, err := repository.FiltersForOwner("ada@example.com"); err != nil || len(adaFilters) != 1 {
		t.Fatalf("ada's filters after bob's delete = %#v err=%v", adaFilters, err)
	}
	if filters, err := repository.FiltersForOwner("carol@example.com"); err != nil || len(filters) != 0 {
		t.Fatalf("a third person sees %#v err=%v", filters, err)
	}
}

func TestCloudStartOnAnEmptyDataDirectoryImportsNothing(t *testing.T) {
	dataDir := t.TempDir()
	state := openCloudSQLiteState(t, dataDir)
	health := state.SQLStore.Health(context.Background())
	if !health.OK || health.Driver != StorageDriverSQLite || health.MigrationVersion != len(sqliteMigrations()) {
		t.Fatalf("health = %#v", health)
	}
	// The tables that hold a person's or the harness's data. The bookkeeping tables record that each legacy file
	// was looked at and each repair ran, so a later start never imports a file over the store.
	for _, table := range []string{"workspaces", "branch_scans", "indexed_items", "scan_warnings", "audit_events", "saved_filters", "recent_items", "canvas_layouts", "canvas_placements", "ai_session_records", "knowledge_indexes", "harness_tasks", "harness_runs", "harness_stages", "harness_agent_runs", "harness_approvals", "harness_events", "harness_outbox"} {
		var count int
		if err := state.SQLStore.db.QueryRow(`SELECT COUNT(*) FROM "` + table + `"`).Scan(&count); err != nil {
			t.Fatalf("count %s: %v", table, err)
		}
		if count != 0 {
			t.Fatalf("table %s holds %d rows after a start on an empty data directory", table, count)
		}
	}
	// With no settings file the AI settings are the defaults, the same as a file store without its file.
	settings, err := state.AISettings.Load()
	if err != nil {
		t.Fatal(err)
	}
	defaults, err := ai.NewSettingsRepository(filepath.Join(t.TempDir(), "absent.yaml")).Load()
	if err != nil || !reflect.DeepEqual(settings, defaults) {
		t.Fatalf("AI settings = %#v, want the defaults %#v (err %v)", settings, defaults, err)
	}
	entries, err := os.ReadDir(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		switch entry.Name() {
		case "kode-stream.db", "kode-stream.db-journal", "kode-stream.db-wal", "kode-stream.db-shm":
		default:
			t.Fatalf("the start wrote %s into the data directory", entry.Name())
		}
	}
}
