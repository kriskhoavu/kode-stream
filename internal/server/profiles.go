package server

import (
	"fmt"
	"path/filepath"
	"strings"

	"kode-stream/internal/common/models"
	"kode-stream/internal/harness/profiles"
	"kode-stream/internal/system"
	"kode-stream/internal/workspace/settingsfile"
)

// loadProfiles reads the catalog and the providers file once, before a Cloud server seals its environment. A Cloud
// server takes every credential from the providers file, so a credential variable in its environment stops start.
func loadProfiles(runtimeConfig system.RuntimeConfig, paths system.Paths, getenv func(string) string) (*profiles.Set, error) {
	catalog, err := profiles.Load(settingsfile.Engines)
	if err != nil {
		return nil, fmt.Errorf("the provider profile catalog: %w", err)
	}
	if runtimeConfig.Mode == models.RuntimeModeCloud {
		if loose := profiles.Loose(catalog, getenv); len(loose) > 0 {
			return nil, fmt.Errorf("a Cloud server takes each engine credential from %s; remove %s from its environment", profiles.EnvProvidersFile, strings.Join(loose, ", "))
		}
	}
	providers, err := profiles.LoadProviders(runtimeConfig.ProvidersFile, catalog)
	if err != nil {
		return nil, err
	}
	return profiles.NewSet(catalog, providers, filepath.Join(paths.Dir, "profiles")), nil
}
