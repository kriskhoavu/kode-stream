package jira

import (
	"context"
	"net/url"
	"strings"
	"testing"
)

func TestUnavailableNamesTheHostWithoutTheRequestURL(t *testing.T) {
	err := unavailable(&url.Error{Op: "Get", URL: "https://jira.example.test/rest/api/3/search/jql?fields=summary%2Cstatus&jql=project+%3D+X", Err: context.DeadlineExceeded})
	text := err.Error()
	if !strings.Contains(text, "jira.example.test did not answer in time") || strings.Contains(text, "fields=") {
		t.Fatalf("error = %q", text)
	}
}
