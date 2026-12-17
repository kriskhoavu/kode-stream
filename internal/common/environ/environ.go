// Package environ is how the server reads its settings and what its child processes inherit.
//
// A server with sign-in runs code it does not trust as child processes: engine CLIs, a workspace's verification commands
// and whatever Git runs from a checkout's configuration. Seal moves every variable such a child has no use for out
// of the process environment, so a child inherits no credential unless the server hands it one by name.
package environ

import (
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
)

// EnvChildNames lists more variables a sealed server leaves to its child processes, such as a toolchain's home.
const EnvChildNames = "KS_CHILD_ENV"

// settingsPrefix marks the server's own settings. None of them is left to a child.
const settingsPrefix = "KS_"

// What a build needs and no credential lives in.
var childNames = []string{
	"PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LANGUAGE", "TZ", "TMPDIR", "TERM", "CI",
	"HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy",
	"SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS",
	"GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL",
	"JAVA_HOME", "MAVEN_HOME", "GRADLE_HOME", "GRADLE_USER_HOME",
	"GOROOT", "GOPATH", "GOCACHE", "GOMODCACHE", "GOFLAGS", "GOTOOLCHAIN",
	"CARGO_HOME", "RUSTUP_HOME",
}

var (
	mu     sync.RWMutex
	sealed map[string]string
	forGit = map[string]bool{}
	// bearer maps a remote's origin to the variable Git sends there as a bearer token.
	bearer = map[string]string{}
)

// Get reads a variable. A sealed variable is read from memory.
func Get(name string) string {
	mu.RLock()
	value, ok := sealed[name]
	mu.RUnlock()
	if ok {
		return value
	}
	return os.Getenv(name)
}

// Sealed reports whether Seal ran.
func Sealed() bool {
	mu.RLock()
	defer mu.RUnlock()
	return sealed != nil
}

// Seal keeps the variables a build needs in the process environment and moves every other one into memory.
// Call it once, before the first child process starts.
func Seal() {
	keep := map[string]bool{}
	for _, name := range childNames {
		keep[name] = true
	}
	for _, name := range strings.Split(os.Getenv(EnvChildNames), ",") {
		if name = strings.TrimSpace(name); name != "" {
			keep[name] = true
		}
	}
	mu.Lock()
	defer mu.Unlock()
	if sealed == nil {
		sealed = map[string]string{}
	}
	for _, entry := range os.Environ() {
		name, value, _ := strings.Cut(entry, "=")
		if name == "" || (!strings.HasPrefix(name, settingsPrefix) && (keep[name] || inheritedPrefix(name))) {
			continue
		}
		sealed[name] = value
		_ = os.Unsetenv(name)
	}
}

// The locale, and the configuration an operator gives Git through its environment, such as safe.directory.
func inheritedPrefix(name string) bool {
	return strings.HasPrefix(name, "LC_") || strings.HasPrefix(name, "GIT_CONFIG_")
}

// ExposeToGit names a variable that Git's network commands receive: the token a credential helper reads.
func ExposeToGit(name string) {
	if name = strings.TrimSpace(name); name == "" {
		return
	}
	mu.Lock()
	forGit[name] = true
	mu.Unlock()
}

// SendBearerToGit names a variable that Git's network commands send to one origin, such as https://git.example.com, as
// a bearer token. Git reads the header from its environment, so the token is never written to disk or argv.
func SendBearerToGit(origin, name string) {
	origin, name = strings.TrimSpace(origin), strings.TrimSpace(name)
	if origin == "" || name == "" {
		return
	}
	mu.Lock()
	bearer[origin] = name
	mu.Unlock()
}

// ForGit is the environment of a Git command that contacts a remote.
func ForGit() []string {
	mu.RLock()
	defer mu.RUnlock()
	env := os.Environ()
	names := make([]string, 0, len(forGit))
	for name := range forGit {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		if value, ok := sealed[name]; ok {
			env = append(env, name+"="+value)
		}
	}
	origins := make([]string, 0, len(bearer))
	for origin := range bearer {
		origins = append(origins, origin)
	}
	sort.Strings(origins)
	// An operator's own GIT_CONFIG_COUNT entries stay, and these follow them.
	count, _ := strconv.Atoi(os.Getenv("GIT_CONFIG_COUNT"))
	first := count
	for _, origin := range origins {
		token, ok := sealed[bearer[origin]]
		if !ok {
			token = os.Getenv(bearer[origin])
		}
		if token == "" {
			continue
		}
		index := strconv.Itoa(count)
		env = append(env, "GIT_CONFIG_KEY_"+index+"=http."+origin+".extraHeader", "GIT_CONFIG_VALUE_"+index+"=Authorization: Bearer "+token)
		count++
	}
	if count > first {
		env = append(env, "GIT_CONFIG_COUNT="+strconv.Itoa(count))
	}
	return env
}
