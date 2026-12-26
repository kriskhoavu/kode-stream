package harness

import (
	"context"
	"errors"
	"fmt"
	"log"
	"regexp"
	"strings"

	"kode-stream/internal/harness/application/queue"
	"kode-stream/internal/harness/domain"
)

// Events publish only after the commit, so no subscriber sees a rolled-back change.
func (s *Service) atomic(ctx context.Context, fn func(tx domain.Repository, record func(domain.Event) error) error) error {
	var stored []domain.Event
	err := s.repository.Atomic(ctx, func(tx domain.Repository) error {
		stored = stored[:0]
		return fn(tx, func(event domain.Event) error {
			if event.At.IsZero() {
				event.At = s.now()
			}
			saved, err := tx.AppendEvent(ctx, event)
			if err != nil {
				return err
			}
			stored = append(stored, saved)
			return s.enqueueFor(ctx, tx, saved)
		})
	})
	if err == nil {
		s.publish(stored...)
	}
	return err
}

func (s *Service) Sort(ctx context.Context) error {
	settings := s.settingsNow(ctx)
	tasks, err := s.repository.ListTasks(ctx, domain.TaskFilter{States: []domain.TaskState{domain.TaskDiscovered, domain.TaskRanked}, Limit: 1000})
	if err != nil {
		return err
	}
	all, err := s.repository.ListTasks(ctx, domain.TaskFilter{Limit: 1000})
	if err != nil {
		return err
	}
	idsByKey := map[string]string{}
	for _, task := range all {
		idsByKey[string(task.Source.Kind)+"\x00"+task.Source.Key] = task.ID
	}
	byWorkspace := map[string][]domain.Task{}
	for _, task := range tasks {
		byWorkspace[task.WorkspaceID] = append(byWorkspace[task.WorkspaceID], task)
	}
	now := s.now()
	for _, group := range byWorkspace {
		scored, err := s.rules.Rank(ctx, group, settings, now)
		if err != nil {
			return err
		}
		if s.reranker != nil && settings.Ranker.LLM.Enabled {
			reordered, err := s.reranker.Rerank(ctx, scored, settings)
			if err != nil {
				log.Printf("harness: the re-ranker kept the rules' order: %v", err)
			} else if len(reordered) == len(scored) {
				scored = reordered
			}
		}
		for _, entry := range scored {
			task := entry.Task
			expect := domain.Expect{State: string(task.State), Revision: task.Revision}
			changed := task.State == domain.TaskDiscovered || task.Score != entry.Score || strings.Join(task.ScoreReasons, "\x00") != strings.Join(entry.Reasons, "\x00")
			dependsOn := []string{}
			for _, key := range task.DependsOnKeys {
				if id, ok := idsByKey[string(task.Source.Kind)+"\x00"+key]; ok && id != task.ID {
					dependsOn = append(dependsOn, id)
				}
			}
			if strings.Join(dependsOn, ",") != strings.Join(task.DependsOn, ",") {
				changed = true
			}
			if !changed {
				continue
			}
			task.State = domain.TaskRanked
			task.Score = entry.Score
			task.ScoreReasons = entry.Reasons
			task.DependsOn = dependsOn
			task.UpdatedAt = now
			saved, err := s.repository.SaveTask(ctx, task, expect)
			if errors.Is(err, domain.ErrStateMoved) {
				continue
			}
			if err != nil {
				return err
			}
			s.emit(ctx, domain.Event{Kind: domain.EventTaskRanked, TaskID: saved.ID, Payload: payload(map[string]any{"score": saved.Score, "scoreReasons": saved.ScoreReasons, "state": saved.State})})
		}
	}
	s.wakeWork()
	return nil
}

func (s *Service) updateTask(ctx context.Context, id string, expectedRevision int64, change func(*domain.Task) error, events func(domain.Task) []domain.Event) (domain.Task, error) {
	var saved domain.Task
	err := s.atomic(ctx, func(tx domain.Repository, record func(domain.Event) error) error {
		task, err := tx.GetTask(ctx, id)
		if err != nil {
			return err
		}
		if task.Revision != expectedRevision {
			return domain.ErrStateMoved
		}
		if domain.TaskTerminal(task.State) {
			return domain.IllegalTransitionError{Entity: "task", From: string(task.State), To: "changed"}
		}
		expect := domain.Expect{State: string(task.State), Revision: task.Revision}
		if err := change(&task); err != nil {
			return err
		}
		task.UpdatedAt = s.now()
		saved, err = tx.SaveTask(ctx, task, expect)
		if err != nil {
			return err
		}
		for _, event := range events(saved) {
			if err := record(event); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return domain.Task{}, err
	}
	saved.Body = ""
	return saved, nil
}

// SQLite has one connection, so the settings are read before the transaction opens.
func (s *Service) rescore(settings domain.Settings, task *domain.Task) {
	score, reasons := s.rules.Score(*task, settings, s.now())
	task.Score = score
	task.ScoreReasons = reasons
}

func (s *Service) PinTask(ctx context.Context, id string, pinned bool, expectedRevision int64, actor domain.Actor) (domain.Task, error) {
	settings := s.settingsNow(ctx)
	return s.updateTask(ctx, id, expectedRevision, func(task *domain.Task) error {
		task.Pinned = pinned
		s.rescore(settings, task)
		return nil
	}, func(task domain.Task) []domain.Event {
		return []domain.Event{{Kind: domain.EventTaskPinned, TaskID: task.ID, Actor: actorOrNil(actor), Payload: payload(map[string]any{"pinned": task.Pinned, "score": task.Score})}}
	})
}

// A hand-set priority stays below a pin's weight.
const maxPriorityOverride = 500

func (s *Service) SetPriority(ctx context.Context, id string, override float64, expectedRevision int64, actor domain.Actor) (domain.Task, error) {
	if override < -maxPriorityOverride || override > maxPriorityOverride {
		return domain.Task{}, domain.Invalid("priorityOverride must be between -%d and %d", maxPriorityOverride, maxPriorityOverride)
	}
	settings := s.settingsNow(ctx)
	return s.updateTask(ctx, id, expectedRevision, func(task *domain.Task) error {
		task.PriorityOverride = override
		s.rescore(settings, task)
		return nil
	}, func(task domain.Task) []domain.Event {
		return []domain.Event{{Kind: domain.EventTaskRanked, TaskID: task.ID, Actor: actorOrNil(actor), Payload: payload(map[string]any{"priorityOverride": task.PriorityOverride, "score": task.Score, "scoreReasons": task.ScoreReasons})}}
	})
}

func (s *Service) SetTaskQuestions(ctx context.Context, id string, ask *bool, expectedRevision int64, actor domain.Actor) (domain.Task, error) {
	return s.updateTask(ctx, id, expectedRevision, func(task *domain.Task) error {
		if domain.TaskTerminal(task.State) {
			return domain.Invalid("the task is finished")
		}
		task.AskQuestions = ask
		return nil
	}, func(task domain.Task) []domain.Event {
		return []domain.Event{{Kind: domain.EventTaskUpdated, TaskID: task.ID, Actor: actorOrNil(actor), Payload: payload(map[string]any{"askQuestions": task.AskQuestions})}}
	})
}

type StartTaskInput struct {
	ExpectedRevision int64
	IdempotencyKey   string
	// Plan is the finished plan the run starts from. Without one the task keeps the plan it holds.
	Plan *domain.TaskPlan
	// AskQuestions says whether the task's agents may ask. Without it the task keeps its own choice.
	AskQuestions *bool
}

// StartTask checks the plan it is given before it takes the start.
func (s *Service) StartTask(ctx context.Context, id string, input StartTaskInput, actor domain.Actor, channel domain.Channel) (domain.Task, error) {
	idempotencyKey := strings.TrimSpace(input.IdempotencyKey)
	if len(idempotencyKey) > 200 {
		return domain.Task{}, domain.Invalid("idempotencyKey is longer than 200 characters")
	}
	if idempotencyKey != "" {
		if approval, found, err := s.repository.FindApprovalByIdempotencyKey(ctx, idempotencyKey); err != nil {
			return domain.Task{}, err
		} else if found {
			if approval.Gate != domain.GateStart || approval.TaskID != id {
				return domain.Task{}, domain.Invalid("idempotencyKey was used for another decision")
			}
			task, err := s.repository.GetTask(ctx, id)
			task.Body = ""
			return task, err
		}
	}
	var plan *domain.TaskPlan
	if input.Plan != nil {
		task, err := s.repository.GetTask(ctx, id)
		if err != nil {
			return domain.Task{}, err
		}
		if plan, err = s.checkPlan(ctx, task.WorkspaceID, task.Source.Key, *input.Plan); err != nil {
			return domain.Task{}, err
		}
	}
	if channel == "" {
		channel = domain.ChannelDashboard
	}
	settings := s.settingsNow(ctx)
	var saved domain.Task
	err := s.atomic(ctx, func(tx domain.Repository, record func(domain.Event) error) error {
		task, err := tx.GetTask(ctx, id)
		if err != nil {
			return err
		}
		if task.Revision != input.ExpectedRevision {
			return domain.ErrStateMoved
		}
		if !domain.TaskStartable(task.State) {
			return domain.IllegalTransitionError{Entity: "task", From: string(task.State), To: "started"}
		}
		requested := task.StartRequested && task.State != domain.TaskCancelled
		if requested && plan == nil && input.AskQuestions == nil {
			saved = task
			return nil
		}
		expect := domain.Expect{State: string(task.State), Revision: task.Revision}
		if plan != nil {
			task.Plan = plan
		}
		if input.AskQuestions != nil {
			task.AskQuestions = input.AskQuestions
		}
		if requested {
			task.UpdatedAt = s.now()
			if saved, err = tx.SaveTask(ctx, task, expect); err != nil {
				return err
			}
			return record(choicesHeld(saved, actor))
		}
		task.StartRequested = true
		if task.State == domain.TaskDiscovered || task.State == domain.TaskCancelled {
			task.State = domain.TaskRanked
			task.Note = ""
			s.rescore(settings, &task)
		}
		now := s.now()
		task.UpdatedAt = now
		if saved, err = tx.SaveTask(ctx, task, expect); err != nil {
			return err
		}
		approval := domain.Approval{ID: domain.NewID("apr"), TaskID: task.ID, SourceKey: task.Source.Key, Title: task.Title, Gate: domain.GateStart, State: domain.ApprovalApproved, RequestedAt: now, DecidedAt: &now, DecidedBy: &actor, Channel: channel, IdempotencyKey: idempotencyKey}
		if err := tx.InsertApproval(ctx, approval); err != nil {
			return err
		}
		if err := record(domain.Event{Kind: domain.EventApprovalDecided, TaskID: task.ID, ApprovalID: approval.ID, Actor: actorOrNil(actor), Payload: payload(map[string]any{"gate": approval.Gate, "decision": "approve", "channel": channel})}); err != nil {
			return err
		}
		return record(domain.Event{Kind: domain.EventTaskUpdated, TaskID: task.ID, Actor: actorOrNil(actor), Payload: payload(map[string]any{"state": saved.State, "startRequested": true, "plan": saved.Plan, "askQuestions": saved.AskQuestions})})
	})
	if err != nil {
		return domain.Task{}, err
	}
	saved.Body = ""
	s.wakeWork()
	return saved, nil
}

// choicesHeld tells what a task's next run starts with.
func choicesHeld(task domain.Task, actor domain.Actor) domain.Event {
	return domain.Event{Kind: domain.EventTaskUpdated, TaskID: task.ID, Actor: actorOrNil(actor), Payload: payload(map[string]any{"state": task.State, "plan": task.Plan, "askQuestions": task.AskQuestions})}
}

var commitName = regexp.MustCompile(`^[0-9a-fA-F]{7,64}$`)

// checkPlan refuses a plan that is no plan folder of the key, or a commit that does not hold it. It answers with the
// commit's full name and the branch that shows the plan.
func (s *Service) checkPlan(ctx context.Context, workspaceID, key string, plan domain.TaskPlan) (*domain.TaskPlan, error) {
	folder := strings.TrimSuffix(strings.TrimSpace(plan.Path), "/")
	notFound := domain.PlanError{Kind: domain.ErrPlanNotFound, Message: fmt.Sprintf("%q is not a plan folder of %s.", folder, key)}
	if s.plans == nil || s.workspaces == nil || s.worktrees == nil || folder == "" {
		return nil, notFound
	}
	workspace, found, err := s.workspaces.Get(workspaceID)
	if err != nil {
		return nil, err
	}
	if !found {
		return nil, notFound
	}
	branch, found, err := s.plans.PlanAt(ctx, workspaceID, key, folder)
	if err != nil {
		return nil, err
	}
	if !found {
		return nil, notFound
	}
	commit := strings.TrimSpace(plan.Commit)
	if commitName.MatchString(commit) {
		if full, held := s.worktrees.HoldingCommit(ctx, workspace, commit, folder); held {
			return &domain.TaskPlan{Path: folder, Commit: full, Branch: branch}, nil
		}
	}
	return nil, domain.PlanError{Kind: domain.ErrPlanNotCommitted, Message: fmt.Sprintf("Commit %q does not hold %s. Commit the plan, then start again.", commit, folder)}
}

func (s *Service) PollNow(ctx context.Context, workspaceID string) ([]SourceHealth, error) {
	if s.poller == nil {
		return []SourceHealth{}, nil
	}
	settings := s.settingsNow(ctx)
	if workspaceID != "" {
		if _, ok := settings.Workspace(workspaceID); !ok {
			return nil, domain.Invalid("workspace %s has no headless sources", workspaceID)
		}
	}
	polled, err := s.poller.Poll(ctx, settings, workspaceID)
	if err != nil {
		return nil, err
	}
	s.answerFromSource(ctx)
	out := make([]SourceHealth, 0, len(polled))
	for _, health := range polled {
		out = append(out, SourceHealth{WorkspaceID: health.WorkspaceID, Kind: string(health.Kind), LastPolledAt: health.LastPolledAt, Found: health.Found, Added: health.Added, LastError: health.LastError})
	}
	if err := s.Sort(ctx); err != nil {
		return out, err
	}
	return out, nil
}

func (s *Service) SetRolePaused(ctx context.Context, key domain.RoleKey, paused bool, actor domain.Actor) (RoleHealth, error) {
	if !domain.ValidRoleKey(key) {
		return RoleHealth{}, domain.ErrNotFound
	}
	var saved domain.Settings
	var err error
	for attempt := 0; attempt < 3; attempt++ {
		settings := s.settingsNow(ctx)
		if settings.Paused == nil {
			settings.Paused = map[domain.RoleKey]bool{}
		}
		if paused {
			settings.Paused[key] = true
		} else {
			delete(settings.Paused, key)
		}
		saved, err = s.repository.SaveSettings(ctx, settings, settings.Revision)
		if !errors.Is(err, domain.ErrStateMoved) {
			break
		}
	}
	if err != nil {
		return RoleHealth{}, err
	}
	kind := domain.EventRoleResumed
	if paused {
		kind = domain.EventRolePaused
		s.cancelPausedRole(key)
	}
	s.emit(ctx, domain.Event{Kind: kind, Actor: actorOrNil(actor), Payload: payload(map[string]any{"role": key})})
	if !paused {
		s.wakeWork()
		if key == domain.RoleKeyScout {
			wake(s.pollWake)
		}
		if key == domain.RoleKeySorter {
			wake(s.sortWake)
		}
	}
	status, err := s.Status(ctx)
	if err != nil {
		return RoleHealth{}, err
	}
	for _, role := range status.Roles {
		if role.Role == key {
			role.Paused = saved.Paused[key]
			return role, nil
		}
	}
	return RoleHealth{Role: key, Paused: paused}, nil
}

func boundedText(value string, limit int) string {
	if len(value) <= limit {
		return value
	}
	runes := []rune(value)
	for len(string(runes)) > limit {
		runes = runes[:len(runes)-1]
	}
	return string(runes)
}

var _ queue.Ranker = queue.RuleRanker{}

func (s *Service) MoveBefore(ctx context.Context, id, beforeID string, expectedRevision int64, actor domain.Actor) (domain.Task, error) {
	if beforeID == id {
		return domain.Task{}, domain.Invalid("a task cannot move before itself")
	}
	above, err := s.repository.GetTask(ctx, beforeID)
	if err != nil {
		return domain.Task{}, err
	}
	task, err := s.repository.GetTask(ctx, id)
	if err != nil {
		return domain.Task{}, err
	}
	override := task.PriorityOverride + (above.Score + 0.5 - task.Score)
	override = max(-maxPriorityOverride, min(maxPriorityOverride, override))
	return s.SetPriority(ctx, id, override, expectedRevision, actor)
}

type CreateTaskInput struct {
	WorkspaceID    string
	Key            string
	Title          string
	Body           string
	URL            string
	StartNow       bool
	IdempotencyKey string
	// Plan is the finished plan the task's run starts from.
	Plan *domain.TaskPlan
	// AskQuestions says whether the task's agents may ask. Without it the settings decide.
	AskQuestions *bool
}

func (s *Service) CreateTask(ctx context.Context, input CreateTaskInput, actor domain.Actor, channel domain.Channel) (domain.Task, error) {
	key := strings.TrimSpace(input.Key)
	if key == "" {
		return domain.Task{}, domain.Invalid("a Jira key is required")
	}
	workspaceID := strings.TrimSpace(input.WorkspaceID)
	if workspaceID == "" {
		return domain.Task{}, domain.Invalid("a workspace is required")
	}
	if s.workspaces != nil {
		if _, found, err := s.workspaces.Get(workspaceID); err != nil {
			return domain.Task{}, err
		} else if !found {
			return domain.Task{}, domain.Invalid("workspace %s is not registered", workspaceID)
		}
	}
	title := boundedText(strings.TrimSpace(input.Title), 1024)
	if title == "" {
		title = key
	}
	existing, found, err := s.repository.FindTaskBySource(ctx, "", domain.SourceJira, key)
	if err != nil {
		return domain.Task{}, err
	}
	var plan *domain.TaskPlan
	if input.Plan != nil && (!found || domain.TaskStartable(existing.State) && existing.WorkspaceID == workspaceID) {
		if plan, err = s.checkPlan(ctx, workspaceID, key, *input.Plan); err != nil {
			return domain.Task{}, err
		}
	}
	var task domain.Task
	switch {
	case found && domain.TaskTerminal(existing.State):
		return domain.Task{}, domain.Invalid("%s already ran headless and does not reopen", key)
	case found && existing.WorkspaceID != workspaceID:
		return domain.Task{}, domain.Invalid("%s is in the queue of another workspace", key)
	case found:
		task = existing
	default:
		now := s.now()
		settings := s.settingsNow(ctx)
		task = domain.Task{
			ID: domain.NewID("tsk"), WorkspaceID: workspaceID, Source: domain.Source{Kind: domain.SourceJira, Key: boundedText(key, 256), URL: boundedText(strings.TrimSpace(input.URL), 2048), Labels: []string{}},
			Title: title, Body: boundedText(input.Body, domain.MaxTaskBodyBytes), State: domain.TaskRanked, ScoreReasons: []string{}, DependsOn: []string{},
			Plan: plan, AskQuestions: input.AskQuestions, DiscoveredAt: now, UpdatedAt: now,
		}
		s.rescore(settings, &task)
		if err := s.repository.InsertTask(ctx, task); err != nil {
			return domain.Task{}, err
		}
		s.emit(ctx, domain.Event{Kind: domain.EventTaskDiscovered, TaskID: task.ID, Actor: actorOrNil(actor), Payload: payload(map[string]any{"state": task.State, "sourceKey": task.Source.Key, "title": task.Title, "from": "card"})})
	}
	switch {
	case !domain.TaskStartable(task.State), plan == nil && input.AskQuestions == nil && (!input.StartNow || task.StartRequested && task.State != domain.TaskCancelled):
		task.Body = ""
		return task, nil
	case input.StartNow:
		return s.StartTask(ctx, task.ID, StartTaskInput{ExpectedRevision: task.Revision, IdempotencyKey: input.IdempotencyKey, Plan: plan, AskQuestions: input.AskQuestions}, actor, channel)
	case !found:
		task.Body = ""
		return task, nil
	}
	return s.updateTask(ctx, task.ID, task.Revision, func(task *domain.Task) error {
		if plan != nil {
			task.Plan = plan
		}
		if input.AskQuestions != nil {
			task.AskQuestions = input.AskQuestions
		}
		return nil
	}, func(task domain.Task) []domain.Event { return []domain.Event{choicesHeld(task, actor)} })
}
