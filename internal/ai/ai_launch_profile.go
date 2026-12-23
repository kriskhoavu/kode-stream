package ai

import (
	"fmt"
	"sort"
	"strings"
)

// ProfileSource hands a terminal the variables of one provider profile. The server wires its provider profiles in:
// this package names no profile.
type ProfileSource interface {
	// EngineOf names the engine of a profile of the catalog.
	EngineOf(id string) (string, bool)
	// Environment returns the profile's variables, or why the profile cannot run. An error never holds a value.
	Environment(id string) (map[string]string, error)
	// Variables lists every variable a profile of the catalog sets.
	Variables() []string
}

// providerEngines maps an AI provider to the headless engine whose provider profiles it can run on.
var providerEngines = map[string]string{"claude": "claudecode", "codex": "codex", "opencode": "opencode"}

func (s *Service) ConfigureProfiles(source ProfileSource) *Service {
	s.profiles = source
	return s
}

// ConfigureEngines names the engines that count. A provider of another engine is never found, whatever its command, so
// no session, chat or terminal starts it. Without this call every engine counts.
func (s *Service) ConfigureEngines(held []string) *Service {
	s.heldEngines = held
	return s
}

// checkProfiles refuses a provider whose profile is not a profile of its engine.
func (s *Service) checkProfiles(settings Settings) error {
	ids := make([]string, 0, len(settings.Providers))
	for id := range settings.Providers {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		profile := strings.TrimSpace(settings.Providers[id].Profile)
		if profile == "" {
			continue
		}
		engine, ok := providerEngines[id]
		if !ok {
			return fmt.Errorf("AI provider %q cannot run on a provider profile", id)
		}
		if s.profiles == nil {
			return fmt.Errorf("AI provider %q names profile %s, and this server has no provider profiles", id, profile)
		}
		owner, ok := s.profiles.EngineOf(profile)
		if !ok {
			return fmt.Errorf("AI provider %q names profile %s, which is not in the catalog", id, profile)
		}
		if owner != engine {
			return fmt.Errorf("AI provider %q runs on %s, and profile %s is a profile of %s", id, engine, profile, owner)
		}
	}
	return nil
}

// terminalProfile returns the variables a provider's terminal exports and the catalog's other variables it clears.
// A provider without a profile keeps the CLI's own sign-in: the terminal exports and clears nothing.
func (s *Service) terminalProfile(providerID string, provider LaunchTemplate) (map[string]string, []string, error) {
	profile := strings.TrimSpace(provider.Profile)
	if profile == "" {
		return nil, nil, nil
	}
	if err := s.checkProfiles(Settings{Providers: map[string]LaunchTemplate{providerID: provider}}); err != nil {
		return nil, nil, launchErrorWith("ai_provider_profile", err)
	}
	env, err := s.profiles.Environment(profile)
	if err != nil {
		return nil, nil, launchErrorWith("ai_provider_profile", err)
	}
	clear := []string{}
	for _, name := range s.profiles.Variables() {
		if _, own := env[name]; !own {
			clear = append(clear, name)
		}
	}
	return env, clear, nil
}

// profileEnviron is a terminal's environment on a profile: the server's own, without any variable of the catalog,
// and with the profile's.
func profileEnviron(base []string, env map[string]string, clear []string) []string {
	drop := map[string]bool{}
	for _, name := range clear {
		drop[name] = true
	}
	for name := range env {
		drop[name] = true
	}
	out := make([]string, 0, len(base)+len(env))
	for _, entry := range base {
		name, _, _ := strings.Cut(entry, "=")
		if !drop[name] {
			out = append(out, entry)
		}
	}
	names := make([]string, 0, len(env))
	for name := range env {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		out = append(out, name+"="+env[name])
	}
	return out
}
