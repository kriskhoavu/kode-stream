package profiles

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"kode-stream/internal/filesystem/atomicfile"
)

// State is what a person can do with a profile now.
type State string

const (
	// Available: every required field has a value and no run has had its credential refused.
	StateAvailable State = "available"
	// NotConfigured: the providers file lacks the entry or a required field.
	StateNotConfigured State = "not_configured"
	// Stopped: the provider refused the credential. The profile waits for a new value and a restart.
	StateStopped State = "stopped"
)

// Set is the catalog with the deployment's values. The server builds it once, before it seals its environment, and
// hands an engine the variables of one profile only.
type Set struct {
	catalog   Catalog
	providers Providers
	stateRoot string

	mu      sync.Mutex
	stopped map[string]string
}

// NewSet joins the catalog and the providers file. stateRoot holds one directory per profile for the files it writes.
func NewSet(catalog Catalog, providers Providers, stateRoot string) *Set {
	return &Set{catalog: catalog, providers: providers, stateRoot: stateRoot, stopped: map[string]string{}}
}

// Catalog is the set's catalog.
func (s *Set) Catalog() Catalog { return s.catalog }

// Profile returns one profile of the catalog.
func (s *Set) Profile(id string) (Profile, bool) { return s.catalog.Get(id) }

// EngineOf names the engine of one profile of the catalog.
func (s *Set) EngineOf(id string) (string, bool) {
	profile, ok := s.catalog.Get(id)
	return profile.Engine, ok
}

// Variables lists every variable a profile of the catalog sets.
func (s *Set) Variables() []string { return s.catalog.Variables() }

// Found lists the fields the providers file gives a profile, by name only.
func (s *Set) Found(id string) []string {
	profile, ok := s.catalog.Get(id)
	if !ok {
		return []string{}
	}
	found := []string{}
	for _, name := range profile.FieldNames() {
		if s.providers.value(id, name) != "" {
			found = append(found, name)
		}
	}
	return found
}

// Missing lists the required fields the providers file does not give a profile.
func (s *Set) Missing(id string) []string {
	profile, ok := s.catalog.Get(id)
	if !ok {
		return []string{}
	}
	missing := []string{}
	for _, name := range profile.Required() {
		if s.providers.value(id, name) == "" {
			missing = append(missing, name)
		}
	}
	return missing
}

// State says whether a profile can run now.
func (s *Set) State(id string) State {
	if _, ok := s.catalog.Get(id); !ok || len(s.Missing(id)) > 0 {
		return StateNotConfigured
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stopped[id] != "" {
		return StateStopped
	}
	return StateAvailable
}

// Available lists the available profiles of an engine, by id.
func (s *Set) Available(engine string) []string {
	ids := []string{}
	for _, profile := range s.catalog.OfEngine(engine) {
		if s.State(profile.ID) == StateAvailable {
			ids = append(ids, profile.ID)
		}
	}
	return ids
}

// Configured lists the profiles of an engine whose fields the providers file gives, whether or not they are stopped.
func (s *Set) configured(engine string) []string {
	ids := []string{}
	for _, profile := range s.catalog.OfEngine(engine) {
		if len(s.Missing(profile.ID)) == 0 {
			ids = append(ids, profile.ID)
		}
	}
	return ids
}

// Resolve finds the profile of a role. A role names a profile, or an engine whose one configured profile it takes.
// An engine with no configured profile resolves to "": the CLI's own sign-in, which only a server nobody signs in to
// allows. A stopped
// profile still resolves, so its runs wait instead of moving to another profile.
func (s *Set) Resolve(profileID, engine string) (string, error) {
	profileID, engine = strings.TrimSpace(profileID), strings.TrimSpace(engine)
	if profileID != "" {
		profile, ok := s.catalog.Get(profileID)
		if !ok {
			return "", fmt.Errorf("profile %s is not in the catalog", profileID)
		}
		if engine != "" && engine != profile.Engine {
			return "", fmt.Errorf("profile %s belongs to engine %s, not %s", profileID, profile.Engine, engine)
		}
		return profileID, nil
	}
	if engine == "" {
		return "", errors.New("names no profile and no engine")
	}
	configured := s.configured(engine)
	switch len(configured) {
	case 0:
		return "", nil
	case 1:
		return configured[0], nil
	default:
		return "", fmt.Errorf("%d configured profiles: %s. Name one as the role's profile", len(configured), strings.Join(configured, ", "))
	}
}

// NoProfile says why a server with sign-in runs no engine on the CLI's own sign-in.
func (s *Set) NoProfile(engine string) string {
	choices := IDs(s.catalog.OfEngine(engine))
	if len(choices) == 0 {
		return fmt.Sprintf("Engine %s has no profile in the catalog.", engine)
	}
	return fmt.Sprintf("Engine %s has no configured profile. Give one of %s in the providers file.", engine, strings.Join(choices, ", "))
}

// Problem says why a run on a profile does not start, or "" when it can. It names fields, never a value.
func (s *Set) Problem(id string) string {
	if _, ok := s.catalog.Get(id); !ok {
		return fmt.Sprintf("Profile %s is not in the catalog.", id)
	}
	switch s.State(id) {
	case StateNotConfigured:
		missing := s.Missing(id)
		if len(s.Found(id)) == 0 {
			return fmt.Sprintf("Profile %s is not configured: the providers file has no %s.", id, strings.Join(missing, ", "))
		}
		return fmt.Sprintf("Profile %s is not configured: the providers file gives %s and lacks %s.", id, strings.Join(s.Found(id), ", "), strings.Join(missing, ", "))
	case StateStopped:
		s.mu.Lock()
		defer s.mu.Unlock()
		return s.stopped[id]
	}
	return ""
}

// Stop marks a profile whose credential the provider refused. It reports whether this call stopped it.
func (s *Set) Stop(id string) bool {
	if _, ok := s.catalog.Get(id); !ok {
		return false
	}
	reason := fmt.Sprintf("Profile %s failed authentication with %s. Replace them in the providers file and restart Kode Stream.", id, strings.Join(s.Found(id), ", "))
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stopped[id] != "" {
		return false
	}
	s.stopped[id] = reason
	return true
}

// Billing is how a run on the profile is paid. The CLI's own sign-in ("") is a subscription estimate.
func (s *Set) Billing(id string) Billing {
	profile, ok := s.catalog.Get(id)
	if !ok {
		return Subscription
	}
	return profile.Billing
}

// Environment is what the engine of one profile receives: the profile's fields under the engine's names, its fixed
// variables, and the paths of the files it writes. A field file is written once, when absent, because a CLI
// refreshes its own sign-in file. A written document is rewritten each time from the fields.
func (s *Set) Environment(id string) (map[string]string, error) {
	profile, ok := s.catalog.Get(id)
	if !ok {
		return nil, fmt.Errorf("profile %s is not in the catalog", id)
	}
	if problem := s.Problem(id); problem != "" {
		return nil, errors.New(problem)
	}
	state := ""
	needsState := len(profile.Files) > 0
	for _, field := range profile.Fields {
		needsState = needsState || field.File != ""
	}
	for _, value := range profile.Env {
		needsState = needsState || strings.Contains(value, StatePlaceholder)
	}
	if needsState {
		if strings.TrimSpace(s.stateRoot) == "" {
			return nil, fmt.Errorf("profile %s writes files and the server has no state directory for it", id)
		}
		state = filepath.Join(s.stateRoot, id)
		if err := os.MkdirAll(state, 0o700); err != nil {
			return nil, fmt.Errorf("profile %s: cannot create its state directory: %w", id, err)
		}
	}
	env := map[string]string{}
	for name, value := range profile.Env {
		env[name] = strings.ReplaceAll(value, StatePlaceholder, state)
	}
	for _, name := range profile.FieldNames() {
		field := profile.Fields[name]
		value := s.providers.value(id, name)
		if value == "" {
			continue
		}
		if field.File == "" {
			if field.Env != "" {
				env[field.Env] = value
			}
			continue
		}
		path := filepath.Join(state, filepath.FromSlash(field.File))
		if err := writeOnce(path, value); err != nil {
			return nil, fmt.Errorf("profile %s: cannot write the file of field %s: %w", id, name, err)
		}
		if field.Env != "" {
			env[field.Env] = path
		}
	}
	for _, name := range sortedKeys(profile.Files) {
		data, err := s.render(profile, profile.Files[name], state)
		if err != nil {
			return nil, fmt.Errorf("profile %s: cannot render %s: %w", id, name, err)
		}
		path := filepath.Join(state, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			return nil, err
		}
		if err := atomicfile.Replace(path, ".profile-*", data, 0o600); err != nil {
			return nil, fmt.Errorf("profile %s: cannot write %s: %w", id, name, err)
		}
	}
	return env, nil
}

func writeOnce(path, value string) error {
	if _, err := os.Stat(path); err == nil {
		return nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	if !strings.HasSuffix(value, "\n") {
		value += "\n"
	}
	return atomicfile.Replace(path, ".profile-*", []byte(value), 0o600)
}

// render writes a document's placeholders with the profile's values. JSON encoding quotes each value.
func (s *Set) render(profile Profile, document any, state string) ([]byte, error) {
	replace := func(text string) string {
		return placeholder.ReplaceAllStringFunc(text, func(match string) string {
			name := strings.Trim(match, "{}")
			if name == "state" {
				return state
			}
			return s.providers.value(profile.ID, name)
		})
	}
	var walk func(any) any
	walk = func(node any) any {
		switch value := node.(type) {
		case string:
			return replace(value)
		case map[string]any:
			out := make(map[string]any, len(value))
			for key, child := range value {
				out[replace(key)] = walk(child)
			}
			return out
		case []any:
			out := make([]any, len(value))
			for i, child := range value {
				out[i] = walk(child)
			}
			return out
		default:
			return value
		}
	}
	data, err := json.MarshalIndent(walk(document), "", "  ")
	if err != nil {
		return nil, err
	}
	return append(data, '\n'), nil
}

// FieldStatus describes one field of a profile without its value.
type FieldStatus struct {
	Name     string `json:"name"`
	Required bool   `json:"required"`
	Secret   bool   `json:"secret"`
	Found    bool   `json:"found"`
}

// Status is what Settings show of a profile. It holds names, never a value.
type Status struct {
	ID      string        `json:"id"`
	Engine  string        `json:"engine"`
	Title   string        `json:"title"`
	Billing Billing       `json:"billing"`
	State   State         `json:"state"`
	Fields  []FieldStatus `json:"fields"`
	Problem string        `json:"problem,omitempty"`
}

// Statuses lists every profile of the catalog with its state.
func (s *Set) Statuses() []Status {
	out := []Status{}
	for _, profile := range s.catalog.All() {
		found := map[string]bool{}
		for _, name := range s.Found(profile.ID) {
			found[name] = true
		}
		fields := []FieldStatus{}
		for _, name := range profile.FieldNames() {
			field := profile.Fields[name]
			fields = append(fields, FieldStatus{Name: name, Required: !field.Optional, Secret: field.Secret, Found: found[name]})
		}
		status := Status{ID: profile.ID, Engine: profile.Engine, Title: profile.Title, Billing: profile.Billing, State: s.State(profile.ID), Fields: fields}
		if status.State != StateAvailable {
			status.Problem = s.Problem(profile.ID)
		}
		out = append(out, status)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

// Loose names the catalog's variables a getenv finds set. A server with sign-in refuses to start with any of them, because
// its providers file is the only source of a credential.
func Loose(catalog Catalog, getenv func(string) string) []string {
	found := []string{}
	for _, name := range catalog.Variables() {
		if strings.TrimSpace(getenv(name)) != "" {
			found = append(found, name)
		}
	}
	return found
}

// String names the set's profiles and their states, never a value.
func (s *Set) String() string {
	parts := []string{}
	for _, status := range s.Statuses() {
		parts = append(parts, status.ID+"="+string(status.State))
	}
	return "profiles(" + strings.Join(parts, ",") + ")"
}
