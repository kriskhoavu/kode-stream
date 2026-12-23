package settingsfile

import (
	"errors"
	"fmt"
	"slices"
	"strings"

	"kode-stream/internal/harness/domain"
)

// EnvEngines lists the engines whose CLI the image holds, separated by commas. The image sets it to its own list.
const EnvEngines = "KS_ENGINES"

// Engines lists every engine of the code.
var Engines = []string{"claudecode", "codex", "opencode"}

// HeldEngines reads the engines that count on this server. Unset, as on a local server, every engine of the code counts.
func HeldEngines(getenv func(string) string) ([]string, error) {
	value := strings.ToLower(strings.TrimSpace(getenv(EnvEngines)))
	if value == "" {
		return slices.Clone(Engines), nil
	}
	held := []string{}
	for _, id := range strings.Split(value, ",") {
		if id = strings.TrimSpace(id); id == "" || slices.Contains(held, id) {
			continue
		}
		if !slices.Contains(Engines, id) {
			return nil, fmt.Errorf("%s names %q, which is not an engine: use %s", EnvEngines, id, strings.Join(Engines, ", "))
		}
		held = append(held, id)
	}
	if len(held) == 0 {
		return nil, fmt.Errorf("%s names no engine: use %s", EnvEngines, strings.Join(Engines, ", "))
	}
	return held, nil
}

// NotHeld says why nothing runs on an engine outside held, or "" when the engine counts. An empty held limits nothing.
func NotHeld(engine string, held []string) string {
	if len(held) == 0 || slices.Contains(held, engine) {
		return ""
	}
	return fmt.Sprintf("the image does not hold engine %s, only %s", engine, strings.Join(held, ", "))
}

// CheckRole refuses a workspace's role on an engine that does not count. The workspaces check and the server's settings
// both use it, so they refuse with the same words.
func CheckRole(workspaceID string, role domain.Role, engine string, held []string) error {
	if problem := NotHeld(engine, held); problem != "" {
		return errors.New("workspace " + workspaceID + " role " + string(role) + ": " + problem)
	}
	return nil
}
