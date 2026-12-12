package harness

import (
	"context"
	"fmt"
	"kode-stream/internal/common/environ"
	"strconv"
	"strings"
	"time"

	"kode-stream/internal/harness/domain"
	"kode-stream/internal/harness/ports"
)

const EnvDailyBudget = "KODE_STREAM_HARNESS_DAILY_BUDGET_USD"

// EngineCredentials names the variables each engine authenticates with on a server.
// A headless server needs exactly one of them per engine a workspace uses. An engine missing here needs none.
var EngineCredentials = map[string][]string{
	"claudecode": {"CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX"},
	"codex":      {"OPENAI_API_KEY"},
	"opencode":   {"ANTHROPIC_API_KEY", "OPENAI_API_KEY"},
}

// A subscription token pays a flat fee, so the cost an engine reports for it is an estimate.
var subscriptionCredentials = map[string]bool{"CLAUDE_CODE_OAUTH_TOKEN": true}

// The words a CLI prints when its credential is refused.
var authFailureMarks = []string{"authentication_error", "authentication failed", "invalid x-api-key", "invalid api key", "incorrect api key", "invalid bearer token", "not logged in", "please run /login", "oauth token has expired", "401 unauthorized", "status code 401", "\"status\":401"}

// BudgetStatus is the daily stop on billed cost. Running agents finish after it is reached.
type BudgetStatus struct {
	DailyUSD       float64 `json:"dailyUsd"`
	BilledTodayUSD float64 `json:"billedTodayUsd"`
	Reached        bool    `json:"reached"`
}

// DailyBudget reads the daily stop. Unset is no stop.
func DailyBudget(getenv func(string) string) (float64, error) {
	value := strings.TrimSpace(getenv(EnvDailyBudget))
	if value == "" {
		return 0, nil
	}
	budget, err := strconv.ParseFloat(value, 64)
	if err != nil || budget <= 0 {
		return 0, fmt.Errorf("%s must be a positive number of US dollars", EnvDailyBudget)
	}
	return budget, nil
}

func (s *Service) getenv(name string) string {
	if s.config.Getenv != nil {
		return s.config.Getenv(name)
	}
	return environ.Get(name)
}

// credentialsFound returns the names, never the values, of the credentials set for an engine.
func (s *Service) credentialsFound(engineID string) []string {
	found := []string{}
	for _, name := range EngineCredentials[engineID] {
		if strings.TrimSpace(s.getenv(name)) != "" {
			found = append(found, name)
		}
	}
	return found
}

// engineProblem says why an engine may not start. Only a headless server checks credentials and stops on a refused one.
func (s *Service) engineProblem(engineID string) string {
	if !s.config.Headless {
		return ""
	}
	s.mu.Lock()
	reason := s.unavailable[engineID]
	s.mu.Unlock()
	if reason != "" {
		return reason
	}
	names, ok := EngineCredentials[engineID]
	if !ok {
		return ""
	}
	found := s.credentialsFound(engineID)
	switch len(found) {
	case 1:
		return ""
	case 0:
		return fmt.Sprintf("Engine %s has no credential. Set one of %s.", engineID, strings.Join(names, ", "))
	default:
		return fmt.Sprintf("Engine %s has %d credentials: %s. Keep one.", engineID, len(found), strings.Join(found, ", "))
	}
}

// blockedEngines lists the engines whose agent runs stay queued.
func (s *Service) blockedEngines() []string {
	blocked := []string{}
	for _, engine := range s.engineList {
		if s.engineProblem(engine.ID()) != "" {
			blocked = append(blocked, engine.ID())
		}
	}
	return blocked
}

// costBasis is billed when the engine authenticates with an API account. A CLI picks such a credential over a
// subscription token. A subscription token, or the CLI's own sign-in, is estimated.
func (s *Service) costBasis(engineID string) domain.CostBasis {
	for _, name := range s.credentialsFound(engineID) {
		if !subscriptionCredentials[name] {
			return domain.CostBilled
		}
	}
	return domain.CostEstimated
}

func authFailure(result ports.Result) bool {
	text := strings.ToLower(result.FinalText + "\n" + result.Stderr)
	for _, mark := range authFailureMarks {
		if strings.Contains(text, mark) {
			return true
		}
	}
	return false
}

// markEngineUnavailable stops dispatch on an engine until restart, and tells the webhook once.
func (s *Service) markEngineUnavailable(ctx context.Context, engineID string) {
	if !s.config.Headless {
		return
	}
	reason := fmt.Sprintf("Engine %s failed authentication. Set a new credential and restart Kode Stream.", engineID)
	s.mu.Lock()
	if s.unavailable[engineID] != "" {
		s.mu.Unlock()
		return
	}
	s.unavailable[engineID] = reason
	s.detections = nil
	s.mu.Unlock()
	s.emit(ctx, domain.Event{Kind: domain.EventEngineUnavailable, Payload: payload(map[string]any{"engine": engineID, "reason": reason})})
}

func (s *Service) budget(ctx context.Context) (*BudgetStatus, error) {
	if s.config.DailyBudgetUSD <= 0 {
		return nil, nil
	}
	dayStart := startOfDay(s.now())
	cost, err := s.repository.CostSummary(ctx, domain.CostQuery{GroupBy: domain.CostByDay, From: dayStart, To: dayStart.Add(24 * time.Hour), Basis: domain.CostBilled})
	if err != nil {
		return nil, err
	}
	return &BudgetStatus{DailyUSD: s.config.DailyBudgetUSD, BilledTodayUSD: cost.TotalUSD, Reached: cost.TotalUSD >= s.config.DailyBudgetUSD}, nil
}

// usedEngines lists the engines any workspace's model policy names.
func usedEngines(settings domain.Settings) map[string]bool {
	used := map[string]bool{}
	policies := []domain.ModelPolicy{settings.ModelPolicy}
	for _, workspace := range settings.Workspaces {
		policies = append(policies, settings.For(workspace.WorkspaceID).ModelPolicy)
	}
	for _, policy := range policies {
		for _, role := range policy.Roles {
			if role.Engine != "" {
				used[role.Engine] = true
			}
		}
	}
	return used
}
