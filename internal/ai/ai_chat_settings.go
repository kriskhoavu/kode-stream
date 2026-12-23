package ai

import (
	"fmt"
	"regexp"
	"strings"
)

const (
	defaultChatTurnsTogether = 3
	maxChatTurnsTogether     = 20
)

// The model is an argument of the CLI, so it never starts with a dash.
var chatModel = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:/@\[\]-]{0,127}$`)

// ChatSettings holds what a person chooses for every chat.
type ChatSettings struct {
	// Model is the model of a chat's turns. Empty keeps the CLI's own default.
	Model string `json:"model" yaml:"model"`
	// TurnsTogether bounds the chat turns that run at the same time.
	TurnsTogether int `json:"turnsTogether" yaml:"turnsTogether"`
}

func (c ChatSettings) withDefaults() ChatSettings {
	c.Model = strings.TrimSpace(c.Model)
	if c.TurnsTogether == 0 {
		c.TurnsTogether = defaultChatTurnsTogether
	}
	return c
}

func validateChat(chat ChatSettings) error {
	if chat.Model != "" && !chatModel.MatchString(chat.Model) {
		return fmt.Errorf("the chat's model %q is not a model name", chat.Model)
	}
	if chat.TurnsTogether < 0 || chat.TurnsTogether > maxChatTurnsTogether {
		return fmt.Errorf("the chat turns that run together must be between 1 and %d", maxChatTurnsTogether)
	}
	return nil
}

// ChatEngine is what a chat's turn takes from the settings of the Claude provider.
type ChatEngine struct {
	Executable string
	// Env holds the variables of the provider's profile. Empty keeps the CLI's own sign-in.
	Env map[string]string
	ChatSettings
}

// ChatEngine reads the settings for one turn. It fails when the Claude provider is off, not installed or on a profile
// that cannot run.
func (s *Service) ChatEngine() (ChatEngine, error) {
	settings, err := s.Settings()
	if err != nil {
		return ChatEngine{}, err
	}
	const provider = "claude"
	template, capability, err := s.embeddedProvider(provider)
	if err != nil {
		return ChatEngine{}, err
	}
	env, _, err := s.terminalProfile(provider, template)
	if err != nil {
		return ChatEngine{}, err
	}
	return ChatEngine{Executable: capability.Executable, Env: env, ChatSettings: settings.Chat}, nil
}
