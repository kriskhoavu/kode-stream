package harness

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"time"

	"kode-stream/internal/harness/domain"
	"kode-stream/internal/harness/ports"
	"kode-stream/internal/harness/profiles"
)

const EnvDailyBudget = "KODE_STREAM_HARNESS_DAILY_BUDGET_USD"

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

// profileOf finds the profile an engine runs on. "" is the CLI's own sign-in, which only Local mode allows. The
// problem says why a run on the engine does not start, and names fields, never a value.
func (s *Service) profileOf(engineID string) (string, string) {
	id, err := s.profiles.Resolve("", engineID)
	if err != nil {
		return "", fmt.Sprintf("Engine %s: %s.", engineID, err.Error())
	}
	if id == "" {
		if s.config.Headless {
			return "", s.profiles.NoProfile(engineID)
		}
		return "", ""
	}
	return id, s.profiles.Problem(id)
}

// engineProblem says why an engine may not start.
func (s *Service) engineProblem(engineID string) string {
	_, problem := s.profileOf(engineID)
	return problem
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

// costBasis is billed when the run's profile bills an account. A subscription profile, or the CLI's own sign-in, is
// an estimate.
func (s *Service) costBasis(profileID string) domain.CostBasis {
	if profileID != "" && s.profiles.Billing(profileID) == profiles.Billed {
		return domain.CostBilled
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

// stopProfile stops dispatch on a profile whose credential the provider refused, until restart, and tells the
// webhook once. The CLI's own sign-in has no profile to stop.
func (s *Service) stopProfile(ctx context.Context, engineID, profileID string) {
	if !s.config.Headless || profileID == "" || !s.profiles.Stop(profileID) {
		return
	}
	s.emit(ctx, domain.Event{Kind: domain.EventEngineUnavailable, Payload: payload(map[string]any{"engine": engineID, "profile": profileID, "fields": s.profiles.Found(profileID), "reason": s.profiles.Problem(profileID)})})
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
