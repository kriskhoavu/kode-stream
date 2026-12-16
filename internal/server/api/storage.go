package api

import (
	"net/http"
)

type storageController struct {
	status storageStatusService
}

func (a *storageController) storageStatusRoute(w http.ResponseWriter, r *http.Request) {
	if a.status == nil {
		writeError(w, http.StatusServiceUnavailable, "storage status is unavailable")
		return
	}
	writeJSON(w, http.StatusOK, a.status.Status(r.Context()))
}
