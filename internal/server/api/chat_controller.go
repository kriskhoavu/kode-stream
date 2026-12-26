package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"kode-stream/internal/chat"
	"kode-stream/internal/chat/chattools"
	"kode-stream/internal/harness/domain"
	"kode-stream/internal/navigation"
)

// A message is JSON text, so its body is larger than the message.
const (
	maxChatBodyBytes int64 = 2 * chat.MaxMessageBytes
	// The text of a request is the largest argument, and JSON may write one byte of it as six.
	maxToolBodyBytes int64 = 8 * domain.MaxTaskBodyBytes
	// Every note of a full board, as JSON text.
	maxNotesBodyBytes int64 = 2 * chat.MaxNotes * (chat.MaxNoteBytes + 256)
)

type chatController struct{ chats *chat.Service }

func (a *chatController) route(handler http.HandlerFunc) gin.HandlerFunc {
	return guardedHTTPHandler(a.chats != nil, "chat is unavailable", handler)
}

func chatOwner(r *http.Request) string {
	if session, ok := authSessionFromContext(r.Context()); ok {
		return session.User.ID
	}
	return navigation.LocalOwner
}

func respondChat(w http.ResponseWriter, status int, data any, err error) {
	var invalid chat.InvalidError
	fail := func(status int, code, hint string) {
		body := map[string]string{"error": err.Error(), "code": code}
		if hint != "" {
			body["recoveryHint"] = hint
		}
		writeJSON(w, status, body)
	}
	switch {
	case err == nil:
		writeJSON(w, status, data)
	case errors.As(err, &invalid):
		fail(http.StatusBadRequest, "invalid_request", "")
	case errors.Is(err, chat.ErrNotFound), errors.Is(err, chat.ErrNoClaudeSession):
		fail(http.StatusNotFound, "not_found", "")
	case errors.Is(err, chat.ErrNothingFound):
		fail(http.StatusNotFound, "nothing_found", "")
	case errors.Is(err, chat.ErrToolToken):
		fail(http.StatusUnauthorized, "unauthorized", "")
	case errors.Is(err, chat.ErrLinked):
		fail(http.StatusConflict, "already_linked", "")
	case errors.Is(err, chat.ErrNotLinked):
		fail(http.StatusConflict, "not_linked", "")
	case errors.Is(err, chat.ErrHosted), errors.Is(err, chat.ErrMayNotEdit):
		fail(http.StatusForbidden, "forbidden", "")
	case errors.Is(err, chat.ErrNoCheckout):
		fail(http.StatusConflict, "no_checkout", "")
	case errors.Is(err, chat.ErrTerminalOpen):
		fail(http.StatusConflict, "terminal_open", "Close that terminal, then try again.")
	case errors.Is(err, chat.ErrNotOnCheckout):
		fail(http.StatusConflict, "not_on_checkout", "Choose a level above Read only and send a message first.")
	case errors.Is(err, chat.ErrQuestionClosed):
		fail(http.StatusConflict, "question_closed", "")
	case errors.Is(err, chat.ErrOtherWorkspace):
		fail(http.StatusForbidden, "other_workspace", "")
	case errors.Is(err, chat.ErrOtherTask):
		fail(http.StatusForbidden, "other_chat", "")
	case errors.Is(err, chat.ErrTurnRunning):
		fail(http.StatusConflict, "turn_running", "Wait for the answer or stop it, then try again.")
	case errors.Is(err, chat.ErrTurnLimit):
		fail(http.StatusConflict, "turn_limit", "Wait for another chat to finish, or raise the limit in Settings, AI tools.")
	case errors.Is(err, chat.ErrEngineUnavailable):
		fail(http.StatusServiceUnavailable, "engine_unavailable", "Check the Claude provider in Settings, AI tools.")
	default:
		fail(http.StatusInternalServerError, "internal", "")
	}
}

func (a *chatController) list(w http.ResponseWriter, r *http.Request) {
	chats, err := a.chats.List(r.Context(), chatOwner(r))
	respondChat(w, http.StatusOK, chats, err)
}

// create starts an empty chat, or with fromClaudeSession a chat that continues a Claude session. A request without a body
// is one for an empty chat in No Workspace that reads.
func (a *chatController) create(w http.ResponseWriter, r *http.Request) {
	var input struct {
		FromClaudeSession *string    `json:"fromClaudeSession"`
		WorkspaceID       string     `json:"workspaceId"`
		Level             chat.Level `json:"level"`
		ItemKey           string     `json:"itemKey"`
	}
	if r.ContentLength != 0 && !decodeLimitedJSON(w, r, &input, maxChatBodyBytes, true) {
		return
	}
	asked := chat.NewChat{WorkspaceID: input.WorkspaceID, Level: input.Level, ItemKey: input.ItemKey}
	if input.FromClaudeSession != nil {
		created, err := a.chats.Continue(r.Context(), chatOwner(r), *input.FromClaudeSession, asked)
		respondChat(w, http.StatusCreated, created, err)
		return
	}
	created, err := a.chats.Create(r.Context(), chatOwner(r), asked)
	respondChat(w, http.StatusCreated, created, err)
}

func (a *chatController) get(w http.ResponseWriter, r *http.Request) {
	found, err := a.chats.Get(r.Context(), chatOwner(r), r.PathValue("id"))
	respondChat(w, http.StatusOK, found, err)
}

// change renames a chat, links it, or removes its link with a workspaceId of null.
func (a *chatController) change(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Title       *string         `json:"title"`
		WorkspaceID json.RawMessage `json:"workspaceId"`
	}
	if !decodeLimitedJSON(w, r, &input, maxChatBodyBytes, true) {
		return
	}
	change := chat.Change{Title: input.Title}
	if len(input.WorkspaceID) > 0 {
		var workspaceID *string
		if err := json.Unmarshal(input.WorkspaceID, &workspaceID); err != nil {
			respondChat(w, 0, nil, chat.InvalidError{Message: "workspaceId must be the id of a workspace, or null"})
			return
		}
		if workspaceID == nil {
			workspaceID = new(string)
		}
		change.WorkspaceID = workspaceID
	}
	if change.Title == nil && change.WorkspaceID == nil {
		respondChat(w, 0, nil, chat.InvalidError{Message: "nothing to change: give a title or a workspaceId"})
		return
	}
	changed, err := a.chats.Update(r.Context(), chatOwner(r), r.PathValue("id"), change)
	respondChat(w, http.StatusOK, changed, err)
}

func (a *chatController) timeline(w http.ResponseWriter, r *http.Request) {
	events, err := a.chats.Timeline(r.Context(), chatOwner(r), r.PathValue("id"))
	respondChat(w, http.StatusOK, map[string]any{"events": events}, err)
}

func (a *chatController) notes(w http.ResponseWriter, r *http.Request) {
	notes, err := a.chats.Notes(r.Context(), chatOwner(r), r.PathValue("id"))
	respondChat(w, http.StatusOK, map[string]any{"notes": notes}, err)
}

// setNotes replaces the chat's notes with the board that the browser holds.
func (a *chatController) setNotes(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Notes []chat.Note `json:"notes"`
	}
	if !decodeLimitedJSON(w, r, &input, maxNotesBodyBytes, true) {
		return
	}
	notes, err := a.chats.SetNotes(r.Context(), chatOwner(r), r.PathValue("id"), input.Notes)
	respondChat(w, http.StatusOK, map[string]any{"notes": notes}, err)
}

// taskChat finds the chat that created a task.
func (a *chatController) taskChat(w http.ResponseWriter, r *http.Request) {
	found, err := a.chats.TaskChat(r.Context(), chatOwner(r), r.PathValue("taskId"))
	respondChat(w, http.StatusOK, found, err)
}

// recordTask notes the task that the person started from the chat.
func (a *chatController) recordTask(w http.ResponseWriter, r *http.Request) {
	var input struct {
		TaskID string `json:"taskId"`
	}
	if !decodeLimitedJSON(w, r, &input, maxChatBodyBytes, true) {
		return
	}
	recorded, err := a.chats.RecordTask(r.Context(), chatOwner(r), r.PathValue("id"), input.TaskID)
	respondChat(w, http.StatusOK, recorded, err)
}

// callTool answers the process of a running turn. The process sends the turn's token from this computer, and no person's
// session. Everything it may do follows from the token.
func (a *chatController) callTool(w http.ResponseWriter, r *http.Request) {
	if !fromLoopback(r) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "the chat tools answer this computer only", "code": "forbidden"})
		return
	}
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok {
		respondChat(w, 0, nil, chat.ErrToolToken)
		return
	}
	var input chattools.CallRequest
	if !decodeLimitedJSON(w, r, &input, maxToolBodyBytes, true) {
		return
	}
	text, err := a.chats.CallTool(r.Context(), strings.TrimSpace(token), input.Tool, input.Arguments)
	respondChat(w, http.StatusOK, chattools.CallResponse{Text: text}, err)
}

// fromLoopback reads the connection's own address. A header can say anything.
func fromLoopback(r *http.Request) bool {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return false
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func (a *chatController) delete(w http.ResponseWriter, r *http.Request) {
	if err := a.chats.Delete(r.Context(), chatOwner(r), r.PathValue("id")); err != nil {
		respondChat(w, 0, nil, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *chatController) send(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Text string `json:"text"`
	}
	if !decodeLimitedJSON(w, r, &input, maxChatBodyBytes, true) {
		return
	}
	answering, err := a.chats.Send(r.Context(), chatOwner(r), r.PathValue("id"), input.Text)
	respondChat(w, http.StatusAccepted, answering, err)
}

func (a *chatController) stop(w http.ResponseWriter, r *http.Request) {
	stopped, err := a.chats.Stop(r.Context(), chatOwner(r), r.PathValue("id"))
	respondChat(w, http.StatusOK, stopped, err)
}

// answer gives the person's answer to an open question of the running turn.
func (a *chatController) answer(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Decision chat.Decision `json:"decision"`
	}
	if !decodeLimitedJSON(w, r, &input, maxChatBodyBytes, true) {
		return
	}
	answered, err := a.chats.AnswerQuestion(r.Context(), chatOwner(r), r.PathValue("id"), r.PathValue("question"), input.Decision)
	respondChat(w, http.StatusOK, answered, err)
}

func (a *chatController) setLevel(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Level chat.Level `json:"level"`
	}
	if !decodeLimitedJSON(w, r, &input, maxChatBodyBytes, true) {
		return
	}
	changed, err := a.chats.SetLevel(r.Context(), chatOwner(r), r.PathValue("id"), input.Level)
	respondChat(w, http.StatusOK, changed, err)
}

// openTerminal resumes the chat's conversation in an embedded terminal. The answer's `terminal` names it.
func (a *chatController) openTerminal(w http.ResponseWriter, r *http.Request) {
	opened, err := a.chats.OpenTerminal(r.Context(), chatOwner(r), r.PathValue("id"))
	respondChat(w, http.StatusOK, opened, err)
}

func (a *chatController) turns(w http.ResponseWriter, r *http.Request) {
	before, limit, err := pageQuery(r)
	if err != nil {
		respondChat(w, 0, nil, err)
		return
	}
	page, err := a.chats.Turns(r.Context(), chatOwner(r), r.PathValue("id"), before, limit)
	respondChat(w, http.StatusOK, page, err)
}

// claudeSessions lists the Claude Code conversations that Kode Stream did not start.
func (a *chatController) claudeSessions(w http.ResponseWriter, r *http.Request) {
	sessions, err := a.chats.ClaudeSessions(r.Context())
	respondChat(w, http.StatusOK, sessions, err)
}

func (a *chatController) claudeSessionTurns(w http.ResponseWriter, r *http.Request) {
	before, limit, err := pageQuery(r)
	if err != nil {
		respondChat(w, 0, nil, err)
		return
	}
	page, err := a.chats.ClaudeSessionTurns(r.Context(), r.PathValue("id"), before, limit)
	respondChat(w, http.StatusOK, page, err)
}

// pageQuery reads the cursor and the size of a page of a conversation.
func pageQuery(r *http.Request) (before, limit int, err error) {
	if raw := strings.TrimSpace(r.URL.Query().Get("before")); raw != "" {
		if before, err = strconv.Atoi(raw); err != nil || before < 1 {
			return 0, 0, chat.InvalidError{Message: "before must be a cursor from an earlier page"}
		}
	}
	return before, queryLimit(r, chat.PageLimit, chat.PageLimit), nil
}

// No event name, so EventSource.onmessage gets every type. A stream outlives its turn, so one stream serves a page for
// as long as the chat is open. The client reconnects with Last-Event-ID.
func (a *chatController) events(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		respondChat(w, 0, nil, errors.New("streaming is not supported"))
		return
	}
	stream, err := a.chats.Stream(r.Context(), chatOwner(r), r.PathValue("id"), strings.TrimSpace(r.Header.Get("Last-Event-ID")))
	if err != nil {
		respondChat(w, 0, nil, err)
		return
	}
	// The request timeout would end a long stream. Only a client that leaves ends it before its lifetime.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), harnessStreamLifetime)
	defer cancel()
	defer context.AfterFunc(r.Context(), func() {
		if errors.Is(r.Context().Err(), context.Canceled) {
			cancel()
		}
	})()

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	for {
		wait, stopWaiting := context.WithTimeout(ctx, harnessKeepAlive)
		events, err := stream.Next(wait)
		stopWaiting()
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			if _, err := fmt.Fprint(w, ": keepalive\n\n"); err != nil {
				return
			}
		}
		for _, event := range events {
			if !writeChatEvent(w, event) {
				return
			}
		}
		flusher.Flush()
	}
}

func writeChatEvent(w http.ResponseWriter, event chat.Event) bool {
	data, err := json.Marshal(event)
	if err != nil {
		return true
	}
	if event.ID != "" {
		if _, err := fmt.Fprintf(w, "id: %s\n", event.ID); err != nil {
			return false
		}
	}
	_, err = fmt.Fprintf(w, "data: %s\n\n", data)
	return err == nil
}
