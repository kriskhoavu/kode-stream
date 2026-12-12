package profiles

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"sort"
	"strings"

	"gopkg.in/yaml.v3"

	"kode-stream/internal/system"
)

// EnvProvidersFile names the providers file: the field values of the profiles a deployment uses.
const EnvProvidersFile = system.EnvProvidersFile

const maxProvidersBytes = 256 << 10

// Providers is the providers file, keyed by profile id. Its values never leave the server except to the engine of
// their own profile.
type Providers struct {
	entries map[string]map[string]string
}

// LoadProviders reads the providers file once. An empty path is no file: no profile is available.
func LoadProviders(path string, catalog Catalog) (Providers, error) {
	path = strings.TrimSpace(path)
	if path == "" {
		return Providers{}, nil
	}
	handle, err := os.Open(path)
	if err != nil {
		return Providers{}, fmt.Errorf("%s: %w", EnvProvidersFile, err)
	}
	defer handle.Close()
	data, err := io.ReadAll(io.LimitReader(handle, maxProvidersBytes+1))
	if err != nil {
		return Providers{}, fmt.Errorf("%s: %w", EnvProvidersFile, err)
	}
	if len(data) > maxProvidersBytes {
		return Providers{}, fmt.Errorf("%s is larger than %d bytes", EnvProvidersFile, maxProvidersBytes)
	}
	return ParseProviders(data, catalog)
}

// ParseProviders refuses an unknown profile and an unknown field, so a misspelt name never passes silently. A
// profile without an entry is not an error: it is not configured. An error names a profile or a field, never a value.
func ParseProviders(data []byte, catalog Catalog) (Providers, error) {
	var document yaml.Node
	if err := yaml.NewDecoder(bytes.NewReader(data)).Decode(&document); err != nil {
		if errors.Is(err, io.EOF) {
			return Providers{}, nil
		}
		return Providers{}, fmt.Errorf("%s is not YAML", EnvProvidersFile)
	}
	root := &document
	if root.Kind == yaml.DocumentNode && len(root.Content) == 1 {
		root = root.Content[0]
	}
	if root.Kind == yaml.ScalarNode && root.Tag == "!!null" {
		return Providers{}, nil
	}
	if root.Kind != yaml.MappingNode {
		return Providers{}, fmt.Errorf("%s must map each profile id to its fields", EnvProvidersFile)
	}
	providers := Providers{entries: map[string]map[string]string{}}
	for i := 0; i+1 < len(root.Content); i += 2 {
		id, entry := root.Content[i].Value, root.Content[i+1]
		profile, ok := catalog.Get(id)
		if !ok {
			return Providers{}, fmt.Errorf("%s: line %d names profile %q, which the catalog does not declare", EnvProvidersFile, root.Content[i].Line, id)
		}
		if _, seen := providers.entries[id]; seen {
			return Providers{}, fmt.Errorf("%s: profile %s is given twice", EnvProvidersFile, id)
		}
		values := map[string]string{}
		if entry.Kind == yaml.ScalarNode && entry.Tag == "!!null" {
			providers.entries[id] = values
			continue
		}
		if entry.Kind != yaml.MappingNode {
			return Providers{}, fmt.Errorf("%s: profile %s must map its fields to values", EnvProvidersFile, id)
		}
		for j := 0; j+1 < len(entry.Content); j += 2 {
			name, value := entry.Content[j].Value, entry.Content[j+1]
			if _, ok := profile.Fields[name]; !ok {
				return Providers{}, fmt.Errorf("%s: profile %s has no field %q; its fields are %s", EnvProvidersFile, id, name, strings.Join(profile.FieldNames(), ", "))
			}
			if _, seen := values[name]; seen {
				return Providers{}, fmt.Errorf("%s: profile %s gives field %s twice", EnvProvidersFile, id, name)
			}
			if value.Kind != yaml.ScalarNode {
				return Providers{}, fmt.Errorf("%s: profile %s field %s must be one text value", EnvProvidersFile, id, name)
			}
			if value.Tag == "!!null" {
				continue
			}
			text := value.Value
			if profile.Fields[name].File == "" {
				text = strings.TrimSpace(text)
				if strings.ContainsAny(text, "\r\n\x00") {
					return Providers{}, fmt.Errorf("%s: profile %s field %s must be one line", EnvProvidersFile, id, name)
				}
			}
			if strings.TrimSpace(text) != "" {
				values[name] = text
			}
		}
		providers.entries[id] = values
	}
	return providers, nil
}

// Profiles lists the profile ids the file gives, in order.
func (p Providers) Profiles() []string {
	ids := make([]string, 0, len(p.entries))
	for id := range p.entries {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	return ids
}

func (p Providers) value(id, field string) string {
	return p.entries[id][field]
}

// String names the profiles the file gives, never a value, so a log line cannot leak one.
func (p Providers) String() string {
	return "providers(" + strings.Join(p.Profiles(), ",") + ")"
}

// GoString keeps %#v as quiet as %v.
func (p Providers) GoString() string { return p.String() }

// MarshalJSON names the profiles, never a value.
func (p Providers) MarshalJSON() ([]byte, error) {
	return json.Marshal(p.String())
}
