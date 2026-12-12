package api

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// signAsProxy signs a test request the way OAuth2 Proxy does. Call it after the request has its signed headers.
func signAsProxy(request *http.Request) *http.Request {
	key, _ := proxySignatureKey(testProxySignatureKey)
	var body []byte
	if request.Body != nil && request.Body != http.NoBody {
		body, _ = io.ReadAll(request.Body)
		request.Body = io.NopCloser(strings.NewReader(string(body)))
	}
	request.Header.Set(proxySignatureHeader, proxySignature(request, key, body, request.Header.Get("Content-Length")))
	return request
}

// These two signatures were captured from OAuth2 Proxy 7.3.0 running with signature_key "sha256:test-key".
func TestProxySignatureMatchesWhatTheProxySends(t *testing.T) {
	post := httptest.NewRequest(http.MethodPost, "/open/c%20d?q=%2F&x=1", strings.NewReader(`{"a":1}`))
	post.Header.Set("Content-Type", "application/json")
	post.Header.Set("Content-Length", "7")
	post.Header.Set("Cookie", "a=1; b=2")
	post.Header.Set(proxySignatureHeader, "sha256 ZpPOw0ca6xGdaNGhUhjRalm887Dhg3HJxXGBelA7l8Y=")
	if !proxySigned(post, "sha256:test-key") {
		t.Fatal("the proxy's POST signature was refused")
	}
	if body, _ := io.ReadAll(post.Body); string(body) != `{"a":1}` {
		t.Fatalf("the body was not put back: %q", body)
	}

	get := httptest.NewRequest(http.MethodGet, "/open/plain", nil)
	get.Header.Set(proxySignatureHeader, "sha256 hy4H5v99ksSuDSLvpNYBs0PxFtP6TLrRejMeZrJ3w2Q=")
	if !proxySigned(get, "sha256:test-key") {
		t.Fatal("the proxy's GET signature was refused")
	}
}

func TestProxySignatureRefusesWhatTheProxyDidNotSign(t *testing.T) {
	signed := func() *http.Request {
		request := httptest.NewRequest(http.MethodPost, "/api/harness/tasks", strings.NewReader(`{"key":"PM-1"}`))
		request.Header.Set("X-Forwarded-User", "viewer")
		return signAsProxy(request)
	}
	if !proxySigned(signed(), testProxySignatureKey) {
		t.Fatal("a signed request was refused")
	}
	cases := map[string]func(*http.Request){
		"another user":  func(r *http.Request) { r.Header.Set("X-Forwarded-User", "admin") },
		"another email": func(r *http.Request) { r.Header.Set("X-Forwarded-Email", "admin@example.com") },
		"another path":  func(r *http.Request) { r.URL.Path = "/api/harness/settings" },
		"another body":  func(r *http.Request) { r.Body = io.NopCloser(strings.NewReader(`{"key":"PM-2"}`)) },
		"no signature":  func(r *http.Request) { r.Header.Del(proxySignatureHeader) },
		"a guess": func(r *http.Request) {
			r.Header.Set(proxySignatureHeader, "sha256 AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
		},
	}
	for name, change := range cases {
		request := signed()
		change(request)
		if proxySigned(request, testProxySignatureKey) {
			t.Errorf("%s was accepted", name)
		}
	}
	if proxySigned(signed(), "sha256:another-key") || proxySigned(signed(), "") || proxySigned(signed(), "sha1:"+strings.TrimPrefix(testProxySignatureKey, "sha256:")) {
		t.Error("a request was accepted without the proxy's key")
	}
}

// Go's transport adds the header when the proxy forwards a POST that had no body.
func TestProxySignatureAllowsTheLengthTheProxyAdds(t *testing.T) {
	request := signAsProxy(httptest.NewRequest(http.MethodPost, "/api/harness/runs/1/stop", nil))
	request.Header.Set("Content-Length", "0")
	if !proxySigned(request, testProxySignatureKey) {
		t.Fatal("a body-less POST was refused")
	}
}
