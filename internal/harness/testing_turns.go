package harness

import (
	"context"
	"errors"
	"time"

	"kode-stream/internal/harness/domain"
)

// runTests runs the test commands in the run's worktree, up to passes times, when the run has its turn. It says false
// when the run got no turn.
func (s *Service) runTests(ctx context.Context, run domain.Run, commands []string, passes int, lease time.Duration, keep func() bool) (*domain.GateRun, bool) {
	gate := &domain.GateRun{Passed: true}
	if len(commands) == 0 {
		return gate, true
	}
	release, held := s.holdTests(ctx, run.WorkspaceID, keep)
	if !held {
		return nil, false
	}
	defer release()
	for pass := 0; pass < passes && gate.Passed; pass++ {
		gate = runGate(ctx, run.WorktreePath, commands, lease)
	}
	return gate, true
}

// holdTests gives a run its turn at the test commands of its workspace. The commands of two runs never overlap, because
// a repository's tests may use one port, database or container. The wait may be long, so keep renews the caller's lease:
// while it waits, and once more when its turn comes. When keep says that the work is no longer the caller's, or the
// service stops, the run gets no turn.
func (s *Service) holdTests(ctx context.Context, workspaceID string, keep func() bool) (release func(), held bool) {
	s.testingMu.Lock()
	turn, ok := s.testing[workspaceID]
	if !ok {
		turn = make(chan struct{}, 1)
		s.testing[workspaceID] = turn
	}
	s.testingMu.Unlock()
	renew := time.NewTicker(heartbeatEvery)
	defer renew.Stop()
	for {
		select {
		case turn <- struct{}{}:
			if ctx.Err() != nil || !keep() {
				<-turn
				return nil, false
			}
			return func() { <-turn }, true
		case <-renew.C:
			if !keep() {
				return nil, false
			}
		case <-ctx.Done():
			return nil, false
		}
	}
}

// renewStage extends the lease of a stage that owner still works on. It says false when the stage is no longer owner's.
func (s *Service) renewStage(ctx context.Context, stageID, owner string, lease time.Duration) bool {
	for attempt := 0; attempt < 3; attempt++ {
		stage, err := s.repository.GetStage(ctx, stageID)
		if err != nil || stage.State != domain.StageRunning || stage.LeaseOwner != owner {
			return false
		}
		expect := domain.Expect{State: string(stage.State), Revision: stage.Revision}
		until := s.now().Add(lease)
		stage.LeaseUntil = &until
		if _, err := s.repository.SaveStage(ctx, stage, expect); err == nil {
			return true
		} else if !errors.Is(err, domain.ErrStateMoved) {
			return false
		}
	}
	return false
}
