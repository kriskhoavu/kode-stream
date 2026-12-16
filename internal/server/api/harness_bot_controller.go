package api

import (
	"crypto/subtle"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"kode-stream/internal/harness"
	"kode-stream/internal/harness/domain"
)

// Bot routes carry no signed-in session. The bearer token is compared in constant time.
type harnessBotController struct {
	harness *harness.Service
}

func (a *harnessBotController) route(handler http.HandlerFunc) gin.HandlerFunc {
	return guardedHTTPHandler(a.harness != nil, "Headless is unavailable", func(w http.ResponseWriter, r *http.Request) {
		token := a.harness.Config().BotToken
		if token == "" {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the harness bot token is not configured", "code": "unavailable", "recoveryHint": "Set " + harness.EnvBotToken + " and restart Kode Stream."})
			return
		}
		presented, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !ok || subtle.ConstantTimeCompare([]byte(strings.TrimSpace(presented)), []byte(token)) != 1 {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "a valid bot token is required", "code": "unauthorized"})
			return
		}
		if !a.harness.Supported() {
			writeHarnessError(w, domain.ErrUnsupported)
			return
		}
		handler(w, r)
	})
}

func (a *harnessBotController) status(w http.ResponseWriter, r *http.Request) {
	status, err := a.harness.Status(r.Context())
	if err != nil {
		writeHarnessError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, status)
}

func (a *harnessBotController) queue(w http.ResponseWriter, r *http.Request) {
	tasks, err := a.harness.Queue(r.Context(), "", queryLimit(r, 10, 50))
	if err != nil {
		writeHarnessError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"tasks": tasks})
}

func (a *harnessBotController) approvals(w http.ResponseWriter, r *http.Request) {
	approvals, err := a.harness.Approvals(r.Context(), domain.ApprovalFilter{States: []domain.ApprovalState{domain.ApprovalRequested}, Limit: 50})
	if err != nil {
		writeHarnessError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"approvals": approvals})
}

func (a *harnessBotController) run(w http.ResponseWriter, r *http.Request) {
	run, err := a.harness.Run(r.Context(), r.PathValue("id"))
	if err != nil {
		writeHarnessError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, run)
}

type harnessBotActor struct {
	PersonID    string `json:"personId"`
	Email       string `json:"email"`
	DisplayName string `json:"displayName"`
}

type harnessBotDecision struct {
	Decision         string          `json:"decision"`
	Reason           string          `json:"reason"`
	RequestID        string          `json:"requestId"`
	IdempotencyKey   string          `json:"idempotencyKey"`
	ExpectedRevision *int64          `json:"expectedRevision"`
	Actor            harnessBotActor `json:"actor"`
}

func (a *harnessBotController) decodeDecision(w http.ResponseWriter, r *http.Request) (harness.DecideInput, bool) {
	var request harnessBotDecision
	if !decodeLimitedJSON(w, r, &request, maxHarnessBodyBytes, true) {
		return harness.DecideInput{}, false
	}
	if strings.TrimSpace(request.Actor.PersonID) == "" {
		writeHarnessInvalid(w, "actor.personId is required")
		return harness.DecideInput{}, false
	}
	name := strings.TrimSpace(request.Actor.DisplayName)
	if name == "" {
		name = request.Actor.Email
	}
	actor := domain.Actor{ActorID: "webex:" + strings.TrimSpace(request.Actor.PersonID), DisplayName: boundedHeader(name), Email: boundedHeader(request.Actor.Email)}
	return harness.DecideInput{Decision: harness.Decision(request.Decision), Reason: request.Reason, IdempotencyKey: request.IdempotencyKey, ExpectedRevision: request.ExpectedRevision, RequestID: request.RequestID, Actor: actor, Channel: domain.ChannelWebex}, true
}

func boundedHeader(value string) string {
	value = strings.TrimSpace(value)
	if len([]rune(value)) > 200 {
		return string([]rune(value)[:200])
	}
	return value
}

func (a *harnessBotController) decideApproval(w http.ResponseWriter, r *http.Request) {
	input, ok := a.decodeDecision(w, r)
	if !ok {
		return
	}
	approval, err := a.harness.Decide(r.Context(), r.PathValue("id"), input)
	writeHarnessDecision(w, approval, err)
}

func (a *harnessBotController) decideRun(w http.ResponseWriter, r *http.Request) {
	input, ok := a.decodeDecision(w, r)
	if !ok {
		return
	}
	approval, err := a.harness.DecideRun(r.Context(), r.PathValue("id"), input)
	writeHarnessDecision(w, approval, err)
}

type harnessBotTask struct {
	WorkspaceID    string          `json:"workspaceId"`
	Key            string          `json:"key"`
	StartNow       bool            `json:"startNow"`
	IdempotencyKey string          `json:"idempotencyKey"`
	Person         harnessBotActor `json:"person"`
}

// createTask names a ticket by key. The harness reads the ticket itself, so the bot sends no ticket text.
func (a *harnessBotController) createTask(w http.ResponseWriter, r *http.Request) {
	var request harnessBotTask
	if !decodeLimitedJSON(w, r, &request, maxHarnessBodyBytes, true) {
		return
	}
	actor, ok := botTaskActor(w, request.Person, request.IdempotencyKey)
	if !ok {
		return
	}
	input := harness.CreateTaskInput{WorkspaceID: request.WorkspaceID, Key: request.Key, StartNow: request.StartNow, IdempotencyKey: request.IdempotencyKey}
	task, created, err := a.harness.CreateTaskFromSource(r.Context(), input, actor, domain.ChannelWebex)
	task.Body = ""
	switch {
	case harness.IsUnreadableKey(err):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": err.Error(), "code": "unreadable_key"})
	case err != nil:
		writeHarnessError(w, err)
	case created:
		writeJSON(w, http.StatusCreated, task)
	default:
		writeJSON(w, http.StatusOK, task)
	}
}

// botTaskActor names the person a bot creates a task for. It answers 400 itself when the person or the key is missing.
func botTaskActor(w http.ResponseWriter, person harnessBotActor, idempotencyKey string) (domain.Actor, bool) {
	if strings.TrimSpace(person.PersonID) == "" {
		writeHarnessInvalid(w, "person.personId is required")
		return domain.Actor{}, false
	}
	if strings.TrimSpace(idempotencyKey) == "" {
		writeHarnessInvalid(w, "idempotencyKey is required")
		return domain.Actor{}, false
	}
	name := strings.TrimSpace(person.DisplayName)
	if name == "" {
		name = person.Email
	}
	return domain.Actor{ActorID: "webex:" + strings.TrimSpace(person.PersonID), DisplayName: boundedHeader(name), Email: boundedHeader(person.Email)}, true
}

type harnessBotRequest struct {
	WorkspaceID    string          `json:"workspaceId"`
	Title          string          `json:"title"`
	Text           string          `json:"text"`
	StartNow       bool            `json:"startNow"`
	AskQuestions   *bool           `json:"askQuestions"`
	IdempotencyKey string          `json:"idempotencyKey"`
	Person         harnessBotActor `json:"person"`
}

// createRequest takes a task as text. The harness keeps the text in the task, and no source lists it.
func (a *harnessBotController) createRequest(w http.ResponseWriter, r *http.Request) {
	var request harnessBotRequest
	if !decodeLimitedJSON(w, r, &request, maxHarnessBodyBytes, true) {
		return
	}
	actor, ok := botTaskActor(w, request.Person, request.IdempotencyKey)
	if !ok {
		return
	}
	input := harness.CreateRequestInput{WorkspaceID: request.WorkspaceID, Title: request.Title, Text: request.Text, StartNow: request.StartNow, AskQuestions: request.AskQuestions, IdempotencyKey: request.IdempotencyKey}
	task, created, err := a.harness.CreateRequest(r.Context(), input, actor, domain.ChannelWebex)
	task.Body = ""
	switch {
	case harness.IsTextTooLong(err):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": err.Error(), "code": "text_too_long"})
	case err != nil:
		writeHarnessError(w, err)
	case created:
		writeJSON(w, http.StatusCreated, task)
	default:
		writeJSON(w, http.StatusOK, task)
	}
}
