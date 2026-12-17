package environ

import (
	"os"
	"os/exec"
	"runtime"
	"strings"
	"testing"
)

func unseal(t *testing.T) {
	t.Helper()
	t.Cleanup(func() {
		mu.Lock()
		sealed, forGit, bearer = nil, map[string]bool{}, map[string]string{}
		mu.Unlock()
	})
}

func TestSealLeavesNoCredentialToAChild(t *testing.T) {
	unseal(t)
	secrets := []string{"KS_COOKIE_SECRET", "KS_HARNESS_BOT_TOKEN", "KS_PROXY_SIGNATURE_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "JIRA_API_TOKEN", "BITBUCKET_TOKEN", "SOME_OPERATOR_SECRET"}
	for _, name := range secrets {
		t.Setenv(name, "secret-"+name)
	}
	t.Setenv("HTTPS_PROXY", "http://proxy.example:3128")
	t.Setenv("LC_ALL", "C")
	t.Setenv("GIT_CONFIG_COUNT", "1")
	t.Setenv("JAVA_HOME", "/opt/jdk")
	t.Setenv("KS_CHILD_ENV", "MY_TOOL_HOME, KS_COOKIE_SECRET")
	t.Setenv("MY_TOOL_HOME", "/opt/tool")
	path := os.Getenv("PATH")

	Seal()

	if !Sealed() {
		t.Fatal("Seal did not seal")
	}
	inherited := strings.Join(os.Environ(), "\n")
	for _, name := range secrets {
		if strings.Contains(inherited, name+"=") {
			t.Errorf("a child still inherits %s", name)
		}
		if Get(name) != "secret-"+name {
			t.Errorf("the server lost %s", name)
		}
	}
	for name, want := range map[string]string{"PATH": path, "HTTPS_PROXY": "http://proxy.example:3128", "LC_ALL": "C", "GIT_CONFIG_COUNT": "1", "JAVA_HOME": "/opt/jdk", "MY_TOOL_HOME": "/opt/tool"} {
		if os.Getenv(name) != want {
			t.Errorf("a child lost %s", name)
		}
	}
	if runtime.GOOS == "windows" {
		return
	}
	out, err := exec.Command("sh", "-c", "env").Output()
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(out), "secret-") {
		t.Errorf("a child process read a sealed value:\n%s", out)
	}
}

func TestOnlyNamedVariablesReachGit(t *testing.T) {
	unseal(t)
	t.Setenv("BITBUCKET_TOKEN", "git-token")
	t.Setenv("JIRA_API_TOKEN", "jira-token")
	Seal()
	ExposeToGit("BITBUCKET_TOKEN")
	ExposeToGit(" ")

	env := strings.Join(ForGit(), "\n")
	if !strings.Contains(env, "BITBUCKET_TOKEN=git-token") {
		t.Error("Git lost its token")
	}
	if strings.Contains(env, "jira-token") {
		t.Error("Git received another credential")
	}
}

// Git itself decides which remote a header goes to, so this asks Git.
func TestABearerTokenReachesOnlyItsOwnOrigin(t *testing.T) {
	unseal(t)
	t.Setenv("BITBUCKET_TOKEN", "git-token")
	t.Setenv("GIT_CONFIG_COUNT", "1")
	t.Setenv("GIT_CONFIG_KEY_0", "safe.directory")
	t.Setenv("GIT_CONFIG_VALUE_0", "/srv/checkout")
	Seal()
	SendBearerToGit("https://git.example.com", "BITBUCKET_TOKEN")
	SendBearerToGit("https://other.example.com", "UNSET_TOKEN")
	SendBearerToGit(" ", "BITBUCKET_TOKEN")

	if strings.Contains(strings.Join(os.Environ(), "\n"), "git-token") {
		t.Fatal("a child that is not Git inherits the token")
	}
	header := func(args ...string) string {
		cmd := exec.Command("git", append([]string{"config"}, args...)...)
		cmd.Dir = t.TempDir()
		cmd.Env = append(ForGit(), "GIT_CONFIG_GLOBAL="+os.DevNull, "GIT_CONFIG_NOSYSTEM=1")
		out, _ := cmd.Output()
		return strings.TrimSpace(string(out))
	}
	if own := header("--get-urlmatch", "http.extraHeader", "https://git.example.com/scm/team/repo.git"); own != "Authorization: Bearer git-token" {
		t.Fatalf("the remote's origin must get the bearer header: %q", own)
	}
	for _, url := range []string{"https://example.org/team/repo.git", "https://other.example.com/team/repo.git", "http://git.example.com/scm/team/repo.git"} {
		if other := header("--get-urlmatch", "http.extraHeader", url); other != "" {
			t.Fatalf("%s must get no header: %q", url, other)
		}
	}
	if kept := header("--get", "safe.directory"); kept != "/srv/checkout" {
		t.Fatalf("the operator's own Git configuration is lost: %q", kept)
	}
}

func TestGetReadsTheProcessEnvironmentUntilSealed(t *testing.T) {
	t.Setenv("KS_PUBLIC_URL", "https://example.test")
	if Sealed() || Get("KS_PUBLIC_URL") != "https://example.test" {
		t.Fatal("an unsealed server must read the process environment")
	}
}
