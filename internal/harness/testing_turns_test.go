package harness

import (
	"context"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"kode-stream/internal/harness/domain"
)

func always() bool { return true }

func TestTheTestsOfOneWorkspaceNeverOverlap(t *testing.T) {
	ctx := context.Background()
	service := newTestService(t, newTestRepository(t))
	lock := filepath.Join(t.TempDir(), "port")
	command := "mkdir '" + lock + "' || { echo the port is taken; exit 1; }; sleep 0.05; rmdir '" + lock + "'"
	var clashes atomic.Int32
	var wait sync.WaitGroup
	for range 5 {
		wait.Add(1)
		go func() {
			defer wait.Done()
			gate, ran := service.runTests(ctx, domain.Run{WorkspaceID: "ws", WorktreePath: t.TempDir()}, []string{command}, QAPasses, time.Minute, always)
			if !ran || !gate.Passed {
				clashes.Add(1)
			}
		}()
	}
	wait.Wait()
	if clashes.Load() != 0 {
		t.Fatalf("%d of 5 runs met the tests of another run", clashes.Load())
	}
}

func TestARunWaitsForItsTurnOnlyInItsOwnWorkspace(t *testing.T) {
	ctx := context.Background()
	service := newTestService(t, newTestRepository(t))
	release, held := service.holdTests(ctx, "ws", always)
	if !held {
		t.Fatal("the first run got no turn")
	}
	other, held := service.holdTests(ctx, "other", always)
	if !held {
		t.Fatal("another workspace waited")
	}
	other()
	if gate, ran := service.runTests(ctx, domain.Run{WorkspaceID: "ws"}, nil, 1, time.Minute, always); !ran || !gate.Passed {
		t.Fatal("a workspace without test commands waited")
	}
	stopping, stop := context.WithTimeout(ctx, 20*time.Millisecond)
	defer stop()
	if _, held := service.holdTests(stopping, "ws", always); held {
		t.Fatal("two runs hold one turn")
	}
	release()
	if _, held := service.holdTests(ctx, "ws", func() bool { return false }); held {
		t.Fatal("a stopped run took its turn")
	}
	// The stopped run gave the turn back.
	release, held = service.holdTests(ctx, "ws", always)
	if !held {
		t.Fatal("the turn was lost")
	}
	release()
}

func TestAHandOffDoesNotWaitForTestsAndAWaitingTestKeepsItsLease(t *testing.T) {
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	fixture := newPipeline(t, happyScript)
	fixture.settle(t)
	run := fixture.run(t)
	for id, kind := range map[string]domain.StageKind{"qa": domain.StageQA, "draft": domain.StageDraftPR} {
		if err := fixture.repository.InsertStage(ctx, domain.Stage{ID: id, RunID: run.ID, Kind: kind, Ordinal: 9, State: domain.StagePending, MaxRounds: 2, Attempt: 1, MaxAttempts: 3}); err != nil {
			t.Fatal(err)
		}
	}
	release, _ := fixture.service.holdTests(ctx, "ws", always)
	defer release()
	tested := make(chan error, 1)
	go func() { tested <- fixture.service.testCycle(ctx) }()
	var qa domain.Stage
	for deadline := time.Now().Add(5 * time.Second); qa.State != domain.StageRunning; time.Sleep(5 * time.Millisecond) {
		if qa, _ = fixture.repository.GetStage(ctx, "qa"); time.Now().After(deadline) {
			t.Fatal("the Test step was not claimed")
		}
	}
	// No provider is set, so the hand-off fails once and waits for its next attempt. It was tried all the same.
	_ = fixture.service.handOffCycle(ctx)
	if draft, err := fixture.repository.GetStage(ctx, "draft"); err != nil || draft.Attempt != 2 {
		t.Fatalf("draft = %#v err=%v", draft, err)
	}
	if !fixture.service.renewStage(ctx, "qa", loopStages, 3*time.Hour) {
		t.Fatal("the lease of the waiting stage was not renewed")
	}
	if renewed, _ := fixture.repository.GetStage(ctx, "qa"); renewed.LeaseUntil == nil || time.Until(*renewed.LeaseUntil) < 2*time.Hour {
		t.Fatalf("lease = %v", renewed.LeaseUntil)
	}
	if fixture.service.renewStage(ctx, "qa", loopHandOff, time.Hour) || fixture.service.renewStage(ctx, "draft", loopHandOff, time.Hour) {
		t.Fatal("a stage of another owner, or one that does not run, was renewed")
	}
	stop()
	select {
	case <-tested:
	case <-time.After(5 * time.Second):
		t.Fatal("the waiting Test step outlived the service")
	}
}
