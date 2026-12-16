package storage

import (
	"context"
	"fmt"
	"sort"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"kode-stream/internal/common/models"
	"kode-stream/internal/harness/domain"
	"kode-stream/internal/navigation"
)

// The measurement of SQLite on a shared server: the harness's claim loops and the board's reads together, on one
// store. scripts/measure-shared-store.sh runs it and holds the result to the limits in plans/platform/KS-009/README.md.
//
// The store is seeded well past the largest workspace preset: three workspaces of 500 plan items each, 1,000 tasks,
// 300 runs with five stages and eight agent runs each, 20,000 events, and ten people's filters and recent items.
const (
	measureWorkspaces        = 3
	measureItemsPerWorkspace = 500
	measureTasks             = 1000
	measureRuns              = 300
	measureLiveRuns          = 20
	measureEvents            = 20000
	measurePeople            = 10
)

// One goroutine per claim loop of the harness: the stage loop and the four role pools. Each runs flat out, with no
// interval between cycles and no agent work between a claim and its finish.
var measurePools = []domain.RoleKey{domain.RoleKeyPlanner, domain.RoleKeyReviewer, domain.RoleKeyCoder, domain.RoleKeyQAFixer}

func BenchmarkSharedServerClaimsAndBoardReads(b *testing.B) {
	ctx := context.Background()
	state := openCloudSQLiteState(b, b.TempDir())
	repository := state.Harness
	runIDs := seedSharedServer(b, ctx, state)

	stop := make(chan struct{})
	var claims atomic.Int64
	var loops sync.WaitGroup
	loopErr := make(chan error, len(measurePools)+1)
	startClaims := func(name string, cycle func(int) (bool, error)) {
		loops.Add(1)
		go func() {
			defer loops.Done()
			for i := 0; ; i++ {
				select {
				case <-stop:
					return
				default:
				}
				claimed, err := cycle(i)
				if err != nil {
					loopErr <- fmt.Errorf("%s: %w", name, err)
					return
				}
				if claimed {
					claims.Add(1)
				}
			}
		}()
	}
	startClaims("stages", func(i int) (bool, error) {
		return stageCycle(ctx, repository, runIDs[i%len(runIDs)])
	})
	for _, pool := range measurePools {
		pool := pool
		startClaims(string(pool), func(i int) (bool, error) {
			return roleCycle(ctx, repository, pool, runIDs[i%len(runIDs)])
		})
	}

	var mu sync.Mutex
	latencies := []time.Duration{}
	record := func(elapsed time.Duration) {
		mu.Lock()
		latencies = append(latencies, elapsed)
		mu.Unlock()
	}
	var readers sync.WaitGroup
	readErr := make(chan error, measurePeople)
	for person := 1; person < measurePeople; person++ {
		readers.Add(1)
		go func(owner string) {
			defer readers.Done()
			for {
				select {
				case <-stop:
					return
				default:
				}
				started := time.Now()
				if err := boardRead(ctx, state, owner); err != nil {
					readErr <- err
					return
				}
				record(time.Since(started))
			}
		}(fmt.Sprintf("person-%d@example.com", person))
	}

	b.ResetTimer()
	started := time.Now()
	for i := 0; i < b.N; i++ {
		readStarted := time.Now()
		if err := boardRead(ctx, state, "person-0@example.com"); err != nil {
			b.Fatal(err)
		}
		record(time.Since(readStarted))
	}
	elapsed := time.Since(started)
	b.StopTimer()
	close(stop)
	loops.Wait()
	readers.Wait()
	close(loopErr)
	close(readErr)
	for err := range loopErr {
		b.Fatal(err)
	}
	for err := range readErr {
		b.Fatal(err)
	}

	sort.Slice(latencies, func(i, j int) bool { return latencies[i] < latencies[j] })
	percentile := func(p float64) time.Duration { return latencies[int(p*float64(len(latencies)-1))] }
	b.ReportMetric(float64(claims.Load())/elapsed.Seconds(), "claims/s")
	b.ReportMetric(float64(len(latencies))/elapsed.Seconds(), "reads/s")
	b.ReportMetric(float64(percentile(0.5).Microseconds())/1000, "p50-read-ms")
	b.ReportMetric(float64(percentile(0.99).Microseconds())/1000, "p99-read-ms")
	b.ReportMetric(float64(latencies[len(latencies)-1].Microseconds())/1000, "slowest-read-ms")
}

// stageCycle is one turn of the harness's stage loop: a run finishes its agent work and queues a QA stage, which the
// loop claims and passes.
func stageCycle(ctx context.Context, repository domain.Repository, runID string) (bool, error) {
	now := time.Now().UTC()
	if _, err := repository.LoadSettings(ctx); err != nil {
		return false, err
	}
	if err := repository.InsertStage(ctx, domain.NewStage(runID, domain.StageQA, 9)); err != nil {
		return false, err
	}
	stage, found, err := repository.ClaimStage(ctx, []domain.StageKind{domain.StageDraftPR, domain.StageQA}, domain.Claim{Owner: "stages", LeaseUntil: now.Add(time.Hour), Now: now})
	if err != nil || !found {
		return false, err
	}
	expect := domain.Expect{State: string(stage.State), Revision: stage.Revision}
	stage.State = domain.StagePassed
	if _, err := repository.SaveStage(ctx, stage, expect); err != nil {
		return false, err
	}
	_, err = repository.AppendEvent(ctx, domain.Event{Kind: domain.EventStageFinished, At: now, RunID: runID, StageID: stage.ID})
	return true, err
}

// roleCycle is one turn of a role pool's loop: it reads the settings and the day's spend, claims a queued agent run
// and records its finish.
func roleCycle(ctx context.Context, repository domain.Repository, pool domain.RoleKey, runID string) (bool, error) {
	now := time.Now().UTC()
	if _, err := repository.LoadSettings(ctx); err != nil {
		return false, err
	}
	day := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	if _, err := repository.CostSummary(ctx, domain.CostQuery{GroupBy: domain.CostByDay, From: day, To: day.Add(24 * time.Hour), Basis: domain.CostBilled}); err != nil {
		return false, err
	}
	queued := measureAgentRun(runID, "stg-live-"+runID, domain.RolesOf(pool)[0], domain.AgentQueued, now)
	if err := repository.InsertAgentRun(ctx, queued); err != nil {
		return false, err
	}
	agentRun, found, err := repository.ClaimAgentRun(ctx, domain.RolesOf(pool), domain.Claim{Owner: string(pool), LeaseUntil: now.Add(time.Hour), Now: now})
	if err != nil || !found {
		return false, err
	}
	if _, err := repository.AppendEvent(ctx, domain.Event{Kind: domain.EventAgentStarted, At: now, RunID: runID, AgentRunID: agentRun.ID}); err != nil {
		return false, err
	}
	expect := domain.Expect{State: string(agentRun.State), Revision: agentRun.Revision}
	agentRun.State = domain.AgentSucceeded
	agentRun.CostUSD, agentRun.Turns, agentRun.DurationMs = 0.42, 12, 90_000
	if _, err := repository.SaveAgentRun(ctx, agentRun, expect); err != nil {
		return false, err
	}
	_, err = repository.AppendEvent(ctx, domain.Event{Kind: domain.EventAgentFinished, At: now, RunID: runID, AgentRunID: agentRun.ID})
	return true, err
}

// boardRead is what one person's open board reads on a refresh: the workspaces, each workspace's plan items and
// queue, the recent runs with each live run's stage and agents, the open approvals, the newest events, and the
// person's own filters and recent items.
func boardRead(ctx context.Context, state *AppOwnedState, owner string) error {
	repository := state.Harness
	workspaces, err := state.Workspaces.List()
	if err != nil {
		return err
	}
	if len(workspaces) != measureWorkspaces {
		return fmt.Errorf("listed %d workspaces", len(workspaces))
	}
	for _, workspace := range workspaces {
		items, err := state.Items.BranchItems(workspace.ID, "main")
		if err != nil {
			return err
		}
		if len(items) != measureItemsPerWorkspace {
			return fmt.Errorf("workspace %s lists %d items", workspace.ID, len(items))
		}
		if _, err := repository.ListTasks(ctx, domain.TaskFilter{WorkspaceID: workspace.ID, States: []domain.TaskState{domain.TaskRanked, domain.TaskDiscovered, domain.TaskRunning, domain.TaskBlocked, domain.TaskCancelled}, Limit: 200}); err != nil {
			return err
		}
	}
	runs, err := repository.ListRuns(ctx, domain.RunFilter{Limit: 100})
	if err != nil {
		return err
	}
	for _, run := range runs {
		if run.CurrentStageID == "" {
			continue
		}
		if _, err := repository.GetStage(ctx, run.CurrentStageID); err != nil {
			return err
		}
		if _, err := repository.ListAgentRuns(ctx, domain.AgentRunFilter{StageID: run.CurrentStageID, States: []domain.AgentRunState{domain.AgentRunning, domain.AgentQueued}, Limit: 10}); err != nil {
			return err
		}
	}
	if _, err := repository.ListApprovals(ctx, domain.ApprovalFilter{States: []domain.ApprovalState{domain.ApprovalRequested}, Limit: 100}); err != nil {
		return err
	}
	last, err := repository.LastEventSeq(ctx)
	if err != nil {
		return err
	}
	if _, err := repository.EventsAfter(ctx, last-200, 200); err != nil {
		return err
	}
	people := state.Navigation.(navigation.OwnedRepository)
	if _, err := people.FiltersForOwner(owner); err != nil {
		return err
	}
	_, err = people.RecentsForOwner(owner, 20)
	return err
}

func measureAgentRun(runID, stageID string, role domain.Role, agentState domain.AgentRunState, at time.Time) domain.AgentRun {
	return domain.AgentRun{ID: domain.NewID("agr"), RunID: runID, StageID: stageID, Role: role, Engine: "claudecode", Model: "sonnet", State: agentState, Round: 1, Attempt: 1, WorktreePath: "/worktrees/" + runID, QueuedAt: at, CostBasis: domain.CostBilled}
}

func seedSharedServer(b *testing.B, ctx context.Context, state *AppOwnedState) []string {
	b.Helper()
	now := time.Now().UTC()
	workspaces := state.Workspaces.(*SQLiteWorkspaceRepository)
	for w := 0; w < measureWorkspaces; w++ {
		workspace := models.WorkspaceConfig{ID: fmt.Sprintf("ws-%d", w), Name: fmt.Sprintf("Workspace %d", w), Path: fmt.Sprintf("/clones/ws-%d", w), BaselineBranch: "main", RegistrationMode: models.WorkspaceRegistrationModeExisting, Sources: models.SourceList("plans"), CreatedAt: now}
		if err := workspaces.upsert(workspace); err != nil {
			b.Fatal(err)
		}
		items := make([]models.ItemDetail, 0, measureItemsPerWorkspace)
		for i := 0; i < measureItemsPerWorkspace; i++ {
			key := fmt.Sprintf("PM-%d", i)
			items = append(items, models.ItemDetail{ItemSummary: models.ItemSummary{ID: fmt.Sprintf("%s-%s", workspace.ID, key), WorkspaceID: workspace.ID, Branch: "main", Scope: "plans", Identifier: key, Title: "Plan " + key, Status: models.ItemStatus("in-progress"), Tags: []string{"platform"}, ItemPath: "plans/" + key, SourceMode: "working_tree", Editable: true, UpdatedAt: now}})
		}
		if err := state.Items.ReplaceWorkspaceBranch(workspace.ID, "main", items, models.BranchScanMetadata{WorkspaceID: workspace.ID, Branch: "main", SourceMode: "working_tree", Editable: true, ScannedAt: now}); err != nil {
			b.Fatal(err)
		}
	}
	repository := state.Harness
	runIDs := make([]string, 0, measureRuns)
	err := repository.Atomic(ctx, func(tx domain.Repository) error {
		for i := 0; i < measureTasks; i++ {
			task := domain.Task{ID: fmt.Sprintf("tsk-%04d", i), WorkspaceID: fmt.Sprintf("ws-%d", i%measureWorkspaces), Source: domain.Source{Kind: domain.SourceJira, Key: fmt.Sprintf("PM-%d", i), Labels: []string{}}, Title: fmt.Sprintf("Task %d", i), State: domain.TaskRanked, Score: float64(i % 100), DiscoveredAt: now, UpdatedAt: now}
			if err := tx.InsertTask(ctx, task); err != nil {
				return err
			}
		}
		roles := []domain.Role{domain.RolePlanner, domain.RolePlanReviewer, domain.RoleCoder, domain.RoleCodeReviewer, domain.RoleQAFixer}
		for i := 0; i < measureRuns; i++ {
			live := i < measureLiveRuns
			run := domain.Run{ID: fmt.Sprintf("run-%04d", i), TaskID: fmt.Sprintf("tsk-%04d", i), WorkspaceID: fmt.Sprintf("ws-%d", i%measureWorkspaces), SourceKey: fmt.Sprintf("PM-%d", i), Branch: fmt.Sprintf("harness/PM-%d", i), State: domain.RunPassed, StartedAt: now}
			if live {
				run.State = domain.RunRunning
			}
			stageIDs := []string{}
			for ordinal, kind := range []domain.StageKind{domain.StagePlan, domain.StagePlanApproval, domain.StageImplement, domain.StageQA, domain.StageDraftPR} {
				stage := domain.NewStage(run.ID, kind, ordinal)
				stage.State = domain.StagePassed
				if live && kind == domain.StageImplement {
					stage.State = domain.StageRunning
					run.CurrentStageID, run.CurrentStageKind = stage.ID, kind
				}
				if err := tx.InsertStage(ctx, stage); err != nil {
					return err
				}
				stageIDs = append(stageIDs, stage.ID)
			}
			if err := tx.InsertRun(ctx, run); err != nil {
				return err
			}
			for a := 0; a < 8; a++ {
				agentRun := measureAgentRun(run.ID, stageIDs[a%len(stageIDs)], roles[a%len(roles)], domain.AgentSucceeded, now)
				if live && a == 2 {
					agentRun.StageID, agentRun.State = run.CurrentStageID, domain.AgentRunning
				}
				agentRun.CostUSD = 0.5
				if err := tx.InsertAgentRun(ctx, agentRun); err != nil {
					return err
				}
			}
			runIDs = append(runIDs, run.ID)
		}
		for i := 0; i < measureEvents; i++ {
			if _, err := tx.AppendEvent(ctx, domain.Event{Kind: domain.EventAgentProgress, At: now, RunID: runIDs[i%len(runIDs)]}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		b.Fatal(err)
	}
	people := state.Navigation.(navigation.OwnedRepository)
	for p := 0; p < measurePeople; p++ {
		owner := fmt.Sprintf("person-%d@example.com", p)
		for f := 0; f < 5; f++ {
			if _, err := people.SaveFilterForOwner(owner, models.SavedFilter{Name: fmt.Sprintf("Filter %d", f), Route: "/workstream"}); err != nil {
				b.Fatal(err)
			}
		}
		for r := 0; r < 20; r++ {
			if err := people.RecordRecentForOwner(owner, models.RecentItem{ItemID: fmt.Sprintf("ws-0-PM-%d", r), WorkspaceID: "ws-0", Title: "Plan", Route: "/items/x"}); err != nil {
				b.Fatal(err)
			}
		}
	}
	return runIDs
}
