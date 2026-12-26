package ai

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"sort"
	"strings"
	"sync"
)

type Capability struct {
	ID         string `json:"id"`
	Kind       string `json:"kind"`
	Detected   bool   `json:"detected"`
	Configured bool   `json:"configured"`
	Executable string `json:"executable"`
	Reason     string `json:"reason,omitempty"`
}

type AIService struct {
	store    SettingsStore
	lookPath func(string) (string, error)
	stat     func(string) (os.FileInfo, error)
	goos     string
	launch   *launchDependencies
	embedded *Manager
	records  SessionRecordRepository
	branches sessionBranchResolver
	// readsHome is a server nobody signs in to: it runs as its owner, so their home holds Claude's transcripts.
	readsHome        bool
	chats            chatTranscripts
	profiles         ProfileSource
	heldEngines      []string
	embeddedLaunchMu sync.Mutex
	sessionRecordMu  sync.Mutex
}

type Service = AIService

func (s *Service) ConfigureEmbedded(manager *Manager) *Service {
	s.embedded = manager
	s.configureSessionObserver()
	return s
}

func (s *Service) EmbeddedManager() *Manager { return s.embedded }

// ReadHome lets the service read Claude's transcripts from the home directory, which only a server nobody signs in to
// does. A Service that never gets this call reads none, the conservative default.
func (s *Service) ReadHome(readsHome bool) *Service {
	s.readsHome = readsHome
	return s
}

// LeaveOutChats names the transcripts of Kode Stream's chats, which are none of the person's own conversations.
func (s *Service) LeaveOutChats(transcripts func(context.Context) ([]string, error)) *Service {
	s.chats = transcripts
	return s
}

func New(store SettingsStore) *AIService {
	return &AIService{store: store, lookPath: exec.LookPath, stat: os.Stat, goos: runtime.GOOS}
}

func (s *Service) Settings() (Settings, error) {
	saved, err := s.store.Load()
	if err != nil {
		return Settings{}, err
	}
	settings := mergeDefaults(saved, s.goos)
	if settings.DefaultProvider == "" {
		settings.DefaultProvider = s.firstDetected(KindProvider, settings.Providers)
	}
	if settings.DefaultTerminal == "" {
		settings.DefaultTerminal = s.firstDetected(KindTerminal, settings.Terminals)
	}
	if settings.DefaultProvider == "" {
		settings.DefaultProvider = firstEnabled(settings.Providers)
	}
	if settings.DefaultTerminal == "" {
		settings.DefaultTerminal = firstEnabled(settings.Terminals)
	}
	return settings, Validate(settings)
}

func (s *Service) Save(settings Settings) (Settings, error) {
	settings = normalize(mergeDefaults(settings, s.goos))
	if err := Validate(settings); err != nil {
		return Settings{}, err
	}
	if err := s.checkProfiles(settings); err != nil {
		return Settings{}, err
	}
	return s.store.Save(settings)
}

func (s *Service) Capabilities() ([]Capability, error) {
	settings, err := s.Settings()
	if err != nil {
		return nil, err
	}
	capabilities := make([]Capability, 0, len(settings.Providers)+len(settings.Terminals))
	capabilities = append(capabilities, s.detectAll(KindProvider, settings.Providers)...)
	capabilities = append(capabilities, s.detectAll(KindTerminal, settings.Terminals)...)
	sort.Slice(capabilities, func(i, j int) bool {
		if capabilities[i].Kind == capabilities[j].Kind {
			return capabilities[i].ID < capabilities[j].ID
		}
		return capabilities[i].Kind < capabilities[j].Kind
	})
	return capabilities, nil
}

func (s *Service) firstDetected(kind string, templates map[string]LaunchTemplate) string {
	for _, id := range orderedIDs(templates) {
		template := templates[id]
		if template.Enabled && s.detectTool(kind, id, template).Detected {
			return id
		}
	}
	return ""
}

func (s *Service) detectAll(kind string, templates map[string]LaunchTemplate) []Capability {
	result := make([]Capability, 0, len(templates))
	for id, template := range templates {
		capability := s.detectTool(kind, id, template)
		capability.ID = id
		capability.Kind = kind
		capability.Configured = template.Enabled
		if !template.Enabled && capability.Reason != reasonNotHeld {
			capability.Reason = "disabled in settings"
		}
		result = append(result, capability)
	}
	return result
}

const reasonNotHeld = "the image does not hold it"

// detectTool looks for a tool's command. A provider whose engine does not count is not looked for.
func (s *Service) detectTool(kind, id string, template LaunchTemplate) Capability {
	if engine, ok := providerEngines[id]; ok && kind == KindProvider && len(s.heldEngines) > 0 && !slices.Contains(s.heldEngines, engine) {
		return Capability{Executable: strings.TrimSpace(template.Executable), Reason: reasonNotHeld}
	}
	return s.detect(template.Executable)
}

func (s *Service) detect(executable string) Capability {
	value := strings.TrimSpace(executable)
	if value == "" {
		return Capability{Reason: "executable is not configured"}
	}
	if filepath.IsAbs(value) || strings.ContainsRune(value, filepath.Separator) {
		info, err := s.stat(value)
		if err != nil {
			return Capability{Executable: value, Reason: "configured path was not found"}
		}
		if !info.IsDir() && info.Mode().Perm()&0o111 == 0 {
			return Capability{Executable: value, Reason: "configured path is not executable"}
		}
		return Capability{Detected: true, Executable: value}
	}
	path, err := s.lookPath(value)
	if err != nil {
		return Capability{Executable: value, Reason: "executable was not found on PATH"}
	}
	return Capability{Detected: true, Executable: path}
}

func mergeDefaults(saved Settings, goos string) Settings {
	defaults := defaultSettings(goos)
	for id, template := range saved.Providers {
		if len(template.Args) == 1 && (template.Args[0] == "Read {contextFile} and follow its {intent} instructions for {identifier}." || template.Args[0] == "Read {contextFile}. Use it only as context and wait for the user's request." || template.Args[0] == "The selected card is at {itemPath}. Read that path and its relevant documents as context, then wait for the user's request.") {
			template.Args[0] = defaultCardContextPrompt()
		}
		if len(template.Args) == 2 && template.Args[0] == "--prompt" && template.Args[1] == "The selected card is at {itemPath}. Read that path and its relevant documents as context, then wait for the user's request." {
			template.Args[1] = defaultCardContextPrompt()
		}
		defaults.Providers[id] = template
	}
	for id, template := range saved.Terminals {
		defaults.Terminals[id] = template
	}
	if saved.DefaultProvider != "" {
		defaults.DefaultProvider = saved.DefaultProvider
	}
	if saved.DefaultTerminal != "" {
		defaults.DefaultTerminal = saved.DefaultTerminal
	}
	defaults.Chat = saved.Chat.withDefaults()
	for workspaceID, provider := range saved.WorkspaceProviders {
		if provider = strings.TrimSpace(provider); provider != "" {
			if defaults.WorkspaceProviders == nil {
				defaults.WorkspaceProviders = map[string]string{}
			}
			defaults.WorkspaceProviders[workspaceID] = provider
		}
	}
	return defaults
}

func defaultSettings(goos string) Settings {
	prompt := defaultCardContextPrompt()
	settings := Settings{
		Providers: map[string]LaunchTemplate{
			"claude":   {Enabled: true, Executable: "claude", Args: []string{prompt}},
			"codex":    {Enabled: true, Executable: "codex", Args: []string{prompt}},
			"copilot":  {Enabled: true, Executable: "copilot", Args: []string{prompt}},
			"opencode": {Enabled: true, Executable: "opencode", Args: []string{"--prompt", prompt}},
		},
		Terminals: map[string]LaunchTemplate{},
	}
	if goos == "darwin" {
		settings.Terminals["terminal"] = LaunchTemplate{Enabled: true, Executable: "/System/Applications/Utilities/Terminal.app"}
		settings.Terminals["iterm2"] = LaunchTemplate{Enabled: true, Executable: "/Applications/iTerm.app"}
		settings.Terminals["wezterm"] = LaunchTemplate{Enabled: true, Executable: "wezterm"}
	}
	return settings
}

func orderedIDs(templates map[string]LaunchTemplate) []string {
	preferred := []string{"codex", "claude", "copilot", "opencode", "iterm2", "wezterm", "terminal"}
	seen := map[string]bool{}
	ids := make([]string, 0, len(templates))
	for _, id := range preferred {
		if _, ok := templates[id]; ok {
			ids = append(ids, id)
			seen[id] = true
		}
	}
	remaining := make([]string, 0, len(templates))
	for id := range templates {
		if !seen[id] {
			remaining = append(remaining, id)
		}
	}
	sort.Strings(remaining)
	return append(ids, remaining...)
}

func firstEnabled(templates map[string]LaunchTemplate) string {
	for _, id := range orderedIDs(templates) {
		if templates[id].Enabled {
			return id
		}
	}
	return ""
}

func defaultCardContextPrompt() string {
	return "The selected card is at {itemPath}. Read that path and its relevant documents as context, then fulfill this request: {prompt}"
}

func (c Capability) String() string {
	return fmt.Sprintf("%s:%s", c.Kind, c.ID)
}
