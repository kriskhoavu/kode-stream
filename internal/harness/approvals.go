package harness

import (
	"context"
	"errors"
	"log"
	"strings"
	"time"

	"kode-stream/internal/common/models"
	"kode-stream/internal/harness/domain"
)

type Decision string

const (
	DecisionApprove Decision = "approve"
	DecisionReject  Decision = "reject"
	DecisionReplan  Decision = "replan"
)

type DecideInput struct {
	Decision         Decision
	Reason           string
	IdempotencyKey   string
	ExpectedRevision *int64
	RequestID        string
	Actor            domain.Actor
	Channel          domain.Channel

	// Decide sets reviewedHead. A caller never does.
	reviewedHead string
}

type AlreadyDecidedError struct{ Approval domain.Approval }

func (e AlreadyDecidedError) Error() string { return domain.ErrAlreadyDecided.Error() }
func (e AlreadyDecidedError) Unwrap() error { return domain.ErrAlreadyDecided }

func (s *Service) Decide(ctx context.Context, approvalID string, input DecideInput) (domain.Approval, error) {
	input.IdempotencyKey = strings.TrimSpace(input.IdempotencyKey)
	input.Reason = boundedText(strings.TrimSpace(input.Reason), domain.MaxSummaryChars)
	if input.IdempotencyKey == "" || len(input.IdempotencyKey) > 200 {
		return domain.Approval{}, domain.Invalid("idempotencyKey is required and at most 200 characters")
	}
	if input.Decision != DecisionApprove && input.Decision != DecisionReject && input.Decision != DecisionReplan {
		return domain.Approval{}, domain.Invalid("decision must be approve, reject or replan")
	}
	if input.Decision != DecisionApprove && input.Reason == "" {
		return domain.Approval{}, domain.Invalid("a reason is required to ask for changes")
	}
	if input.Channel == "" {
		input.Channel = domain.ChannelDashboard
	}
	if recorded, found, err := s.repository.FindApprovalByIdempotencyKey(ctx, input.IdempotencyKey); err != nil {
		return domain.Approval{}, err
	} else if found {
		if recorded.ID != approvalID {
			return domain.Approval{}, domain.Invalid("idempotencyKey was used for another decision")
		}
		return recorded, nil
	}
	settings := s.settingsNow(ctx)
	input.reviewedHead = s.commitReview(ctx, approvalID)
	if input.Decision == DecisionApprove {
		s.commitApprovedPlan(ctx, approvalID)
	}
	var decided domain.Approval
	err := s.atomic(ctx, func(tx domain.Repository, record func(domain.Event) error) error {
		approval, err := tx.GetApproval(ctx, approvalID)
		if err != nil {
			return err
		}
		if approval.State != domain.ApprovalRequested {
			return AlreadyDecidedError{Approval: approval}
		}
		if input.ExpectedRevision != nil && *input.ExpectedRevision != approval.Revision {
			return domain.ErrStateMoved
		}
		expect := domain.Expect{State: string(approval.State), Revision: approval.Revision}
		now := s.now()
		if input.Decision == DecisionReplan && approval.Gate != domain.GateReview {
			return domain.Invalid("replan answers Review only")
		}
		approval.State = domain.ApprovalApproved
		if input.Decision != DecisionApprove {
			approval.State = domain.ApprovalRejected
		}
		actor := input.Actor
		approval.DecidedAt, approval.DecidedBy, approval.Channel, approval.Reason = &now, &actor, input.Channel, input.Reason
		approval.IdempotencyKey, approval.RequestID = input.IdempotencyKey, boundedText(input.RequestID, 200)
		if decided, err = tx.SaveApproval(ctx, approval, expect); err != nil {
			return err
		}
		if err := record(domain.Event{Kind: domain.EventApprovalDecided, TaskID: approval.TaskID, RunID: approval.RunID, StageID: approval.StageID, ApprovalID: approval.ID, Actor: actorOrNil(actor), Payload: payload(map[string]any{"gate": approval.Gate, "decision": input.Decision, "channel": input.Channel, "reason": input.Reason, "decidedBy": actor.DisplayName})}); err != nil {
			return err
		}
		return s.applyDecision(ctx, tx, record, settings, decided, input)
	})
	if err != nil {
		var already AlreadyDecidedError
		if errors.As(err, &already) {
			return already.Approval, err
		}
		return domain.Approval{}, err
	}
	s.wakeWork()
	return decided, nil
}

// The plan is committed so that each builder's changes are measured against it. The commit comes before the
// decision is recorded: the decision moves the run to Build and tells the board, which then reads the plan from the
// run's branch, and it queues the builder, which must not start in a tree that a commit is still taking.
func (s *Service) commitApprovedPlan(ctx context.Context, approvalID string) {
	approval, err := s.repository.GetApproval(ctx, approvalID)
	if err != nil || approval.Gate != domain.GatePlan || approval.State != domain.ApprovalRequested {
		return
	}
	run, err := s.repository.GetRun(ctx, approval.RunID)
	if err != nil {
		return
	}
	if commit, err := s.commitRun(ctx, run, "Plan "); err != nil {
		log.Printf("harness: commit the plan of run %s: %v", run.ID, err)
	} else if commit != "" {
		s.emit(ctx, domain.Event{Kind: domain.EventStageRound, TaskID: run.TaskID, RunID: run.ID, Payload: payload(map[string]any{"kind": domain.StagePlan, "commit": commit})})
	}
}

func (s *Service) applyDecision(ctx context.Context, tx domain.Repository, record func(domain.Event) error, settings domain.Settings, approval domain.Approval, input DecideInput) error {
	if approval.RunID == "" || approval.StageID == "" {
		return nil
	}
	st, err := s.loadStep(ctx, tx, record, settings, approval.RunID, approval.StageID)
	if err != nil {
		return err
	}
	approve := input.Decision == DecisionApprove
	switch approval.Gate {
	case domain.GateQuestion:
		if st.stage.State != domain.StageAwaitingApproval || st.run.State != domain.RunRunning {
			return domain.IllegalTransitionError{Entity: "stage", From: string(st.stage.State), To: "answered"}
		}
		if !approve {
			return s.cancelInTx(st, "Stopped at a question: "+input.Reason)
		}
		if input.Reason == "" {
			return domain.Invalid("an answer is required to continue")
		}
		st.task.NeedsYou = false
		st.stage.State = domain.StageRunning
		role := approval.Context.Role
		if role == "" {
			role = domain.RolePlanner
			if st.stage.Kind == domain.StageImplement {
				role = domain.RoleCoder
			}
		}
		st.stage.Answers = append(st.stage.Answers, domain.Answer{Role: role, Round: st.stage.Round, Questions: approval.Context.Questions, Answer: input.Reason, By: nonEmptyName(input.Actor)})
		st.enqueue(role, false)
		st.event(domain.EventStageRound, st.stage.ID, map[string]any{"kind": st.stage.Kind, "round": st.stage.Round, "answered": true, "role": role})
		return st.save()
	case domain.GateClarify:
		return s.applyClarify(st, approval, input)
	case domain.GateReview:
		if st.stage.State != domain.StageAwaitingApproval || st.run.State != domain.RunRunning {
			return domain.IllegalTransitionError{Entity: "stage", From: string(st.stage.State), To: "decided"}
		}
		st.task.NeedsYou = false
		return s.applyReview(st, input)
	case domain.GatePlan:
		if st.stage.State != domain.StageAwaitingApproval || st.run.State != domain.RunRunning {
			return domain.IllegalTransitionError{Entity: "stage", From: string(st.stage.State), To: "decided"}
		}
		st.task.NeedsYou = false
		if approve {
			st.pass()
			return st.save()
		}
		st.stage.Findings = append(st.stage.Findings, domain.Finding{Severity: "blocking", Title: "Changes asked by " + nonEmptyName(input.Actor), Detail: input.Reason})
		st.block("Changes were asked for: " + input.Reason)
		return st.save()
	case domain.GateResume:
		if st.run.State != domain.RunBlocked {
			return domain.IllegalTransitionError{Entity: "run", From: string(st.run.State), To: "resumed"}
		}
		if !approve {
			return s.cancelInTx(st, "Not resumed: "+input.Reason)
		}
		st.run.State, st.run.FailureReason = domain.RunRunning, ""
		st.task.State, st.task.NeedsYou = domain.TaskRunning, false
		resumed := domain.NewStage(st.run.ID, resumeStageKind(st.stage.Kind), st.stage.Ordinal)
		for _, finding := range st.stage.Findings {
			if finding.Round == 0 || finding.Round == st.stage.Round {
				finding.Round = 0
				resumed.Findings = append(resumed.Findings, finding)
			}
		}
		if input.Reason != "" {
			resumed.Findings = append(resumed.Findings, domain.Finding{Severity: "advisory", Title: "Note from " + nonEmptyName(input.Actor), Detail: input.Reason})
		}
		st.enter(&resumed)
		st.newStages = append(st.newStages, resumed)
		st.event(domain.EventRunStarted, resumed.ID, map[string]any{"resumed": true, "stage": resumed.Kind})
		return st.save()
	}
	return nil
}

func resumeStageKind(kind domain.StageKind) domain.StageKind {
	if kind == domain.StagePlanApproval {
		return domain.StagePlan
	}
	return kind
}

func nonEmptyName(actor domain.Actor) string {
	if actor.DisplayName != "" {
		return actor.DisplayName
	}
	if actor.ActorID != "" {
		return actor.ActorID
	}
	return "a person"
}

func (s *Service) DecideRun(ctx context.Context, runID string, input DecideInput) (domain.Approval, error) {
	if recorded, found, err := s.repository.FindApprovalByIdempotencyKey(ctx, strings.TrimSpace(input.IdempotencyKey)); err == nil && found && recorded.RunID == runID {
		return recorded, nil
	}
	waiting, err := s.repository.ListApprovals(ctx, domain.ApprovalFilter{RunID: runID, States: []domain.ApprovalState{domain.ApprovalRequested}, Limit: 2})
	if err != nil {
		return domain.Approval{}, err
	}
	if len(waiting) == 0 {
		if _, err := s.repository.GetRun(ctx, runID); err != nil {
			return domain.Approval{}, err
		}
		return domain.Approval{}, domain.ErrNotFound
	}
	return s.Decide(ctx, waiting[0].ID, input)
}

func (s *Service) CostSummary(ctx context.Context, groupBy domain.CostGroup, from, to time.Time) (domain.CostSummary, error) {
	if groupBy == "" {
		groupBy = domain.CostByDay
	}
	if to.IsZero() {
		to = startOfDay(s.now()).Add(24 * time.Hour)
	}
	if from.IsZero() {
		from = to.Add(-30 * 24 * time.Hour)
	}
	if !from.Before(to) {
		return domain.CostSummary{}, domain.Invalid("from must be before to")
	}
	summary, err := s.repository.CostSummary(ctx, domain.CostQuery{GroupBy: groupBy, From: from, To: to})
	if err != nil {
		return summary, err
	}
	if groupBy == domain.CostByRun {
		for i, row := range summary.Rows {
			if run, err := s.repository.GetRun(ctx, row.Key); err == nil {
				summary.Rows[i].Label = run.SourceKey + " · " + run.Title
			}
		}
	}
	summary.TotalUSD = roundCents(summary.TotalUSD)
	return summary, nil
}

// The reviewer's changes are committed before the decision, so a hand-off carries them.
func (s *Service) commitReview(ctx context.Context, approvalID string) string {
	approval, err := s.repository.GetApproval(ctx, approvalID)
	if err != nil || approval.Gate != domain.GateReview || approval.State != domain.ApprovalRequested {
		return ""
	}
	run, err := s.repository.GetRun(ctx, approval.RunID)
	if err != nil {
		return ""
	}
	if commit, err := s.commitRun(ctx, run, "Apply the review of "); err != nil {
		log.Printf("harness: commit the review of run %s: %v", run.ID, err)
	} else if commit != "" {
		s.record(ctx, run, "harness.commit", models.AuditStatusSuccess, "Committed the changes made in Review", nil)
	}
	return s.worktreeHead(ctx, run)
}

func (s *Service) worktreeHead(ctx context.Context, run domain.Run) string {
	if s.worktrees == nil || run.WorktreePath == "" {
		return ""
	}
	head, err := s.worktrees.Head(ctx, run.WorktreePath)
	if err != nil {
		return ""
	}
	return head
}

func (s *Service) applyReview(st *step, input DecideInput) error {
	if input.Decision == DecisionApprove {
		tested := ""
		if stages, err := st.tx.ListStages(st.ctx, st.run.ID); err == nil {
			for _, stage := range stages {
				if stage.Kind == domain.StageQA && stage.LastGate != nil && stage.LastGate.Passed {
					tested = stage.LastGate.Head
				}
			}
		}
		if input.reviewedHead == tested {
			st.pass()
			return st.save()
		}
		st.close()
		retest := domain.NewStage(st.run.ID, domain.StageQA, st.stage.Ordinal+1)
		retest.Reviewed = true
		st.enter(&retest)
		st.newStages = append(st.newStages, retest)
		return st.save()
	}
	kind, where := domain.StageImplement, "Build"
	if input.Decision == DecisionReplan {
		kind, where = domain.StagePlan, "Plan"
	}
	st.stage.Findings = append(st.stage.Findings, domain.Finding{Severity: "advisory", Title: "Sent back to " + where + " by " + nonEmptyName(input.Actor), Detail: input.Reason})
	st.close()
	again := domain.NewStage(st.run.ID, kind, st.stage.Ordinal+1)
	again.Findings = []domain.Finding{{Severity: "blocking", Title: "Asked in Review by " + nonEmptyName(input.Actor), Detail: input.Reason}}
	st.enter(&again)
	st.newStages = append(st.newStages, again)
	st.event(domain.EventStageRound, st.stage.ID, map[string]any{"kind": st.stage.Kind, "sentBackTo": kind})
	return st.save()
}
