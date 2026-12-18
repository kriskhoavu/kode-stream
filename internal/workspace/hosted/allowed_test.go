package hosted

import (
	"errors"
	"strings"
	"testing"
)

func TestAllowedHoldsARepositoryBelowAnEntryAtAWholeSegment(t *testing.T) {
	allowed, err := ParseAllowed([]string{"https://git.example.com/projects/SHOP", " https://github.com/team ", "https://one.example.com/scm/ops/tools.git", ""})
	if err != nil {
		t.Fatal(err)
	}
	if got := allowed.Entries(); len(got) != 3 || got[1] != "https://github.com/team" {
		t.Fatalf("entries = %#v", got)
	}
	cases := map[string]string{
		// A Bitbucket Data Center page becomes the URL Git clones.
		"https://git.example.com/projects/SHOP/repos/main":              "https://git.example.com/scm/shop/main.git",
		"https://git.example.com/projects/shop/repos/Deployment/browse": "https://git.example.com/scm/shop/Deployment.git",
		"https://GIT.example.com/scm/shop/main.git":                     "https://GIT.example.com/scm/shop/main.git",
		"https://github.com/team/app":                                   "https://github.com/team/app",
		"https://github.com/Team/app.git/":                              "https://github.com/Team/app.git",
		"https://one.example.com/projects/OPS/repos/tools":              "https://one.example.com/scm/ops/tools.git",
		"https://one.example.com/scm/ops/tools.git":                     "https://one.example.com/scm/ops/tools.git",
	}
	for raw, want := range cases {
		got, err := allowed.Resolve(raw)
		if err != nil || got != want {
			t.Errorf("Resolve(%s) = %q, %v, want %q", raw, got, err, want)
		}
		if !allowed.Holds(got) {
			t.Errorf("the list must hold the clone URL %s", got)
		}
	}
	refused := []string{
		"https://git.example.com/projects/SHOPPING/repos/main",
		"https://git.example.com/scm/other/main.git",
		"https://git.example.com/projects/OTHER/repos/SHOP",
		"https://github.com/team-other/app",
		"https://github.com/other/team",
		"http://github.com/team/app",
		"https://github.com.example.org/team/app",
		"https://one.example.com/scm/ops/tools-private.git",
		"https://one.example.com/scm/ops",
	}
	for _, raw := range refused {
		if _, err := allowed.Resolve(raw); !errors.Is(err, ErrNotAllowed) {
			t.Errorf("Resolve(%s) error = %v, want ErrNotAllowed", raw, err)
		}
		if allowed.Holds(raw) {
			t.Errorf("the list must not hold %s", raw)
		}
	}
}

func TestAllowedRefusesWhatIsNotAPlainHTTPRemote(t *testing.T) {
	allowed, err := ParseAllowed([]string{"https://git.example.com"})
	if err != nil {
		t.Fatal(err)
	}
	for _, raw := range []string{
		"",
		"git@git.example.com:team/app.git",
		"ssh://git.example.com/team/app.git",
		"/srv/git/app.git",
		"https://user@git.example.com/team/app.git",
		"https://user:token@git.example.com/team/app.git",
		"https://git.example.com/team/../other/app.git",
		"https://git.example.com/team/app.git?ref=x",
		"--upload-pack=touch",
	} {
		if _, err := allowed.Resolve(raw); err == nil || errors.Is(err, ErrNotAllowed) {
			t.Errorf("Resolve(%q) error = %v, want a refusal of the URL itself", raw, err)
		}
	}
	for _, entry := range []string{"git.example.com/team", "ssh://git.example.com/team", "https://user@git.example.com", "https:///team"} {
		if _, err := ParseAllowed([]string{entry}); err == nil || !strings.Contains(err.Error(), EnvAllowedRemotes) {
			t.Errorf("ParseAllowed(%q) error = %v, want one that names %s", entry, err, EnvAllowedRemotes)
		}
	}
	if empty, _ := ParseAllowed(nil); !empty.Empty() || empty.Holds("https://git.example.com/team/app") {
		t.Fatal("an empty list must hold nothing")
	}
}
