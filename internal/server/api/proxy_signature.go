package api

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"io"
	"net/http"
	"strings"
)

// OAuth2 Proxy signs each request it forwards (its signature_key setting). The server and its child processes share
// one network address, so the address a request comes from proves nothing: only the proxy knows the key.
const proxySignatureHeader = "Gap-Signature"

// The headers the proxy signs, in its order. The identity the server reads is among them.
var proxySignedHeaders = []string{
	"Content-Length", "Content-Md5", "Content-Type", "Date", "Authorization",
	"X-Forwarded-User", "X-Forwarded-Email", "X-Forwarded-Preferred-User", "X-Forwarded-Access-Token",
	"Cookie", "Gap-Auth",
}

// A larger body is not read, so its request carries no identity.
const maxSignedBody = 32 << 20

// proxySigned reports whether the proxy that holds key signed this request. It reads the body and puts it back.
func proxySigned(r *http.Request, setting string) bool {
	key, ok := proxySignatureKey(setting)
	got := r.Header.Get(proxySignatureHeader)
	if !ok || got == "" {
		return false
	}
	var body []byte
	if r.Body != nil && r.Body != http.NoBody {
		data, err := io.ReadAll(io.LimitReader(r.Body, maxSignedBody+1))
		if err != nil || len(data) > maxSignedBody {
			return false
		}
		_ = r.Body.Close()
		r.Body = io.NopCloser(bytes.NewReader(data))
		body = data
	}
	if hmac.Equal([]byte(got), []byte(proxySignature(r, key, body, r.Header.Get("Content-Length")))) {
		return true
	}
	// The proxy signs the request it received. Go adds "Content-Length: 0" when it forwards a body-less POST.
	return r.Header.Get("Content-Length") == "0" && hmac.Equal([]byte(got), []byte(proxySignature(r, key, body, "")))
}

// proxySignatureKey reads the proxy's own form of the setting, "sha256:<key>", so one value serves both.
func proxySignatureKey(setting string) ([]byte, bool) {
	algorithm, key, ok := strings.Cut(strings.TrimSpace(setting), ":")
	if !ok || algorithm != "sha256" || key == "" {
		return nil, false
	}
	return []byte(key), true
}

func proxySignature(r *http.Request, key, body []byte, contentLength string) string {
	var signed bytes.Buffer
	signed.WriteString(r.Method + "\n")
	for _, name := range proxySignedHeaders {
		value := strings.Join(r.Header.Values(name), ",")
		if name == "Content-Length" {
			value = contentLength
		}
		signed.WriteString(value + "\n")
	}
	signed.WriteString(r.URL.Path)
	if r.URL.RawQuery != "" {
		signed.WriteString("?" + r.URL.RawQuery)
	}
	if r.URL.Fragment != "" {
		signed.WriteString("#" + r.URL.Fragment)
	}
	signed.WriteString("\n")
	mac := hmac.New(sha256.New, key)
	mac.Write(signed.Bytes())
	mac.Write(body)
	return "sha256 " + base64.StdEncoding.EncodeToString(mac.Sum(nil))
}
