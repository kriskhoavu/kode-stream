package claudecode

import (
	"encoding/json"
	"strings"

	"kode-stream/internal/chat"
	"kode-stream/internal/harness/domain"
)

// parser reads the CLI's stream-json. With partial messages on, an answer comes twice: in parts as it is written, then
// whole. The parts are used, and the whole text only when no part came, as for a message the CLI makes itself.
type parser struct {
	emit     func(chat.Event)
	toolText func(string, json.RawMessage) string
	result   chat.Result
	// host answers the questions of a turn that may ask. It is nil for a turn that only reads.
	host *host

	message string
	// streamed is the message whose text came in parts.
	streamed string
	// open says that the last event was text, so another block of text needs a paragraph of its own.
	open bool
}

type line struct {
	Type            string  `json:"type"`
	Subtype         string  `json:"subtype"`
	ParentToolUseID string  `json:"parent_tool_use_id"`
	IsError         bool    `json:"is_error"`
	Result          string  `json:"result"`
	TotalCostUSD    float64 `json:"total_cost_usd"`
	// ModelUsage names what each model cost since the process started, without the turns before it.
	ModelUsage map[string]struct {
		CostUSD float64 `json:"costUSD"`
	} `json:"model_usage_since_last_result"`
	// Error marks a message that the CLI made of a failure.
	Error json.RawMessage `json:"error"`
	Usage struct {
		InputTokens              int64 `json:"input_tokens"`
		OutputTokens             int64 `json:"output_tokens"`
		CacheReadInputTokens     int64 `json:"cache_read_input_tokens"`
		CacheCreationInputTokens int64 `json:"cache_creation_input_tokens"`
	} `json:"usage"`
	Event struct {
		Type    string `json:"type"`
		Message struct {
			ID string `json:"id"`
		} `json:"message"`
		ContentBlock struct {
			Type string `json:"type"`
		} `json:"content_block"`
		Delta struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"delta"`
	} `json:"event"`
	Message struct {
		ID      string          `json:"id"`
		Content json.RawMessage `json:"content"`
	} `json:"message"`
	RequestID string  `json:"request_id"`
	Request   request `json:"request"`
}

type block struct {
	Type  string          `json:"type"`
	ID    string          `json:"id"`
	Text  string          `json:"text"`
	Name  string          `json:"name"`
	Input json.RawMessage `json:"input"`
}

func (p *parser) line(raw []byte) {
	var line line
	if json.Unmarshal(raw, &line) != nil || line.ParentToolUseID != "" {
		return
	}
	switch line.Type {
	case "stream_event":
		p.partial(line)
	case "assistant":
		// The result repeats the words of an error.
		if len(line.Error) == 0 || string(line.Error) == "null" {
			p.whole(line)
		}
	case "control_request":
		if p.host != nil && line.Request.Subtype == "can_use_tool" {
			p.question(line)
		}
	case "result":
		if p.host != nil {
			// The process waits for another message until its input closes.
			p.host.close()
		}
		p.result.Finished = true
		p.result.Failed = line.IsError || (line.Subtype != "" && line.Subtype != "success")
		if p.result.Failed {
			p.result.Error = line.Result
		}
		p.result.Usage = domain.Usage{InputTokens: line.Usage.InputTokens, OutputTokens: line.Usage.OutputTokens, CacheReadTokens: line.Usage.CacheReadInputTokens, CacheWriteTokens: line.Usage.CacheCreationInputTokens}
		p.result.ConversationCostUSD, p.result.TurnCostUSD = line.TotalCostUSD, 0
		for _, model := range line.ModelUsage {
			p.result.TurnCostUSD += model.CostUSD
		}
	}
}

func (p *parser) partial(line line) {
	switch line.Event.Type {
	case "message_start":
		p.message = line.Event.Message.ID
	case "content_block_start":
		if line.Event.ContentBlock.Type == "text" {
			p.paragraph()
		}
	case "content_block_delta":
		if line.Event.Delta.Type == "text_delta" && line.Event.Delta.Text != "" {
			p.streamed = p.message
			p.text(line.Event.Delta.Text)
		}
	}
}

func (p *parser) whole(line line) {
	var blocks []block
	if json.Unmarshal(line.Message.Content, &blocks) != nil {
		return
	}
	for _, block := range blocks {
		switch {
		case block.Type == "tool_use":
			p.open = false
			p.emit(chat.Event{Type: chat.EventTool, Tool: block.Name, Text: p.toolText(block.Name, block.Input), Files: files(block.Input), ToolUseID: block.ID})
		case block.Type == "text" && strings.TrimSpace(block.Text) != "" && (line.Message.ID == "" || line.Message.ID != p.streamed):
			p.paragraph()
			p.text(block.Text)
		}
	}
}

func (p *parser) paragraph() {
	if p.open {
		p.text("\n\n")
	}
}

func (p *parser) text(text string) {
	p.open = true
	p.emit(chat.Event{Type: chat.EventText, Text: text})
}

// question hands a permission question to the person. The plan that ExitPlanMode holds is part of the answer, so it
// becomes text first.
func (p *parser) question(line line) {
	asked := line.Request
	if p.host.isChatTool(asked.ToolName) {
		p.host.allow(line.RequestID, asked)
		return
	}
	var plan *string
	if asked.ToolName == exitPlanMode {
		var proposal struct {
			Plan string `json:"plan"`
		}
		_ = json.Unmarshal(asked.Input, &proposal)
		text := strings.TrimSpace(proposal.Plan)
		if plan = &text; text != "" {
			p.paragraph()
			p.text(text)
		}
	}
	p.host.ask(line.RequestID, asked, chat.Question{
		ID: line.RequestID, Tool: asked.ToolName, Text: p.toolText(asked.ToolName, asked.Input), Files: files(asked.Input), Input: asked.Input,
		ToolUseID: asked.ToolUseID, Allowance: p.host.allowance(asked), Plan: plan,
	})
}

// files names what a tool was asked to open: the file of Read, Edit and Write, and the folder or file of Grep and Glob.
func files(input json.RawMessage) []string {
	var named struct {
		FilePath string `json:"file_path"`
		Path     string `json:"path"`
	}
	if json.Unmarshal(input, &named) != nil {
		return nil
	}
	found := []string{}
	for _, path := range []string{named.FilePath, named.Path} {
		if path != "" {
			found = append(found, path)
		}
	}
	return found
}
