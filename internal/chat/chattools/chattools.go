// Package chattools is the MCP server that a chat's engine starts for one turn. It speaks JSON-RPC on standard input and
// output, one message a line, and hands each call to the Kode Stream server that started the turn.
package chattools

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"

	"kode-stream/internal/chat"
)

const (
	// ServerName names the tools for the engine: mcp__<ServerName>__<tool>.
	ServerName = "kode-stream"
	// Command is the command of this binary that runs the server.
	Command = "chat-tools"
	// EnvURL and EnvToken reach the process in its environment. No argument holds them, and no log line does.
	EnvURL   = "KS_CHAT_TOOLS_URL"
	EnvToken = "KS_CHAT_TOOLS_TOKEN"
	// CallPath is the server's route for a call.
	CallPath = "/api/chat/tools/call"

	protocolVersion = "2025-06-18"
	callTimeout     = 60 * time.Second
	maxLine         = 1 << 20
	maxResponse     = 1 << 20

	codeParse          = -32700
	codeInvalidRequest = -32600
	codeUnknownMethod  = -32601
	codeInvalidParams  = -32602
)

// CallRequest is the body of a call. It names no chat: the token does.
type CallRequest struct {
	Tool      string          `json:"tool"`
	Arguments json.RawMessage `json:"arguments,omitempty"`
}

type CallResponse struct {
	Text string `json:"text"`
}

type Server struct {
	URL    string
	Token  string
	client *http.Client
}

// New never uses a proxy: the call stays on this computer.
func New(url, token string) (*Server, error) {
	if url == "" || token == "" {
		return nil, errors.New("chat-tools runs only inside a chat's turn: Kode Stream sets " + EnvURL + " and " + EnvToken)
	}
	return &Server{URL: url, Token: token, client: &http.Client{
		Timeout:       callTimeout,
		Transport:     &http.Transport{},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}, nil
}

type request struct {
	ID     json.RawMessage `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type response struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

// Serve answers until the input ends.
func (s *Server) Serve(ctx context.Context, in io.Reader, out io.Writer) error {
	lines := bufio.NewScanner(in)
	lines.Buffer(make([]byte, 0, 64<<10), maxLine)
	encoder := json.NewEncoder(out)
	encoder.SetEscapeHTML(false)
	for lines.Scan() {
		line := bytes.TrimSpace(lines.Bytes())
		if len(line) == 0 {
			continue
		}
		if answer := s.answer(ctx, line); answer != nil {
			if err := encoder.Encode(answer); err != nil {
				return err
			}
		}
	}
	return lines.Err()
}

func (s *Server) answer(ctx context.Context, line []byte) *response {
	var call request
	if err := json.Unmarshal(line, &call); err != nil {
		return &response{JSONRPC: "2.0", ID: json.RawMessage("null"), Error: &rpcError{codeParse, "the message is not JSON"}}
	}
	if len(call.ID) == 0 {
		return nil // a notification gets no answer
	}
	reply := &response{JSONRPC: "2.0", ID: call.ID}
	switch call.Method {
	case "initialize":
		reply.Result = map[string]any{
			"protocolVersion": agreedVersion(call.Params),
			"capabilities":    map[string]any{"tools": map[string]any{}},
			"serverInfo":      map[string]string{"name": ServerName, "version": "1"},
		}
	case "ping":
		reply.Result = map[string]any{}
	case "tools/list":
		reply.Result = map[string]any{"tools": chat.Tools()}
	case "tools/call":
		var params struct {
			Name      string          `json:"name"`
			Arguments json.RawMessage `json:"arguments"`
		}
		if err := json.Unmarshal(call.Params, &params); err != nil || params.Name == "" {
			reply.Error = &rpcError{codeInvalidParams, "tools/call needs the name of a tool"}
			break
		}
		text, err := s.call(ctx, CallRequest{Tool: params.Name, Arguments: params.Arguments})
		if err != nil {
			text = err.Error()
		}
		// A refusal is a result that the engine reads, so it can correct the call or tell the person.
		reply.Result = map[string]any{"content": []map[string]string{{"type": "text", "text": text}}, "isError": err != nil}
	case "":
		reply.Error = &rpcError{codeInvalidRequest, "the message names no method"}
	default:
		reply.Error = &rpcError{codeUnknownMethod, "unknown method"}
	}
	return reply
}

// agreedVersion repeats the client's version. This server uses only what every version has.
func agreedVersion(params json.RawMessage) string {
	var asked struct {
		ProtocolVersion string `json:"protocolVersion"`
	}
	if json.Unmarshal(params, &asked) != nil || asked.ProtocolVersion == "" {
		return protocolVersion
	}
	return asked.ProtocolVersion
}

func (s *Server) call(ctx context.Context, call CallRequest) (string, error) {
	body, err := json.Marshal(call)
	if err != nil {
		return "", errors.New("the arguments are not JSON")
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, s.URL+CallPath, bytes.NewReader(body))
	if err != nil {
		return "", errors.New("the address of Kode Stream is not valid")
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Authorization", "Bearer "+s.Token)
	answer, err := s.client.Do(request)
	if err != nil {
		return "", errors.New("Kode Stream did not answer")
	}
	defer answer.Body.Close()
	data, err := io.ReadAll(io.LimitReader(answer.Body, maxResponse))
	if err != nil {
		return "", errors.New("the answer of Kode Stream was cut")
	}
	if answer.StatusCode != http.StatusOK {
		var refusal struct {
			Error string `json:"error"`
		}
		if json.Unmarshal(data, &refusal) != nil || refusal.Error == "" {
			return "", fmt.Errorf("Kode Stream refused the call with status %d", answer.StatusCode)
		}
		return "", errors.New(refusal.Error)
	}
	var result CallResponse
	if err := json.Unmarshal(data, &result); err != nil {
		return "", errors.New("the answer of Kode Stream cannot be read")
	}
	return result.Text, nil
}
