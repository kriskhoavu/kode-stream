package ai

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"regexp"
	"strings"
)

const claudeActivityMaxText = 600

// Tool output stays out: it says nothing about what the model decided.
func ReadClaudeTranscriptActivity(path string, limit int) ([]ClaudeTurn, error) {
	page, err := readActivityPage(path, 0, limit, transcriptActivity)
	return page.Turns, err
}

// ClaudeTranscriptPage is a part of a transcript, in order.
type ClaudeTranscriptPage struct {
	Turns []ClaudeTurn
	// Before is the cursor of the entries older than these, or 0 when none is older.
	Before int
	// Total counts every entry of the transcript.
	Total int
}

// ReadClaudeTranscriptPage reads the entries before a cursor, or the last ones when before is 0. It keeps every text
// whole, for a reader who has no terminal to see the rest. The CLI only appends to a transcript, so a cursor stays
// valid.
func ReadClaudeTranscriptPage(path string, before, limit int) (ClaudeTranscriptPage, error) {
	return readActivityPage(path, before, limit, wholeActivity)
}

func readActivityPage(path string, before, limit int, entries func(claudeTranscriptLine) []ClaudeTurn) (ClaudeTranscriptPage, error) {
	if limit <= 0 || limit > ClaudeTranscriptMaxTail {
		limit = ClaudeTranscriptMaxTail
	}
	page := ClaudeTranscriptPage{Turns: []ClaudeTurn{}}
	err := readTranscriptLines(path, func(line claudeTranscriptLine, _ []byte) {
		for _, turn := range entries(line) {
			page.Total++
			if before > 0 && page.Total > before {
				continue
			}
			page.Turns = append(page.Turns, turn)
			if len(page.Turns) > limit {
				page.Turns = page.Turns[1:]
				page.Before++
			}
		}
	})
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return ClaudeTranscriptPage{}, err
	}
	return page, nil
}

func transcriptActivity(line claudeTranscriptLine) []ClaudeTurn {
	return activityOf(line, claudeTurnMaxText, func(text string) bool { return strings.HasPrefix(text, "<") })
}

// attachedMarkup opens what the CLI itself files as a person's message. A person may write other markup.
var attachedMarkup = regexp.MustCompile(`^<(system-reminder|command-|local-command-|bash-|task-notification)`)

// noAnswer is what the CLI files as the answer of a turn that was stopped, when the conversation continues.
const noAnswer = "No response requested."

func wholeActivity(line claudeTranscriptLine) []ClaudeTurn {
	turns := activityOf(line, 0, attachedMarkup.MatchString)
	if len(turns) == 1 && turns[0].Role == "assistant" && turns[0].Text == noAnswer {
		return nil
	}
	return turns
}

// activityOf cuts a text at maxText characters, or keeps it whole when maxText is 0. attached names the text of a
// person's message that the person did not write.
func activityOf(line claudeTranscriptLine, maxText int, attached func(string) bool) []ClaudeTurn {
	if (line.Type != "user" && line.Type != "assistant") || line.IsSidechain || line.IsMeta || line.Message == nil {
		return nil
	}
	turns := []ClaudeTurn{}
	add := func(role, text string) {
		text = strings.TrimSpace(text)
		if text == "" || (line.Type == "user" && attached(text)) {
			return
		}
		if maxText > 0 {
			text = clipText(text, maxText)
		}
		turns = append(turns, ClaudeTurn{Role: role, Text: text, At: line.Timestamp})
	}
	var plain string
	if json.Unmarshal(line.Message.Content, &plain) == nil {
		add(line.Type, plain)
		return turns
	}
	var blocks []struct {
		Type     string          `json:"type"`
		Text     string          `json:"text"`
		Thinking string          `json:"thinking"`
		Name     string          `json:"name"`
		Input    json.RawMessage `json:"input"`
	}
	if json.Unmarshal(line.Message.Content, &blocks) != nil {
		return nil
	}
	for _, block := range blocks {
		switch block.Type {
		case "text":
			add(line.Type, block.Text)
		case "thinking":
			add("thinking", block.Thinking)
		case "tool_use":
			add("tool", ClaudeToolCallText(block.Name, block.Input))
		}
	}
	return turns
}

// chatToolPrefix opens Claude Code's name of a chat tool. The chat's engine adapter names the server.
const chatToolPrefix = "mcp__kode-stream__"

func chatToolCallText(tool string, input json.RawMessage) string {
	var fields struct{ Query, Item, File, Slug, Title, Task string }
	_ = json.Unmarshal(input, &fields)
	text := map[string]string{
		"list_workspaces": "List the workspaces",
		"link_workspace":  "Link this chat to a workspace",
		"search_items":    "Search the plans for “" + fields.Query + "”",
		"read_item":       "Read the plan " + strings.TrimSpace(fields.Item+" "+fields.File),
		"search_wiki":     "Search the wiki for “" + fields.Query + "”",
		"read_wiki_page":  "Read the wiki page " + fields.Slug,
		"create_request":  "Create the request “" + fields.Title + "”",
		"get_task":        "Read the task " + fields.Task,
	}[tool]
	if text == "" {
		text = strings.ReplaceAll(tool, "_", " ")
	}
	return "Kode Stream · " + clipText(text, claudeActivityMaxText)
}

// ClaudeToolCallText describes a tool call in one line: the tool, and what it works on.
func ClaudeToolCallText(name string, input json.RawMessage) string {
	if tool, ok := strings.CutPrefix(name, chatToolPrefix); ok {
		return chatToolCallText(tool, input)
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal(input, &fields) != nil || len(fields) == 0 {
		return name
	}
	for _, key := range []string{"description", "command", "file_path", "path", "pattern", "query", "url", "prompt", "skill"} {
		var value string
		if raw, ok := fields[key]; ok && json.Unmarshal(raw, &value) == nil && strings.TrimSpace(value) != "" {
			return name + " · " + clipText(value, claudeActivityMaxText)
		}
	}
	compact := bytes.Buffer{}
	if json.Compact(&compact, input) != nil {
		return name
	}
	return name + " · " + clipText(compact.String(), claudeActivityMaxText)
}

func clipText(text string, max int) string {
	text = strings.TrimSpace(text)
	if runes := []rune(text); len(runes) > max {
		return string(runes[:max]) + "…"
	}
	return text
}
