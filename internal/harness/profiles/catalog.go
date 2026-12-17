// Package profiles holds the provider profiles: each named way one engine reaches a model.
//
// The catalog is embedded in the binary, one YAML file per profile. A profile declares the fields it needs, the
// variables the engine reads them from, the fixed variables it sets and the files it writes. A deployment's
// providers file gives the values. No code names a profile.
package profiles

import (
	"bytes"
	"embed"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"path"
	"regexp"
	"slices"
	"sort"
	"strings"

	"gopkg.in/yaml.v3"
)

//go:embed *.yaml
var embedded embed.FS

// Billing says whether a run's cost is billed to an account or estimated against a flat subscription.
type Billing string

const (
	Billed       Billing = "billed"
	Subscription Billing = "subscription"
)

// StatePlaceholder stands for the profile's state directory in a fixed variable or a written file.
const StatePlaceholder = "{{state}}"

// Field is one value a profile needs: a key, a token, an address. The engine reads it from Env, from a file written
// under the profile's state directory, or from a file the profile writes from it.
type Field struct {
	Env      string `yaml:"env,omitempty" json:"env,omitempty"`
	File     string `yaml:"file,omitempty" json:"file,omitempty"`
	Secret   bool   `yaml:"secret,omitempty" json:"secret,omitempty"`
	Optional bool   `yaml:"optional,omitempty" json:"optional,omitempty"`
}

// Profile is one file of the catalog.
type Profile struct {
	ID      string            `yaml:"id"`
	Engine  string            `yaml:"engine"`
	Title   string            `yaml:"title"`
	Billing Billing           `yaml:"billing"`
	Fields  map[string]Field  `yaml:"fields"`
	Env     map[string]string `yaml:"env,omitempty"`
	// Files maps a path under the state directory to a JSON document. A string in it may hold {{field}} and
	// {{state}}, which are replaced before the document is written.
	Files map[string]any `yaml:"files,omitempty"`
}

var (
	idPattern    = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}$`)
	fieldPattern = regexp.MustCompile(`^[a-z][A-Za-z0-9]{0,39}$`)
	envPattern   = regexp.MustCompile(`^[A-Z_][A-Z0-9_]{0,127}$`)
	placeholder  = regexp.MustCompile(`\{\{([A-Za-z0-9]+)\}\}`)
)

// FieldNames lists the profile's fields in order.
func (p Profile) FieldNames() []string {
	names := make([]string, 0, len(p.Fields))
	for name := range p.Fields {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

// Required lists the fields a providers file must give for the profile to be available.
func (p Profile) Required() []string {
	required := []string{}
	for _, name := range p.FieldNames() {
		if !p.Fields[name].Optional {
			required = append(required, name)
		}
	}
	return required
}

// Variables names every variable through which the profile hands the engine a credential or a provider choice. A
// variable that only names a location under the state directory is not one of them.
func (p Profile) Variables() []string {
	names := []string{}
	for _, field := range p.Fields {
		if field.Env != "" {
			names = append(names, field.Env)
		}
	}
	for name, value := range p.Env {
		if !strings.Contains(value, StatePlaceholder) {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	return slices.Compact(names)
}

// Catalog is every profile the binary declares.
type Catalog struct {
	list []Profile
	byID map[string]int
}

// Load reads the embedded catalog. engines names the engines the server registers.
func Load(engines []string) (Catalog, error) {
	return Parse(embedded, engines)
}

// Parse reads every *.yaml file at the root of fsys as one profile.
func Parse(fsys fs.FS, engines []string) (Catalog, error) {
	names, err := fs.Glob(fsys, "*.yaml")
	if err != nil {
		return Catalog{}, err
	}
	catalog := Catalog{byID: map[string]int{}}
	for _, name := range names {
		data, err := fs.ReadFile(fsys, name)
		if err != nil {
			return Catalog{}, err
		}
		profile, err := parseProfile(data, engines)
		if err != nil {
			return Catalog{}, fmt.Errorf("profile %s: %w", name, err)
		}
		if want := strings.TrimSuffix(name, ".yaml"); profile.ID != want {
			return Catalog{}, fmt.Errorf("profile %s: id %q must match its file name", name, profile.ID)
		}
		if _, seen := catalog.byID[profile.ID]; seen {
			return Catalog{}, fmt.Errorf("profile %s is declared twice", profile.ID)
		}
		catalog.byID[profile.ID] = len(catalog.list)
		catalog.list = append(catalog.list, profile)
	}
	return catalog, nil
}

// An unknown key fails, so a misspelt setting never passes silently.
func parseProfile(data []byte, engines []string) (Profile, error) {
	var profile Profile
	decoder := yaml.NewDecoder(bytes.NewReader(data))
	decoder.KnownFields(true)
	if err := decoder.Decode(&profile); err != nil {
		if errors.Is(err, io.EOF) {
			return Profile{}, errors.New("is empty")
		}
		return Profile{}, fmt.Errorf("does not parse: %w", err)
	}
	if !idPattern.MatchString(profile.ID) {
		return Profile{}, fmt.Errorf("id %q must be lower-case letters, digits and -", profile.ID)
	}
	if !slices.Contains(engines, profile.Engine) {
		return Profile{}, fmt.Errorf("engine %q is not one the server registers (%s)", profile.Engine, strings.Join(engines, ", "))
	}
	if strings.TrimSpace(profile.Title) == "" {
		return Profile{}, errors.New("title is required")
	}
	if profile.Billing != Billed && profile.Billing != Subscription {
		return Profile{}, fmt.Errorf("billing must be %s or %s", Billed, Subscription)
	}
	if len(profile.Fields) == 0 {
		return Profile{}, errors.New("declares no field")
	}
	used, err := templateFields(profile)
	if err != nil {
		return Profile{}, err
	}
	for _, name := range sortedKeys(used) {
		if profile.Fields[name].Secret {
			return Profile{}, fmt.Errorf("field %s is secret and reaches the engine by its variable, never in a written file", name)
		}
	}
	variables := map[string]string{}
	claim := func(name, owner string) error {
		if !envPattern.MatchString(name) {
			return fmt.Errorf("%s names the variable %q outside A-Z, 0-9 and _", owner, name)
		}
		if strings.HasPrefix(name, "KODE_STREAM_") {
			return fmt.Errorf("%s may not set the server's own variable %s", owner, name)
		}
		if other, taken := variables[name]; taken {
			return fmt.Errorf("%s and %s both set %s", other, owner, name)
		}
		variables[name] = owner
		return nil
	}
	files := map[string]string{}
	for _, name := range profile.FieldNames() {
		field := profile.Fields[name]
		if !fieldPattern.MatchString(name) {
			return Profile{}, fmt.Errorf("field %q must be a lower camel-case word", name)
		}
		if field.Env == "" && field.File == "" && !used[name] {
			return Profile{}, fmt.Errorf("field %s has no variable, no file and no use in a written file", name)
		}
		if field.Env != "" {
			if err := claim(field.Env, "field "+name); err != nil {
				return Profile{}, err
			}
		}
		if field.File != "" {
			if err := checkFilePath(field.File); err != nil {
				return Profile{}, fmt.Errorf("field %s: %w", name, err)
			}
			files[field.File] = "field " + name
		}
	}
	for _, name := range sortedKeys(profile.Env) {
		if err := claim(name, "env"); err != nil {
			return Profile{}, err
		}
		if strings.TrimSpace(profile.Env[name]) == "" {
			return Profile{}, fmt.Errorf("env.%s is empty", name)
		}
	}
	for _, name := range sortedKeys(profile.Files) {
		if err := checkFilePath(name); err != nil {
			return Profile{}, fmt.Errorf("files: %w", err)
		}
		if path.Ext(name) != ".json" {
			return Profile{}, fmt.Errorf("files.%s: a written file is JSON and its name ends in .json", name)
		}
		if owner, taken := files[name]; taken {
			return Profile{}, fmt.Errorf("files.%s is also the file of %s", name, owner)
		}
	}
	return profile, nil
}

// templateFields finds the fields the fixed variables and the written files name, and refuses an unknown one.
func templateFields(profile Profile) (map[string]bool, error) {
	used := map[string]bool{}
	check := func(text, where string) error {
		for _, match := range placeholder.FindAllStringSubmatch(text, -1) {
			name := match[1]
			if name == "state" {
				continue
			}
			if _, ok := profile.Fields[name]; !ok {
				return fmt.Errorf("%s names {{%s}}, which is not a field", where, name)
			}
			used[name] = true
		}
		return nil
	}
	for name, value := range profile.Env {
		for _, match := range placeholder.FindAllStringSubmatch(value, -1) {
			if match[1] != "state" {
				return nil, fmt.Errorf("env.%s may name only {{state}}: a field reaches the engine by its own variable", name)
			}
		}
	}
	for name, document := range profile.Files {
		var err error
		walkStrings(document, func(text string) {
			if err == nil {
				err = check(text, "files."+name)
			}
		})
		if err != nil {
			return nil, err
		}
	}
	return used, nil
}

func checkFilePath(name string) error {
	clean := path.Clean(name)
	if name == "" || clean != name || path.IsAbs(name) || clean == "." || strings.HasPrefix(clean, "../") || clean == ".." || strings.Contains(name, `\`) {
		return fmt.Errorf("file %q must be a relative path inside the state directory", name)
	}
	return nil
}

// walkStrings calls visit with every map key and string value of a YAML document.
func walkStrings(node any, visit func(string)) {
	switch value := node.(type) {
	case string:
		visit(value)
	case map[string]any:
		for key, child := range value {
			visit(key)
			walkStrings(child, visit)
		}
	case []any:
		for _, child := range value {
			walkStrings(child, visit)
		}
	}
}

func sortedKeys[V any](values map[string]V) []string {
	keys := make([]string, 0, len(values))
	for key := range values {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

// Get returns a profile by id.
func (c Catalog) Get(id string) (Profile, bool) {
	index, ok := c.byID[id]
	if !ok {
		return Profile{}, false
	}
	return c.list[index], true
}

// All lists every profile, by id.
func (c Catalog) All() []Profile {
	return append([]Profile{}, c.list...)
}

// OfEngine lists the profiles of one engine, by id.
func (c Catalog) OfEngine(engine string) []Profile {
	out := []Profile{}
	for _, profile := range c.list {
		if profile.Engine == engine {
			out = append(out, profile)
		}
	}
	return out
}

// Variables names every variable a profile of the catalog hands an engine. A server with sign-in refuses each one in its
// own environment, because the providers file is its only source.
func (c Catalog) Variables() []string {
	names := []string{}
	for _, profile := range c.list {
		names = append(names, profile.Variables()...)
	}
	sort.Strings(names)
	return slices.Compact(names)
}

// IDs lists the ids of profiles, in order.
func IDs(list []Profile) []string {
	ids := make([]string, 0, len(list))
	for _, profile := range list {
		ids = append(ids, profile.ID)
	}
	return ids
}
