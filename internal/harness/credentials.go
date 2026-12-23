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
	"kode-stream/internal/workspace/settingsfile"
)

const EnvDailyBudget = "KS_HARNESS_DAILY_BUDGET_USD"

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

// heldProblem says why nothing runs on an engine the server's image does not hold.
func (s *Service) heldProblem(engineID string) string {
	if problem := settingsfile.NotHeld(engineID, s.held); problem != "" {
		return "Engine " + engineID + " cannot run: " + problem + "."
	}
	return ""
}

// profileOf finds the profile an engine runs on. "" is the CLI's own sign-in, which only a server nobody signs in to allows. The
// problem says why a run on the engine does not start, and names fields, never a value.
func (s *Service) profileOf(engineID string) (string, string) {
	if problem := s.heldProblem(engineID); problem != "" {
		return "", problem
	}
	id, err := s.profiles.Resolve("", engineID)
	if err != nil {
		return "", fmt.Sprintf("Engine %s: %s.", engineID, err.Error())
	}
	if id == "" {
		if s.config.SignIn {
			return "", s.profiles.NoProfile(engineID)
		}
		return "", ""
	}
	return id, s.profiles.Problem(id)
}

// roleProfile finds the profile a role runs on: the one it names, or the one configured profile of its engine.
func (s *Service) roleProfile(policy domain.RolePolicy) (string, string) {
	if policy.Profile == "" {
		return s.profileOf(policy.Engine)
	}
	id, err := s.profiles.Resolve(policy.Profile, policy.Engine)
	if err != nil {
		return "", "Profile " + policy.Profile + ": " + err.Error() + "."
	}
	return id, s.profiles.Problem(id)
}

// settleProfiles gives each role that names a profile the profile's engine, and refuses a profile the catalog does
// not declare.
func (s *Service) settleProfiles(settings *domain.Settings) error {
	settle := func(where string, engine, profile *string) error {
		if *profile == "" {
			return nil
		}
		declared, ok := s.profiles.Profile(*profile)
		if !ok {
			return domain.Invalid("%s.profile %q is not in the catalog; choose one of the profiles in status", where, *profile)
		}
		if *engine != "" && *engine != declared.Engine {
			return domain.Invalid("%s.profile %s belongs to engine %s, not %s", where, *profile, declared.Engine, *engine)
		}
		*engine = declared.Engine
		return nil
	}
	for role, policy := range settings.ModelPolicy.Roles {
		if err := settle("modelPolicy.roles."+string(role), &policy.Engine, &policy.Profile); err != nil {
			return err
		}
		settings.ModelPolicy.Roles[role] = policy
	}
	for i := range settings.Workspaces {
		workspace := &settings.Workspaces[i]
		for role, model := range workspace.Models {
			if err := settle("workspace "+workspace.WorkspaceID+" models."+string(role), &model.Engine, &model.Profile); err != nil {
				return err
			}
			workspace.Models[role] = model
		}
	}
	return nil
}

// engineProblem says why an engine may not start.
func (s *Service) engineProblem(engineID string) string {
	_, problem := s.profileOf(engineID)
	return problem
}

// blocked lists what may not start now. An agent run with no profile waits while its engine is blocked, and one
// with a profile waits while that profile is not available or its engine does not count.
func (s *Service) blocked() (engines, profileIDs []string) {
	engines, profileIDs = []string{}, []string{}
	for _, engine := range s.engineList {
		if s.engineProblem(engine.ID()) != "" {
			engines = append(engines, engine.ID())
		}
	}
	for _, profile := range s.profiles.Catalog().All() {
		if s.profiles.State(profile.ID) != profiles.StateAvailable || s.heldProblem(profile.Engine) != "" {
			profileIDs = append(profileIDs, profile.ID)
		}
	}
	return engines, profileIDs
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
	if !s.config.SignIn || profileID == "" || !s.profiles.Stop(profileID) {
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

// usedConnections lists the engines a role names without a profile, and the profiles a role names.
func usedConnections(settings domain.Settings) (engines, profileIDs map[string]bool) {
	engines, profileIDs = map[string]bool{}, map[string]bool{}
	policies := []domain.ModelPolicy{settings.ModelPolicy}
	for _, workspace := range settings.Workspaces {
		policies = append(policies, settings.For(workspace.WorkspaceID).ModelPolicy)
	}
	for _, policy := range policies {
		for _, role := range policy.Roles {
			switch {
			case role.Profile != "":
				profileIDs[role.Profile] = true
			case role.Engine != "":
				engines[role.Engine] = true
			}
		}
	}
	return engines, profileIDs
}
