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
		sealed, forGit = nil, map[string]bool{}
		mu.Unlock()
	})
}

func TestSealLeavesNoCredentialToAChild(t *testing.T) {
	unseal(t)
	secrets := []string{"KODE_STREAM_COOKIE_SECRET", "KODE_STREAM_DATABASE_URL", "KODE_STREAM_HARNESS_BOT_TOKEN", "KODE_STREAM_PROXY_SIGNATURE_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "JIRA_API_TOKEN", "BITBUCKET_TOKEN", "PGPASSWORD", "SOME_OPERATOR_SECRET"}
	for _, name := range secrets {
		t.Setenv(name, "secret-"+name)
	}
	t.Setenv("HTTPS_PROXY", "http://proxy.example:3128")
	t.Setenv("LC_ALL", "C")
	t.Setenv("GIT_CONFIG_COUNT", "1")
	t.Setenv("JAVA_HOME", "/opt/jdk")
	t.Setenv("KODE_STREAM_CHILD_ENV", "MY_TOOL_HOME, KODE_STREAM_COOKIE_SECRET")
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

func TestGetReadsTheProcessEnvironmentUntilSealed(t *testing.T) {
	t.Setenv("KODE_STREAM_PUBLIC_URL", "https://example.test")
	if Sealed() || Get("KODE_STREAM_PUBLIC_URL") != "https://example.test" {
		t.Fatal("an unsealed server must read the process environment")
	}
}
