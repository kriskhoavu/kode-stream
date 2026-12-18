package api

import (
	"encoding/json"
	"errors"
	"net/http"

	appworkspace "kode-stream/internal/workspace"
	"kode-stream/internal/workspace/hosted"
)

// hostedController lets an admin add a hosted workspace from the allowed remotes, and remove one. The workspaces file
// declares the others, and only the file changes those.
type hostedController struct {
	manager    *hosted.Manager
	workspaces *appworkspace.Service
}

type hostedWorkspaces struct {
	AllowedRemotes []string `json:"allowedRemotes"`
	// JiraIntegrations are the Jira integrations of the workspaces file. An added workspace uses one or has no Jira.
	JiraIntegrations []hosted.JiraOption `json:"jiraIntegrations"`
	Workspaces       []hosted.Entry      `json:"workspaces"`
}

func (a *hostedController) list(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, hostedWorkspaces{AllowedRemotes: a.manager.Allowed.Entries(), JiraIntegrations: a.manager.JiraOptions(), Workspaces: a.manager.Entries()})
}

// add answers 202: the clone runs on, and the list reports how it went.
func (a *hostedController) add(w http.ResponseWriter, r *http.Request) {
	var input hosted.AddInput
	// A field the input does not have is refused, so a body cannot bring its own Jira host or token variable.
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	entry, err := a.manager.Add(input)
	if err != nil {
		respondHosted(w, err)
		return
	}
	writeJSON(w, http.StatusAccepted, entry)
}

func (a *hostedController) remove(w http.ResponseWriter, r *http.Request) {
	if err := a.manager.Remove(r.Context(), r.PathValue("id"), a.workspaces.Delete); err != nil {
		respondHosted(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func respondHosted(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, hosted.ErrNotAllowed):
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error(), "code": "remote_not_allowed"})
	case errors.Is(err, hosted.ErrUnknown):
		writeError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, hosted.ErrDeclared), errors.Is(err, hosted.ErrTaken), errors.Is(err, hosted.ErrBusy):
		writeError(w, http.StatusConflict, err.Error())
	default:
		writeError(w, http.StatusBadRequest, err.Error())
	}
}
