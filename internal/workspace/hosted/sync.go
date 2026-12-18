package hosted

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"kode-stream/internal/common/environ"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"kode-stream/internal/common/models"
	"kode-stream/internal/harness/domain"
)

// Registry is the workspace registry a declared workspace is written to under its own id.
type Registry interface {
	Validate(models.WorkspaceInput) (models.WorkspaceConfig, error)
	Declare(models.WorkspaceConfig) (models.WorkspaceConfig, error)
}

type Result struct {
	Workspace Workspace
	Config    models.WorkspaceConfig
	Ready     bool
	Error     string
}

type Syncer struct {
	// Root holds one checkout per workspace, named by its id.
	Root     string
	Registry Registry
	Getenv   func(string) string
	Timeout  time.Duration
}

// Sync clones each workspace or fetches it, then registers it. A workspace that fails is reported, and the rest go on.
func (s Syncer) Sync(ctx context.Context, file File) []Result {
	results := make([]Result, 0, len(file.Workspaces))
	for _, workspace := range file.Workspaces {
		result := Result{Workspace: workspace}
		config, err := s.syncOne(ctx, workspace)
		if err != nil {
			result.Error = err.Error()
		} else {
			result.Config, result.Ready = config, true
		}
		results = append(results, result)
	}
	return results
}

func (s Syncer) syncOne(ctx context.Context, workspace Workspace) (models.WorkspaceConfig, error) {
	if s.Root == "" || s.Registry == nil {
		return models.WorkspaceConfig{}, errors.New("hosted workspaces need a data directory and a workspace registry")
	}
	dir := filepath.Join(s.Root, workspace.ID)
	credential := s.credential(workspace)
	credential.expose()
	if _, err := os.Stat(filepath.Join(dir, ".git")); errors.Is(err, os.ErrNotExist) {
		if err := os.MkdirAll(s.Root, 0o755); err != nil {
			return models.WorkspaceConfig{}, err
		}
		_ = os.RemoveAll(dir)
		if err := s.git(ctx, s.Root, credential.flags(), "clone", "--no-checkout", "--", workspace.RemoteURL, workspace.ID); err != nil {
			return models.WorkspaceConfig{}, fmt.Errorf("clone: %w", err)
		}
	} else if err != nil {
		return models.WorkspaceConfig{}, err
	} else {
		if err := s.git(ctx, dir, nil, "remote", "set-url", "origin", workspace.RemoteURL); err != nil {
			return models.WorkspaceConfig{}, err
		}
	}
	// The harness fetches and pushes from worktrees of this checkout, so the helper lives in its config.
	if err := credential.configure(ctx, s, dir); err != nil {
		return models.WorkspaceConfig{}, err
	}
	if err := s.git(ctx, dir, nil, "fetch", "--prune", "origin"); err != nil {
		return models.WorkspaceConfig{}, fmt.Errorf("fetch: %w", err)
	}
	// A workspace an admin adds may name no branch. It then follows the remote's own default.
	if workspace.DefaultBranch == "" {
		branch, err := s.remoteHead(ctx, dir)
		if err != nil {
			return models.WorkspaceConfig{}, err
		}
		workspace.DefaultBranch = branch
	}
	if err := s.git(ctx, dir, nil, "checkout", "--force", "-B", workspace.DefaultBranch, "origin/"+workspace.DefaultBranch); err != nil {
		return models.WorkspaceConfig{}, fmt.Errorf("check out %s: %w", workspace.DefaultBranch, err)
	}
	config, err := s.Registry.Validate(models.WorkspaceInput{
		Name:             workspace.Name,
		Path:             dir,
		BaselineBranch:   workspace.DefaultBranch,
		Sources:          workspace.Folders,
		RegistrationMode: models.WorkspaceRegistrationModeRemoteClone,
		RemoteURL:        workspace.RemoteURL,
		Jira:             workspace.Jira,
		Knowledge:        workspace.Knowledge,
	})
	if err != nil {
		return models.WorkspaceConfig{}, err
	}
	config.ID = workspace.ID
	config.AccessMode = models.WorkspaceAccessModeHosted
	return s.Registry.Declare(config)
}

func (s Syncer) remoteHead(ctx context.Context, dir string) (string, error) {
	if err := s.git(ctx, dir, nil, "remote", "set-head", "origin", "--auto"); err != nil {
		return "", fmt.Errorf("read the remote's default branch: %w", err)
	}
	var head bytes.Buffer
	if err := s.gitTo(ctx, &head, dir, nil, "symbolic-ref", "--short", "refs/remotes/origin/HEAD"); err != nil {
		return "", fmt.Errorf("read the remote's default branch: %w", err)
	}
	branch := strings.TrimPrefix(strings.TrimSpace(head.String()), "origin/")
	if !branchPattern.MatchString(branch) || strings.Contains(branch, "..") {
		return "", fmt.Errorf("the remote's default branch %q is not a branch name", branch)
	}
	return branch, nil
}

func (s Syncer) git(ctx context.Context, dir string, flags []string, args ...string) error {
	return s.gitTo(ctx, nil, dir, flags, args...)
}

func (s Syncer) gitTo(ctx context.Context, stdout io.Writer, dir string, flags []string, args ...string) error {
	timeout := s.Timeout
	if timeout <= 0 {
		timeout = 10 * time.Minute
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, "git", append(append(append([]string{}, unattended...), flags...), args...)...)
	cmd.Dir = dir
	cmd.Env = append(environ.ForGit(), "GIT_TERMINAL_PROMPT=0")
	cmd.Stdout = stdout
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		message := strings.TrimSpace(stderr.String())
		if len(message) > 400 {
			message = message[len(message)-400:]
		}
		if message == "" {
			message = err.Error()
		}
		return errors.New(message)
	}
	return nil
}

// The server owns a hosted checkout, and agents write beside it. Nothing its configuration names may run.
var unattended = []string{"-c", "core.hooksPath=" + os.DevNull, "-c", "core.fsmonitor=false"}

// credential names the user and the environment variable an HTTPS remote authenticates with. It never holds the token.
type credential struct {
	user string
	env  string
	// origin is the scheme and host the token goes to, so a rewritten remote receives no token.
	origin string
	// bearer sends the token as a bearer header in place of a helper's user and password.
	bearer bool
}

func (s Syncer) credential(workspace Workspace) credential {
	parsed, err := url.Parse(workspace.RemoteURL)
	if err != nil || (parsed.Scheme != "https" && parsed.Scheme != "http") {
		return credential{}
	}
	host := strings.ToLower(parsed.Hostname())
	origin := parsed.Scheme + "://" + strings.ToLower(parsed.Host)
	github, bitbucket := "", ""
	hasBitbucket := false
	if workspace.Harness != nil {
		for _, source := range workspace.Harness.Sources {
			switch domain.SourceKind(source.Kind) {
			case domain.SourceGitHub:
				github = source.TokenEnvVar
			case domain.SourceBitbucket:
				bitbucket, hasBitbucket = source.TokenEnvVar, true
			}
		}
	}
	// The pull-request adapters read these same variables.
	switch {
	case strings.Contains(host, "github"):
		return credential{user: "x-access-token", env: orDefault(github, "GITHUB_TOKEN"), origin: origin}
	case host == "bitbucket.org":
		return credential{user: "x-token-auth", env: orDefault(bitbucket, "BITBUCKET_TOKEN"), origin: origin}
	case hasBitbucket || strings.Contains(host, "bitbucket"):
		// Bitbucket Data Center refuses the x-token-auth user and takes an HTTP access token as a bearer token.
		return credential{bearer: true, env: orDefault(bitbucket, "BITBUCKET_TOKEN"), origin: origin}
	}
	return credential{}
}

// expose hands Git's network commands the token: as the variable a helper reads, or as a bearer header.
func (c credential) expose() {
	if c.bearer {
		environ.SendBearerToGit(c.origin, c.env)
		return
	}
	environ.ExposeToGit(c.env)
}

func orDefault(value, fallback string) string {
	if strings.TrimSpace(value) == "" {
		return fallback
	}
	return value
}

// The helper expands the variable when Git runs it, so the token is never written to disk or argv.
func (c credential) helper() string {
	return fmt.Sprintf(`!f() { test "$1" = get || exit 0; echo username=%s; printf 'password=%%s\n' "$%s"; }; f`, c.user, c.env)
}

// key is the helper's setting for this remote's host alone.
func (c credential) key() string { return "credential." + c.origin + ".helper" }

func (c credential) flags() []string {
	if c.env == "" {
		return nil
	}
	if c.bearer {
		return []string{"-c", "credential.helper="}
	}
	return []string{"-c", "credential.helper=", "-c", c.key() + "=" + c.helper()}
}

// The empty helper drops every helper a wider configuration names. The remote's host then gets this one, unless its
// token travels as a bearer header.
func (c credential) configure(ctx context.Context, s Syncer, dir string) error {
	_ = s.git(ctx, dir, nil, "config", "--remove-section", "credential")
	if c.env == "" {
		return nil
	}
	_ = s.git(ctx, dir, nil, "config", "--unset-all", c.key())
	if err := s.git(ctx, dir, nil, "config", "--add", "credential.helper", ""); err != nil {
		return err
	}
	if c.bearer {
		return nil
	}
	return s.git(ctx, dir, nil, "config", "--add", c.key(), c.helper())
}
