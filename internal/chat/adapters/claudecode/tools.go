package claudecode

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"

	"kode-stream/internal/chat"
	"kode-stream/internal/chat/chattools"
)

// ToolPrefix opens the engine's name of each chat tool.
const ToolPrefix = "mcp__" + chattools.ServerName + "__"

const toolsFile = "chat-tools.json"

// envNoFeatureFlags keeps Claude Code's feature flags out of a turn. They change between two processes and change its
// system prompt with them, and the next turn then writes the whole conversation to the prompt cache again.
const envNoFeatureFlags = "CLAUDE_CODE_DISABLE_FEATURE_FLAGS"

func toolsPath(dir string) string { return filepath.Join(dir, toolsFile) }

func allowedTools(invocation chat.Invocation) []string {
	allowed := []string{}
	if invocation.Tools != nil {
		for _, name := range invocation.Tools.Tools {
			allowed = append(allowed, ToolPrefix+name)
		}
	}
	for _, tool := range invocation.AllowedTools {
		if tool == allowanceEdit {
			allowed = append(allowed, allowanceEdit+"("+checkoutFiles+")")
		}
	}
	return allowed
}

type mcpServer struct {
	Command string            `json:"command"`
	Args    []string          `json:"args"`
	Env     map[string]string `json:"env"`
}

// writeTools writes the MCP configuration of one turn and returns how to remove it. The agent can read a file in the
// chat's directory, so this one names the token's variable and never the token.
func writeTools(dir, command string, server *chat.ToolServer) (func(), error) {
	data, err := json.MarshalIndent(map[string]any{"mcpServers": map[string]mcpServer{chattools.ServerName: {
		Command: command,
		Args:    []string{chattools.Command},
		Env:     map[string]string{chattools.EnvURL: server.URL, chattools.EnvToken: "${" + chattools.EnvToken + "}"},
	}}}, "", "  ")
	if err != nil {
		return nil, err
	}
	path := toolsPath(dir)
	// A server that was killed leaves the file of its last turn.
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if err := os.WriteFile(path, data, 0o600); err != nil {
		return nil, err
	}
	return func() { _ = os.Remove(path) }, nil
}

// environment adds the token to the variables of the provider profile, for the engine's process only.
func environment(invocation chat.Invocation) map[string]string {
	env := make(map[string]string, len(invocation.Settings.Env)+2)
	env[envNoFeatureFlags] = "1"
	for name, value := range invocation.Settings.Env {
		env[name] = value
	}
	if invocation.Tools != nil {
		env[chattools.EnvToken] = invocation.Tools.Token
	}
	return env
}
