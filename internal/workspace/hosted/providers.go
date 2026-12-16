package hosted

import (
	"errors"
	"fmt"
	"sort"
	"strings"

	"kode-stream/internal/harness/domain"
	"kode-stream/internal/harness/profiles"
)

// RoleProfiles finds the provider profile of each role of each workspace the file runs the harness in, as a shared
// server does at start: the profile a role names, or the one configured profile of its engine. It refuses a role on
// an unknown or not configured profile, and an engine with no configured profile or several. A role the file does not
// name takes the built-in default.
func RoleProfiles(file File, set *profiles.Set) (map[string]map[domain.Role]string, error) {
	defaults := domain.DefaultModelPolicy().Roles
	out := map[string]map[domain.Role]string{}
	var problems []error
	for _, workspace := range file.Workspaces {
		if workspace.Harness != nil && workspace.Harness.Enabled != nil && !*workspace.Harness.Enabled {
			continue
		}
		roles := map[domain.Role]string{}
		for _, role := range domain.Roles {
			engine, profile := defaults[role].Engine, defaults[role].Profile
			if workspace.Harness != nil {
				if model, ok := workspace.Harness.Models[role]; ok && (model.Engine != "" || model.Profile != "") {
					engine, profile = model.Engine, model.Profile
				}
			}
			id, err := set.Resolve(profile, engine)
			switch {
			case err != nil:
				problems = append(problems, fmt.Errorf("workspace %s role %s: %v", workspace.ID, role, err))
			case id == "":
				problems = append(problems, fmt.Errorf("workspace %s role %s: %s", workspace.ID, role, set.NoProfile(engine)))
			case set.State(id) != profiles.StateAvailable:
				problems = append(problems, fmt.Errorf("workspace %s role %s: %s", workspace.ID, role, set.Problem(id)))
			default:
				roles[role] = id
			}
		}
		out[workspace.ID] = roles
	}
	if len(problems) > 0 {
		return nil, fmt.Errorf("%s against %s: %w", EnvWorkspacesFile, profiles.EnvProvidersFile, errors.Join(problems...))
	}
	return out, nil
}

// ProfilesLine is one line a person reads before an install: the profile each role of a workspace runs on.
func ProfilesLine(workspaceID string, roles map[domain.Role]string) string {
	parts := make([]string, 0, len(roles))
	for role, id := range roles {
		parts = append(parts, string(role)+"="+id)
	}
	sort.Strings(parts)
	return workspaceID + " profiles " + strings.Join(parts, " ")
}
