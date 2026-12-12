package ai

import (
	"errors"
	"fmt"
	"io"
	"os"
	"regexp"
	"strings"
	"sync"

	"gopkg.in/yaml.v3"
)

const (
	KindProvider               = "provider"
	KindTerminal               = "terminal"
	maxTemplateIDBytes         = 128
	maxTemplateExecutableBytes = 4096
	maxTemplateArgs            = 64
	maxTemplateArgumentBytes   = 64 << 10
	maxTemplatesPerKind        = 64
)

var (
	allowedPlaceholders = map[string]bool{
		"workspace": true, "contextFile": true, "itemPath": true,
		"identifier": true, "contextMode": true, "intent": true,
		"prompt": true,
	}
	placeholderPattern = regexp.MustCompile(`\{([^{}]+)\}`)
	profileName        = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}$`)
)

type LaunchTemplate struct {
	Enabled    bool     `json:"enabled" yaml:"enabled"`
	Executable string   `json:"executable" yaml:"executable"`
	Args       []string `json:"args" yaml:"args"`
	// Profile names a provider profile of the provider's engine. Its terminal holds that profile's variables and no
	// other profile's. Empty keeps the CLI's own sign-in.
	Profile string `json:"profile,omitempty" yaml:"profile,omitempty"`
}

type Settings struct {
	DefaultProvider    string                    `json:"defaultProvider" yaml:"defaultProvider"`
	DefaultTerminal    string                    `json:"defaultTerminal" yaml:"defaultTerminal"`
	Providers          map[string]LaunchTemplate `json:"providers" yaml:"providers"`
	Terminals          map[string]LaunchTemplate `json:"terminals" yaml:"terminals"`
	WorkspaceProviders map[string]string         `json:"workspaceProviders,omitempty" yaml:"workspaceProviders,omitempty"`
}

const WorkspaceDefaultProvider = "claude"

func (s Settings) ProviderFor(workspaceID string) string {
	if provider := s.WorkspaceProviders[workspaceID]; provider != "" {
		return provider
	}
	if workspaceID != "" && s.Providers[WorkspaceDefaultProvider].Enabled {
		return WorkspaceDefaultProvider
	}
	return s.DefaultProvider
}

type SettingsStore interface {
	Load() (Settings, error)
	Save(Settings) (Settings, error)
}

type AISettingsRepository struct {
	mu      sync.Mutex
	path    string
	publish func(string, []byte) error
}

func NewSettingsRepository(path string) *AISettingsRepository {
	return &AISettingsRepository{path: path, publish: publishDurableFile}
}

func (s *AISettingsRepository) Load() (Settings, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var settings Settings
	data, err := readBoundedFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		return normalize(settings), nil
	}
	if err != nil {
		return Settings{}, err
	}
	decoder := yaml.NewDecoder(strings.NewReader(string(data)))
	decoder.KnownFields(true)
	if err := decoder.Decode(&settings); err != nil {
		return Settings{}, fmt.Errorf("read AI settings: %w", err)
	}
	var extra any
	if err := decoder.Decode(&extra); !errors.Is(err, io.EOF) {
		return Settings{}, errors.New("read AI settings: multiple YAML documents are not supported")
	}
	return normalize(settings), nil
}

func (s *AISettingsRepository) Save(settings Settings) (Settings, error) {
	settings = normalize(settings)
	if err := Validate(settings); err != nil {
		return Settings{}, err
	}
	data, err := yaml.Marshal(settings)
	if err != nil {
		return Settings{}, fmt.Errorf("encode AI settings: %w", err)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.publish(s.path, data); err != nil {
		return Settings{}, err
	}
	return settings, nil
}

func Validate(settings Settings) error {
	if err := validateTemplates(KindProvider, settings.Providers); err != nil {
		return err
	}
	if err := validateTemplates(KindTerminal, settings.Terminals); err != nil {
		return err
	}
	if settings.DefaultProvider != "" {
		template, ok := settings.Providers[settings.DefaultProvider]
		if !ok || !template.Enabled {
			return errors.New("default AI provider must reference an enabled provider")
		}
	}
	for workspaceID, provider := range settings.WorkspaceProviders {
		if template, ok := settings.Providers[provider]; !ok || !template.Enabled {
			return fmt.Errorf("the default AI provider of workspace %s must reference an enabled provider", workspaceID)
		}
	}
	if settings.DefaultTerminal != "" {
		template, ok := settings.Terminals[settings.DefaultTerminal]
		if !ok || !template.Enabled {
			return errors.New("default terminal must reference an enabled terminal")
		}
	}
	return nil
}

func validateTemplates(kind string, templates map[string]LaunchTemplate) error {
	if len(templates) > maxTemplatesPerKind {
		return fmt.Errorf("%s templates exceed the %d entry limit", kind, maxTemplatesPerKind)
	}
	for id, template := range templates {
		if strings.TrimSpace(id) == "" || len(id) > maxTemplateIDBytes {
			return fmt.Errorf("%s ID is required", kind)
		}
		if len(template.Executable) > maxTemplateExecutableBytes || len(template.Args) > maxTemplateArgs {
			return fmt.Errorf("%s %q exceeds template limits", kind, id)
		}
		if template.Enabled && strings.TrimSpace(template.Executable) == "" {
			return fmt.Errorf("%s %q executable is required", kind, id)
		}
		if template.Profile != "" && (kind != KindProvider || !profileName.MatchString(template.Profile)) {
			return fmt.Errorf("%s %q names an invalid provider profile", kind, id)
		}
		values := append([]string{template.Executable}, template.Args...)
		for _, value := range values {
			if len(value) > maxTemplateArgumentBytes {
				return fmt.Errorf("%s %q exceeds template limits", kind, id)
			}
			for _, match := range placeholderPattern.FindAllStringSubmatch(value, -1) {
				if !allowedPlaceholders[match[1]] {
					return fmt.Errorf("%s %q uses unsupported placeholder {%s}", kind, id, match[1])
				}
			}
			withoutPlaceholders := placeholderPattern.ReplaceAllString(value, "")
			if strings.ContainsAny(withoutPlaceholders, "\n\r\x00") {
				return fmt.Errorf("%s %q contains invalid command characters", kind, id)
			}
		}
	}
	return nil
}

func normalize(settings Settings) Settings {
	settings.DefaultProvider = strings.TrimSpace(settings.DefaultProvider)
	settings.DefaultTerminal = strings.TrimSpace(settings.DefaultTerminal)
	settings.Providers = normalizeTemplates(settings.Providers)
	settings.Terminals = normalizeTemplates(settings.Terminals)
	return settings
}

func normalizeTemplates(input map[string]LaunchTemplate) map[string]LaunchTemplate {
	output := make(map[string]LaunchTemplate, len(input))
	for id, template := range input {
		template.Executable = strings.TrimSpace(template.Executable)
		if template.Args == nil {
			template.Args = []string{}
		}
		output[strings.TrimSpace(id)] = template
	}
	return output
}
