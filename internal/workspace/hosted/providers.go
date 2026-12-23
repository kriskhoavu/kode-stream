package hosted

import (
	"errors"
	"fmt"
	"sort"
	"strings"

	"kode-stream/internal/harness/domain"
	"kode-stream/internal/harness/profiles"
	"kode-stream/internal/workspace/settingsfile"
)

// runsHarness reports a workspace the harness may run in: the file does not turn it off there.
func (w Workspace) runsHarness() bool {
	return w.Harness == nil || w.Harness.Enabled == nil || *w.Harness.Enabled
}

// roleModel is the engine and the profile the file gives a role. A role the file does not name takes the built-in default.
func (w Workspace) roleModel(role domain.Role) (engine, profile string) {
	if w.Harness != nil {
		if model, ok := w.Harness.Models[role]; ok && (model.Engine != "" || model.Profile != "") {
			return model.Engine, model.Profile
		}
	}
	policy := domain.DefaultModelPolicy().Roles[role]
	return policy.Engine, policy.Profile
}

// CheckEngines refuses each role on an engine that does not count, in the workspaces the file runs the harness in. A role
// that names a profile runs on the profile's engine. RoleProfiles refuses a profile the catalog does not hold.
func CheckEngines(file File, catalog profiles.Catalog, held []string) error {
	var problems []error
	for _, workspace := range file.Workspaces {
		if !workspace.runsHarness() {
			continue
		}
		for _, role := range domain.Roles {
			engine, id := workspace.roleModel(role)
			if id != "" {
				profile, ok := catalog.Get(id)
				if !ok {
					continue
				}
				engine = profile.Engine
			}
			if err := settingsfile.CheckRole(workspace.ID, role, engine, held); err != nil {
				problems = append(problems, err)
			}
		}
	}
	if len(problems) > 0 {
		return fmt.Errorf("%s against %s: %w", EnvWorkspacesFile, settingsfile.EnvEngines, errors.Join(problems...))
	}
	return nil
}

// RoleProfiles finds the provider profile of each role of each workspace the file runs the harness in, as a shared
// server does at start: the profile a role names, or the one configured profile of its engine. It refuses a role on
// an unknown or not configured profile, and an engine with no configured profile or several. A role the file does not
// name takes the built-in default.
func RoleProfiles(file File, set *profiles.Set) (map[string]map[domain.Role]string, error) {
	out := map[string]map[domain.Role]string{}
	var problems []error
	for _, workspace := range file.Workspaces {
		if !workspace.runsHarness() {
			continue
		}
		roles := map[domain.Role]string{}
		for _, role := range domain.Roles {
			engine, profile := workspace.roleModel(role)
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
