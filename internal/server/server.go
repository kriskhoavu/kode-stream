package server

import (
	"context"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"kode-stream/internal/common/environ"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"kode-stream/internal/ai"
	"kode-stream/internal/audit"
	"kode-stream/internal/canvas"
	"kode-stream/internal/chat"
	"kode-stream/internal/common/models"
	fileaccess "kode-stream/internal/filesystem/content"
	appgit "kode-stream/internal/git"
	"kode-stream/internal/harness"
	harnessclaude "kode-stream/internal/harness/adapters/engine/claudecode"
	harnesscodex "kode-stream/internal/harness/adapters/engine/codex"
	harnessopencode "kode-stream/internal/harness/adapters/engine/opencode"
	harnesswebhook "kode-stream/internal/harness/adapters/notifier/webhook"
	harnessprbitbucket "kode-stream/internal/harness/adapters/pr/bitbucket"
	harnessprgithub "kode-stream/internal/harness/adapters/pr/github"
	harnessprlocal "kode-stream/internal/harness/adapters/pr/local"
	harnessranker "kode-stream/internal/harness/adapters/ranker/openai"
	harnessbitbucket "kode-stream/internal/harness/adapters/scout/bitbucket"
	harnessgithub "kode-stream/internal/harness/adapters/scout/github"
	harnessjira "kode-stream/internal/harness/adapters/scout/jira"
	harnesslocal "kode-stream/internal/harness/adapters/scout/local"
	harnessworktree "kode-stream/internal/harness/adapters/worktree/gitworktree"
	"kode-stream/internal/harness/domain"
	"kode-stream/internal/harness/ports"
	"kode-stream/internal/harness/profiles"
	appitem "kode-stream/internal/item"
	itemwriter "kode-stream/internal/item/writer"
	appjira "kode-stream/internal/jira"
	"kode-stream/internal/knowledge"
	"kode-stream/internal/remote"
	"kode-stream/internal/remote/tailscale"
	appruntime "kode-stream/internal/runtime"
	appsearch "kode-stream/internal/search"
	"kode-stream/internal/server/api"
	"kode-stream/internal/storage"
	"kode-stream/internal/system"
	"kode-stream/internal/verification"
	"kode-stream/internal/workspace"
	"kode-stream/internal/workspace/hosted"
	"kode-stream/internal/workspace/scanner"
	appworkstream "kode-stream/internal/workstream"
)

//go:embed all:frontend
var frontendFS embed.FS

type Server struct {
	port        int
	bindAddress string
	app         http.Handler
	// content is the API and the app's pages with no listener's checks around them.
	content        http.Handler
	runtimeConfig  system.RuntimeConfig
	audit          *audit.Recorder
	remoteRefusals *remote.Refusals
	// remote holds the Tailscale CLI, the pairings and the remote sessions of a server with remote access.
	remote   *remoteServices
	sessions *ai.Manager
	storage  *storage.SQLStore
	harness  *harness.Service
	chats    *chat.Service
}

// NewServer composes the server. port is the local listener's port, and zero means KS_PORT, else 4317.
func NewServer(port int) (*Server, error) {
	paths, err := system.ResolvePaths()
	if err != nil {
		return nil, err
	}
	runtimeConfig, err := system.ResolveRuntimeConfig()
	if err != nil {
		return nil, err
	}
	if err := system.ValidateSignInConfig(runtimeConfig); err != nil {
		return nil, err
	}
	if err := system.ValidateRemoteConfig(runtimeConfig); err != nil {
		return nil, err
	}
	profileSet, err := loadProfiles(runtimeConfig, paths, environ.Get)
	if err != nil {
		return nil, err
	}
	if port == 0 {
		port = envPort()
	}
	git := appgit.New()
	state, err := storage.OpenAppOwnedState(paths, git, environ.Get)
	if err != nil {
		return nil, err
	}
	// A server with sign-in runs agents and a repository's own commands for everyone who signs in. They inherit no setting and
	// read none from here.
	if runtimeConfig.SignIn() {
		if err := system.HideProcessMemory(); err != nil {
			return nil, fmt.Errorf("cannot hide the server's memory from its child processes: %w", err)
		}
		environ.Seal()
	}
	reg := state.Workspaces
	idx := state.Items
	scan := scanner.New(git)
	files := fileaccess.New()
	writer := itemwriter.New(files, scan, idx, reg)
	auditStore := audit.NewRecorder(state.Audit)
	healthService := workspace.NewHealthService(reg, idx, git)
	searchService := appsearch.New(idx)
	navigationStore := state.Navigation
	sessionManager := ai.NewTerminalManager(ai.Config{})
	aiSessionService := ai.New(state.AISettings).ConfigureLaunch(reg, idx, auditStore, os.TempDir()).ConfigureEmbedded(sessionManager).ConfigureSessionRecords(state.SessionRecords, git).ReadHome(!runtimeConfig.SignIn()).ConfigureEngines(runtimeConfig.HeldEngines).LeaveOutChats(state.Chats.TranscriptPaths)
	if profileSet != nil {
		aiSessionService.ConfigureProfiles(profileSet)
	}
	jiraService := appjira.NewService(reg, idx, appjira.New())
	knowledgeService := knowledge.NewService(reg, state.Knowledge).ConfigureActions(knowledge.NewDetector(), appgit.NewService(reg, writer, git), auditStore).ConfigureCheckout(git)
	runtimeService := appruntime.NewService()
	verificationService := verification.NewService(reg, runtimeService)
	harnessService, err := newHarnessService(harnessWiring{
		paths:    paths,
		runtime:  runtimeConfig,
		state:    state,
		git:      git,
		sessions: aiSessionService,
		runtimes: runtimeService,
		audit:    auditStore,
		plans:    planLocator{appworkstream.New(reg, idx, scan, git)},
		profiles: profileSet,
	})
	if err != nil {
		return nil, err
	}
	var tasksOfChats chat.Tasks
	if runtimeConfig.Capabilities(models.RoleAdmin)[models.CapabilityHarness] {
		tasksOfChats = chatTasks{harnessService}
	}
	// A server with sign-in runs as nobody's own, so the home directory it sees holds no person's sessions.
	var claudeSessions chat.ClaudeSessions
	if !runtimeConfig.SignIn() {
		worktrees := harness.ResolveConfig(environ.Get, paths.Dir, runtimeConfig.SignIn()).WorktreeRoot
		claudeSessions = newChatClaudeSessions(state.SessionRecords, state.Chats.TranscriptPaths, paths, worktrees)
	}
	chatService, err := newChatService(chatWiring{
		paths:    paths,
		state:    state,
		sessions: aiSessionService,
		library:  chatLibrary{search: searchService, items: appitem.New(reg, idx, files, writer, git), knowledge: knowledgeService},
		claude:   claudeSessions,
		tasks:    tasksOfChats,
		toolsURL: chatToolsURL(runtimeConfig.BindAddress, port),
		mayEdit:  runtimeConfig.Capabilities(models.RoleAdmin)[models.CapabilityAI],
	})
	if err != nil {
		return nil, err
	}
	canvasService := canvas.NewService(state.Canvas, reg, idx, git, aiSessionService, verificationService, runtimeConfig.SignIn(), runtimeConfig.Capabilities(models.RoleAdmin)).ConfigureHarnessRuns(harnessService)
	hostedManager, hostedFile, err := newHostedManager(runtimeConfig, paths, state, harnessService, profileSet)
	if err != nil {
		return nil, err
	}
	remoteRefusals := &remote.Refusals{}
	remoteAccess := newRemoteServices(runtimeConfig, state.RemoteSessions, auditStore)
	apiHandler := api.New(api.Dependencies{
		RemoteRefusals:      remoteRefusals,
		Remote:              remoteAccess.api(),
		WorkspaceRepository: reg,
		ItemRepository:      idx,
		Scanner:             scan,
		FileAccess:          files,
		ItemWriter:          writer,
		Git:                 git,
		Dialog:              system.New(),
		Audit:               auditStore,
		WorkspaceHealth:     healthService,
		Search:              searchService,
		Navigation:          navigationStore,
		AISessions:          aiSessionService,
		Jira:                jiraService,
		Knowledge:           knowledgeService,
		Verification:        verificationService,
		Canvas:              canvasService,
		RuntimeConfig:       runtimeConfig,
		DatabaseHealth:      state.SQLStore,
		StorageStatus:       state.StatusService,
		WorkspaceCloner:     git,
		Harness:             harnessService,
		HostedWorkspaces:    hostedManager,
		Chats:               chatService,
	})

	if hostedManager != nil {
		hostedManager.Start(context.Background(), hostedFile)
	}

	// Harness settings move to each workspace before any run reads them.
	harnessService.MoveProcedureFiles(context.Background())
	harnessService.OwnWorkspaceModels(context.Background())
	if err := harnessService.Start(context.Background()); err != nil {
		log.Printf("harness did not start: %v", err)
	}
	if err := chatService.Start(context.Background()); err != nil {
		log.Printf("chat did not start: %v", err)
	}

	mux := http.NewServeMux()
	mux.Handle("/api/", apiHandler.Routes())
	mux.Handle("/", spaHandler())
	return &Server{port: port, bindAddress: runtimeConfig.BindAddress, app: api.Log(api.LocalOriginChecks(runtimeConfig, mux)), content: mux, runtimeConfig: runtimeConfig, audit: auditStore, remoteRefusals: remoteRefusals, remote: remoteAccess, sessions: sessionManager, storage: state.SQLStore, harness: harnessService, chats: chatService}, nil
}

type harnessWiring struct {
	paths    system.Paths
	runtime  system.RuntimeConfig
	state    *storage.AppOwnedState
	git      *appgit.GitAdapter
	sessions *ai.Service
	runtimes *appruntime.Service
	audit    *audit.Recorder
	plans    ports.Plans
	profiles *profiles.Set
}

// planLocator lets the harness find a key's plan on a branch through the workstream, which does not import the harness.
type planLocator struct{ workstream *appworkstream.Service }

func (l planLocator) PlanOnBranch(ctx context.Context, workspaceID, key string) (ports.PlanOnBranch, bool, error) {
	plan, found, err := l.workstream.PlanOnBranch(ctx, workspaceID, key)
	return ports.PlanOnBranch{Branch: plan.Branch, Commit: plan.Commit, Path: plan.Path}, found, err
}

func (l planLocator) PlanAt(ctx context.Context, workspaceID, key, path string) (string, bool, error) {
	return l.workstream.PlanAt(ctx, workspaceID, key, path)
}

func newHarnessService(w harnessWiring) (*harness.Service, error) {
	harnessConfig := harness.ResolveConfig(environ.Get, w.paths.Dir, w.runtime.SignIn())
	budget, err := harness.DailyBudget(environ.Get)
	if err != nil {
		return nil, err
	}
	harnessConfig.DailyBudgetUSD = budget
	var harnessNotifier ports.Notifier
	if harnessConfig.WebhookURL != "" {
		harnessNotifier = harnesswebhook.New(harnessConfig.WebhookURL, harnessConfig.WebhookSecret)
	}
	return harness.New(harness.Dependencies{
		Repository:  w.state.Harness,
		Workspaces:  w.state.Workspaces,
		Scouts:      []ports.Scout{harnessjira.New(appjira.New()), harnessgithub.New(), harnessbitbucket.New(), harnesslocal.New()},
		Engines:     []ports.Engine{harnessclaude.New(ai.ClaudeTranscriptPath), harnesscodex.New(), harnessopencode.New()},
		Reranker:    harnessranker.New(),
		Transcripts: harnessTranscripts,
		HeldEngines: w.runtime.HeldEngines,
		Profiles:    w.profiles,
		Sessions: func(_ context.Context, workspaceID, branch string) error {
			_, err := w.sessions.RemoveBranchSessions(workspaceID, branch)
			return err
		},
		Worktrees:    harnessworktree.New(harnessConfig.WorktreeRoot, w.git),
		Plans:        w.plans,
		PullRequests: harnessPullRequests(w.git),
		Audit:        w.audit,
		Notifier:     harnessNotifier,
		RuntimeVerifyCommand: func(config *models.WorkspaceRuntimeConfig) string {
			return w.runtimes.VerifyCommand(config, appruntime.VerifyProfileSmoke)
		},
		Config: harnessConfig,
	}), nil
}

// A server clones the workspaces its workspaces file declares, beside any registered in the browser, then fetches the
// ones an admin added from the allowed remotes. One that fails is reported unready, and the rest start. A role on an
// engine that does not count stops start, and on a server with sign-in so does a role without an available profile, as
// `kode-stream workspaces check --providers` does before an install. Where nobody signs in, a role with no profile runs
// on the CLI's own sign-in.
func newHostedManager(runtimeConfig system.RuntimeConfig, paths system.Paths, state *storage.AppOwnedState, harnessService *harness.Service, profileSet *profiles.Set) (*hosted.Manager, hosted.File, error) {
	file := hosted.File{Version: 1}
	allowed, err := hosted.ParseAllowed(runtimeConfig.AllowedRemotes)
	if err != nil {
		return nil, file, err
	}
	if runtimeConfig.WorkspacesFile != "" {
		if file, err = hosted.Load(runtimeConfig.WorkspacesFile); err != nil {
			return nil, file, err
		}
		if err := hosted.CheckEngines(file, profileSet.Catalog(), runtimeConfig.HeldEngines); err != nil {
			return nil, file, err
		}
		if runtimeConfig.SignIn() {
			if _, err := hosted.RoleProfiles(file, profileSet); err != nil {
				return nil, file, err
			}
		}
	}
	store, ok := state.Workspaces.(hosted.Store)
	if !ok {
		if runtimeConfig.WorkspacesFile == "" && allowed.Empty() {
			return nil, file, nil
		}
		return nil, file, fmt.Errorf("%s and %s need a workspace registry that accepts declared workspaces", hosted.EnvWorkspacesFile, hosted.EnvAllowedRemotes)
	}
	report := func(ctx context.Context, results []hosted.Result) {
		declared := make([]harness.DeclaredWorkspace, 0, len(results))
		for _, result := range results {
			if !result.Ready {
				log.Printf("hosted workspace %s is not ready: %s", result.Workspace.ID, result.Error)
			}
			declared = append(declared, harness.DeclaredWorkspace{WorkspaceID: result.Workspace.ID, Harness: result.Workspace.Harness, Parts: result.Workspace.Parts(), Ready: result.Ready, Error: result.Error})
		}
		if err := harnessService.Declare(ctx, declared); err != nil {
			log.Printf("harness: applying the declared workspace settings: %v", err)
		}
	}
	return &hosted.Manager{Syncer: hosted.Syncer{Root: filepath.Join(paths.Dir, "hosted"), Registry: store, Getenv: environ.Get}, Allowed: allowed, Store: store, Report: report, Forget: harnessService.Forget}, file, nil
}

func harnessTranscripts(path string, limit int) ([]domain.TranscriptTurn, error) {
	turns, err := ai.ReadClaudeTranscriptActivity(path, limit)
	if err != nil {
		return nil, err
	}
	return transcriptTurns(turns), nil
}

func transcriptTurns(turns []ai.ClaudeTurn) []domain.TranscriptTurn {
	out := make([]domain.TranscriptTurn, 0, len(turns))
	for _, turn := range turns {
		out = append(out, domain.TranscriptTurn{Role: turn.Role, Text: turn.Text, At: turn.At})
	}
	return out
}

func (s *Server) Close() error {
	if s.chats != nil {
		s.chats.Close(10 * time.Second)
	}
	if s.harness != nil {
		s.harness.Stop(10 * time.Second)
	}
	var sessionErr error
	if s.sessions != nil {
		sessionErr = s.sessions.Close()
	}
	if s.storage != nil {
		if err := s.storage.Close(); err != nil {
			return errors.Join(sessionErr, err)
		}
	}
	return sessionErr
}

func (s *Server) Serve() error {
	listener, err := net.Listen("tcp", fmt.Sprintf("%s:%d", s.bindAddress, s.port))
	if err != nil {
		return err
	}
	url := "http://" + listener.Addr().String()
	fmt.Printf("Kode Stream running at %s\n", url)
	closeAll := s.Close
	if s.remote != nil {
		stopRemote := s.startRemoteAccess()
		closeAll = func() error {
			stopRemote()
			return s.Close()
		}
	}
	httpServer := &http.Server{
		Handler:           s.app,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
	}
	stopping := make(chan os.Signal, 1)
	signal.Notify(stopping, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(stopping)
	return serveUntil(httpServer, listener, stopping, closeAll)
}

// startRemoteAccess opens remote access and returns what stops it. The login list stays set between starts, so a
// machine whose Tailscale is stopped still serves at the machine: a failure opens nothing, and its reason reaches the
// server's output, the audit log and the Remote access screen.
func (s *Server) startRemoteAccess() (stop func()) {
	remoteAccess, err := s.openRemote()
	if err != nil {
		s.remote.state.Close(err.Error())
		s.remote.record(auditRemoteClosed, "Remote access did not start: "+err.Error())
		log.Printf("remote access did not start: %v. The server answers at this machine only. Restart Kode Stream to open it", err)
		return func() {}
	}
	fmt.Printf("Remote access at %s for %s\n", remoteAccess.node.URL(), strings.Join(s.runtimeConfig.TailscaleUsers, ", "))
	return remoteAccess.Stop
}

// openRemote starts remote access with the Tailscale CLI of this machine.
func (s *Server) openRemote() (*remoteListener, error) {
	if s.remote.missing != nil {
		return nil, s.remote.missing
	}
	return startRemote(context.Background(), remoteWiring{
		cli:      s.remote.cli,
		cliPath:  s.remote.cliPath,
		start:    s.remote.start,
		handler:  s.remoteHandler,
		record:   s.remote.record,
		refusals: s.remoteRefusals,
		state:    s.remote.state,
		sweep:    s.remote.sweep,
		confirm:  15 * time.Second,
	})
}

// remoteHandler is what the remote listener serves: the gates, then the same API and pages as the local listener.
func (s *Server) remoteHandler(node tailscale.Node) http.Handler {
	access := &api.RemoteAccess{Gates: remote.Gates{Host: node.Name, Logins: s.runtimeConfig.TailscaleUsers}, Refusals: s.remoteRefusals, Sessions: s.remote.sessions, Attempts: s.remote.attempts}
	return api.Log(access.Handler(s.content))
}

// serveUntil serves until a signal comes. It ends every connection before it closes what the requests read from, so no
// open page gets an error from a store that is gone. It returns after both.
func serveUntil(httpServer *http.Server, listener net.Listener, stopping <-chan os.Signal, closeAll func() error) error {
	served := make(chan error, 1)
	go func() { served <- httpServer.Serve(listener) }()
	select {
	case err := <-served:
		return err
	case <-stopping:
	}
	// An event stream never ends by itself, so nothing waits for the open requests.
	_ = httpServer.Close()
	<-served
	_ = closeAll()
	return nil
}

func envPort() int {
	raw := strings.TrimSpace(environ.Get("KS_PORT"))
	if raw == "" {
		return 4317
	}
	port, err := strconv.Atoi(raw)
	if err != nil || port <= 0 {
		return 4317
	}
	return port
}

func spaHandler() http.Handler {
	sub, err := fs.Sub(frontendFS, "frontend")
	if err != nil {
		panic(err)
	}
	files := http.FileServer(http.FS(sub))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if deprecatedSPAPath(r.URL.Path) {
			http.NotFound(w, r)
			return
		}
		if r.URL.Path != "/" {
			if _, err := fs.Stat(sub, strings.TrimPrefix(r.URL.Path, "/")); err == nil {
				files.ServeHTTP(w, r)
				return
			}
		}
		r.URL.Path = "/"
		files.ServeHTTP(w, r)
	})
}

func deprecatedSPAPath(path string) bool {
	return path == "/kanban" ||
		strings.HasPrefix(path, "/kanban/") ||
		path == "/workbench" ||
		strings.HasPrefix(path, "/workbench/") ||
		path == "/workspace" ||
		strings.HasPrefix(path, "/workspace/")
}

func harnessPullRequests(git *appgit.GitAdapter) []ports.PullRequests {
	github := harnessprgithub.New()
	github.RemoteURL = git.RemoteURL
	bitbucket := harnessprbitbucket.New()
	bitbucket.RemoteURL = git.RemoteURL
	// A workspace with a local task folder hands off without a pull request.
	return []ports.PullRequests{harnessprlocal.New(), github, bitbucket}
}
