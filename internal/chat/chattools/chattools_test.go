package chattools

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestTheServerSpeaksTheProtocolAndPassesACallOn(t *testing.T) {
	calls := 0
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		var call CallRequest
		_ = json.NewDecoder(r.Body).Decode(&call)
		if r.URL.Path != CallPath || r.Header.Get("Authorization") != "Bearer secret" {
			t.Errorf("path = %s", r.URL.Path)
		}
		if call.Tool == "link_workspace" {
			w.WriteHeader(http.StatusConflict)
			_, _ = w.Write([]byte(`{"error":"already linked"}`))
			return
		}
		_ = json.NewEncoder(w).Encode(CallResponse{Text: "got " + string(call.Arguments)})
	}))
	defer backend.Close()
	server, err := New(backend.URL, "secret")
	if err != nil {
		t.Fatal(err)
	}
	var out strings.Builder
	in := strings.Join([]string{
		`{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2024-11-05"}}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		``,
		`{"jsonrpc":"2.0","id":"a","method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"search_items","arguments":{"query":"x"}}}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"link_workspace","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":4,"method":"resources/list"}`,
		`not json`,
		`{"jsonrpc":"2.0","id":5,"method":"ping"}`,
	}, "\n")
	if err := server.Serve(context.Background(), strings.NewReader(in), &out); err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	for i, want := range []string{`"protocolVersion":"2024-11-05"`, `"name":"list_workspaces"`, `got {\"query\":\"x\"}`, `"isError":true`, `-32601`, `-32700`, `"id":5,"result":{}`} {
		if i >= len(lines) || !strings.Contains(lines[i], want) {
			t.Fatalf("answer %d lacks %s in\n%s", i, want, out.String())
		}
	}
	if len(lines) != 7 || calls != 2 || !strings.Contains(lines[3], "already linked") || strings.Contains(out.String(), "secret") {
		t.Fatalf("%d calls, answers:\n%s", calls, out.String())
	}
}

func TestTheCommandNeedsATurn(t *testing.T) {
	if _, err := New("http://127.0.0.1:1", ""); err == nil {
		t.Fatal("a server without a token started")
	}
	server, _ := New("http://127.0.0.1:1", "secret")
	if _, err := server.call(context.Background(), CallRequest{Tool: "list_workspaces"}); err == nil || strings.Contains(err.Error(), "secret") {
		t.Fatalf("err = %v", err)
	}
}
