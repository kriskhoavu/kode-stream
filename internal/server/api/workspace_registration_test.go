package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSignInRefusesWorkspaceRegistration(t *testing.T) {
	apiHandler, _, _, _ := reliabilityTestAPI(t)
	handler := withTestRuntime(apiHandler, testSignInRuntimeConfig()).Routes()

	for _, body := range []string{
		`{"name":"Direct","path":"/tmp/repo","baselineBranch":"main","sources":["plans"]}`,
		`{"name":"Clone","remoteUrl":"https://example.com/repo.git","registrationMode":"remote_clone","baselineBranch":"main","sources":["plans"]}`,
	} {
		response := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodPost, "/api/workspaces", strings.NewReader(body))
		request.Header.Set("X-Forwarded-User", "admin")
		signAsProxy(request)
		request.Header.Set(csrfHeader, stableUserID("admin:csrf"))
		handler.ServeHTTP(response, request)
		if response.Code != http.StatusForbidden {
			t.Fatalf("status = %d body = %s", response.Code, response.Body.String())
		}
	}
}
