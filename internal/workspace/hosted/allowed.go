package hosted

import (
	"errors"
	"fmt"
	"net/url"
	"strings"

	"kode-stream/internal/system"
)

const EnvAllowedRemotes = system.EnvAllowedRemotes

// ErrNotAllowed reports a remote the allowed list does not hold.
var ErrNotAllowed = errors.New("remote is not allowed")

// Allowed is the list of remotes an admin may add as a hosted workspace. Each entry is the URL of a host, an owner, a
// Bitbucket project or one repository, and it holds every repository below it.
type Allowed struct {
	written []string
	entries []remote
}

// remote is a URL split for comparison: lower-case, with no .git ending.
type remote struct {
	origin   string
	segments []string
}

func ParseAllowed(values []string) (Allowed, error) {
	allowed := Allowed{}
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		entry, _, err := parseRemote(value)
		if err != nil {
			return Allowed{}, fmt.Errorf("%s: %q %w", EnvAllowedRemotes, value, err)
		}
		allowed.written = append(allowed.written, value)
		allowed.entries = append(allowed.entries, entry)
	}
	return allowed, nil
}

func (a Allowed) Empty() bool { return len(a.entries) == 0 }

// Entries lists the remotes as the setting writes them.
func (a Allowed) Entries() []string { return append([]string{}, a.written...) }

// Resolve answers the URL Git clones for a remote a person names. It takes a clone URL, and the address of a Bitbucket
// Data Center repository page.
func (a Allowed) Resolve(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if err := checkRemote(raw); err != nil {
		return "", err
	}
	candidate, parsed, err := parseRemote(raw)
	if err != nil {
		return "", fmt.Errorf("remoteUrl %w", err)
	}
	if !a.holds(candidate) {
		return "", fmt.Errorf("%w: %s lists no entry that holds %s", ErrNotAllowed, EnvAllowedRemotes, raw)
	}
	return cloneURL(parsed), nil
}

// Holds reports whether the list holds this remote.
func (a Allowed) Holds(raw string) bool {
	candidate, _, err := parseRemote(strings.TrimSpace(raw))
	return err == nil && a.holds(candidate)
}

func (a Allowed) holds(candidate remote) bool {
	forms := candidate.forms()
	for _, entry := range a.entries {
		if entry.origin != candidate.origin {
			continue
		}
		for _, form := range forms {
			if hasPrefix(form, entry.segments) {
				return true
			}
		}
	}
	return false
}

// An entry holds a remote only at a whole path segment: /team never holds /team-other.
func hasPrefix(segments, prefix []string) bool {
	if len(prefix) > len(segments) {
		return false
	}
	for i, segment := range prefix {
		if segments[i] != segment {
			return false
		}
	}
	return true
}

// Only HTTP remotes are compared: the server authenticates no other kind.
func parseRemote(raw string) (remote, *url.URL, error) {
	parsed, err := url.Parse(raw)
	if err != nil {
		return remote{}, nil, errors.New("is not a URL")
	}
	if parsed.Scheme != "https" && parsed.Scheme != "http" {
		return remote{}, nil, errors.New("must start with https:// or http://")
	}
	if parsed.Host == "" {
		return remote{}, nil, errors.New("names no host")
	}
	if parsed.User != nil {
		return remote{}, nil, errors.New("must not name a user")
	}
	if parsed.RawQuery != "" || parsed.Fragment != "" {
		return remote{}, nil, errors.New("must not hold a query or a fragment")
	}
	segments := []string{}
	for _, segment := range strings.Split(parsed.Path, "/") {
		if segment == "" {
			continue
		}
		if segment == "." || segment == ".." {
			return remote{}, nil, errors.New("must not hold . or .. in its path")
		}
		segments = append(segments, strings.ToLower(segment))
	}
	if last := len(segments) - 1; last >= 0 {
		segments[last] = strings.TrimSuffix(segments[last], ".git")
	}
	return remote{origin: parsed.Scheme + "://" + strings.ToLower(parsed.Host), segments: segments}, parsed, nil
}

// forms lists the paths that name this remote. Bitbucket Data Center names one repository twice: its page is
// /projects/<key>/repos/<name>, and Git clones /scm/<key>/<name>.git.
func (r remote) forms() [][]string {
	forms := [][]string{r.segments}
	if i := pageAt(r.segments); i >= 0 {
		forms = append(forms, join(r.segments[:i], "scm", r.segments[i+1], r.segments[i+3]))
	}
	if n := len(r.segments); n >= 3 && r.segments[n-3] == "scm" {
		forms = append(forms, join(r.segments[:n-3], "projects", r.segments[n-2], "repos", r.segments[n-1]))
	}
	return forms
}

// pageAt answers where a Bitbucket Data Center repository page starts in the path, or -1.
func pageAt(segments []string) int {
	for i := 0; i+3 < len(segments); i++ {
		if segments[i] == "projects" && segments[i+2] == "repos" {
			return i
		}
	}
	return -1
}

func join(prefix []string, rest ...string) []string {
	return append(append([]string{}, prefix...), rest...)
}

func cloneURL(parsed *url.URL) string {
	segments := []string{}
	for _, segment := range strings.Split(parsed.Path, "/") {
		if segment != "" {
			segments = append(segments, segment)
		}
	}
	lower := make([]string, len(segments))
	for i, segment := range segments {
		lower[i] = strings.ToLower(segment)
	}
	if i := pageAt(lower); i >= 0 {
		segments = join(segments[:i], "scm", lower[i+1], strings.TrimSuffix(segments[i+3], ".git")+".git")
	}
	return parsed.Scheme + "://" + parsed.Host + "/" + strings.Join(segments, "/")
}

// repositoryName is the last part of a clone URL, without .git.
func repositoryName(clone string) string {
	clone = strings.TrimSuffix(strings.TrimRight(clone, "/"), ".git")
	return clone[strings.LastIndex(clone, "/")+1:]
}
