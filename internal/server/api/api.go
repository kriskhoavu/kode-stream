package api

import (
	"context"
	"net/http"
	"time"

	appaisession "kode-stream/internal/ai"
	"kode-stream/internal/audit"
	appcanvas "kode-stream/internal/canvas"
	"kode-stream/internal/chat"
	fileaccess "kode-stream/internal/filesystem/content"
	appgit "kode-stream/internal/git"
	"kode-stream/internal/harness"
	appitem "kode-stream/internal/item"
	itemindex "kode-stream/internal/item/index"
	itemwriter "kode-stream/internal/item/writer"
	appjira "kode-stream/internal/jira"
	knowledgeindex "kode-stream/internal/knowledge"
	"kode-stream/internal/navigation"
	"kode-stream/internal/remote"
	appruntime "kode-stream/internal/runtime"
	appsearch "kode-stream/internal/search"
	"kode-stream/internal/storage"
	"kode-stream/internal/system"
	appverification "kode-stream/internal/verification"
	appworkspace "kode-stream/internal/workspace"
	workspacehealth "kode-stream/internal/workspace"
	workspaceaccess "kode-stream/internal/workspace/files"
	"kode-stream/internal/workspace/hosted"
	"kode-stream/internal/workspace/registry"
	"kode-stream/internal/workspace/scanner"
	appworkstream "kode-stream/internal/workstream"
)

type API struct {
	workspace     *workspaceController
	item          *itemController
	git           *gitController
	health        *healthController
	state         *stateController
	search        *searchController
	audit         *auditController
	navigation    navigationRoutes
	system        systemRoutes
	aiSessions    *aiController
	sessions      *sessionsController
	jira          *jiraController
	knowledge     *knowledgeController
	verification  *verificationController
	canvas        *canvasController
	storage       *storageController
	auth          *authController
	hosted        *hostedController
	harness       *harnessController
	harnessBot    *harnessBotController
	chat          *chatController
	remote        *remoteController
	runtimeConfig system.RuntimeConfig
	// remoteRefusals counts the remote requests the route policy refused.
	remoteRefusals *remote.Refusals
}

type navigationRoutes interface {
	Filters(http.ResponseWriter, *http.Request)
	SaveFilter(http.ResponseWriter, *http.Request)
	DeleteFilter(http.ResponseWriter, *http.Request)
	Recents(http.ResponseWriter, *http.Request)
	RecordRecent(http.ResponseWriter, *http.Request)
}

type systemRoutes interface {
	SelectDirectory(http.ResponseWriter, *http.Request)
	SelectFile(http.ResponseWriter, *http.Request)
	OpenPath(http.ResponseWriter, *http.Request)
	ConfigPaths(http.ResponseWriter, *http.Request)
	UpdateConfigPaths(http.ResponseWriter, *http.Request)
}

type Dependencies struct {
	WorkspaceRepository registry.Repository
	ItemRepository      itemindex.Repository
	Scanner             *scanner.Scanner
	FileAccess          *fileaccess.Access
	ItemWriter          *itemwriter.Writer
	Git                 *appgit.GitAdapter
	Dialog              *system.Dialog
	Audit               audit.Repository
	WorkspaceHealth     *workspacehealth.HealthService
	Search              *appsearch.SearchService
	Navigation          navigation.Repository
	AISessions          *appaisession.Service
	Jira                *appjira.Service
	Knowledge           *knowledgeindex.KnowledgeService
	Verification        *appverification.Service
	Canvas              *appcanvas.Service
	RuntimeConfig       system.RuntimeConfig
	DatabaseHealth      databaseHealthChecker
	StorageStatus       storageStatusService
	WorkspaceCloner     appworkspace.ClonePort
	Harness             *harness.Service
	// HostedWorkspaces adds and removes hosted workspaces. Without one, the API answers that no remote is allowed.
	HostedWorkspaces *hosted.Manager
	Chats            *chat.Service
	// RemoteRefusals counts the refused remote requests by gate. Without remote access nothing counts.
	RemoteRefusals *remote.Refusals
	// Remote holds the pairings and the remote sessions when the server runs with remote access.
	Remote *RemoteServices
}

type databaseHealthChecker interface {
	Health(context.Context) storage.DatabaseHealth
}

type storageStatusService interface {
	Status(context.Context) storage.StorageStatus
}

func New(deps Dependencies) *API {
	var refresher appworkspace.Refresher
	if deps.ItemWriter != nil {
		refresher = deps.ItemWriter
	}
	var auditReader auditEventReader
	if deps.Audit != nil {
		auditReader = audit.NewCachedEventReader(deps.Audit, 2*time.Second, time.Now)
		if recorder, ok := deps.Audit.(*audit.Recorder); ok {
			recorder.AddInvalidator(auditReader.(*audit.CachedEventReader).Invalidate)
		}
	}
	workspaceFileAccess := workspaceaccess.New()
	workspaceCloner := deps.WorkspaceCloner
	if workspaceCloner == nil {
		workspaceCloner = deps.Git
	}
	workspaceDependencies := appworkspace.ServiceDependencies{Registry: deps.WorkspaceRepository, Index: deps.ItemRepository, Scanner: deps.Scanner, Writer: deps.ItemWriter, Cloner: workspaceCloner, Audit: deps.Audit}
	// A nil service in an interface is not nil to its caller.
	if deps.Jira != nil {
		workspaceDependencies.JiraCache = deps.Jira
	}
	workspaceService := appworkspace.New(workspaceDependencies)
	runtimeService := appruntime.NewService()
	runtimeConfig := deps.RuntimeConfig
	if runtimeConfig.AuthMode == "" {
		runtimeConfig, _ = system.ResolveRuntimeConfigFromEnv(func(string) string { return "" })
	}
	verificationService := deps.Verification
	if verificationService == nil {
		verificationService = appverification.NewService(deps.WorkspaceRepository, runtimeService)
	}
	workstreamService := appworkstream.New(deps.WorkspaceRepository, deps.ItemRepository, deps.Scanner, deps.Git)
	hostedManager := deps.HostedWorkspaces
	if store, ok := deps.WorkspaceRepository.(hosted.Store); ok && hostedManager == nil {
		hostedManager = &hosted.Manager{Store: store}
	}
	itemService := appitem.New(deps.WorkspaceRepository, deps.ItemRepository, deps.FileAccess, deps.ItemWriter, deps.Git)
	workspaceFiles := appworkspace.NewWorkspaceFileService(deps.WorkspaceRepository, workspaceFileAccess, deps.Git, deps.Audit, refresher)
	contentSearch := appsearch.NewContentSearchService(deps.WorkspaceRepository, deps.ItemRepository, workspaceFileAccess)
	recorder := auditRecorder{repository: deps.Audit, reader: auditReader}
	auth := &authController{runtimeConfig: runtimeConfig, available: true, workspaces: deps.WorkspaceRepository, items: deps.ItemRepository, remoteRefusals: deps.RemoteRefusals}
	knowledge := &knowledgeController{knowledge: deps.Knowledge}
	aiSessionsController := &aiController{aiSessions: deps.AISessions, runtimeConfig: runtimeConfig, workspaces: deps.WorkspaceRepository}
	return &API{
		workspace: &workspaceController{workspaces: workspaceService, workstream: workstreamService, health: deps.WorkspaceHealth, files: workspaceFiles, contentSearch: contentSearch, audit: recorder},
		item:      &itemController{items: itemService, contentSearch: contentSearch, knowledge: deps.Knowledge, audit: recorder},
		git:       &gitController{gitOps: appgit.NewService(deps.WorkspaceRepository, deps.ItemWriter, deps.Git), audit: recorder},
		health:    &healthController{database: deps.DatabaseHealth},
		state:     &stateController{workspaces: workspaceService, runtimeConfig: runtimeConfig, remote: deps.Remote},
		search:    &searchController{search: deps.Search},
		audit:     &auditController{reader: auditReader},
		navigation: navigation.NewController(deps.Navigation, itemService, func(ctx context.Context) string {
			if session, ok := authSessionFromContext(ctx); ok {
				return session.User.ID
			}
			return navigation.LocalOwner
		}),
		system:         system.NewController(deps.Dialog),
		canvas:         &canvasController{canvas: deps.Canvas, workstream: appworkstream.New(deps.WorkspaceRepository, deps.ItemRepository, deps.Scanner, deps.Git)},
		aiSessions:     aiSessionsController,
		sessions:       &sessionsController{aiController: aiSessionsController},
		jira:           &jiraController{jira: deps.Jira},
		knowledge:      knowledge,
		verification:   &verificationController{workspaces: workspaceService, verification: verificationService},
		runtimeConfig:  runtimeConfig,
		remoteRefusals: deps.RemoteRefusals,
		storage:        &storageController{status: deps.StorageStatus},
		auth:           auth,
		hosted:         &hostedController{manager: hostedManager, workspaces: workspaceService},
		harness:        &harnessController{harness: deps.Harness, ai: aiSessionsController, workspaces: deps.WorkspaceRepository},
		harnessBot:     &harnessBotController{harness: deps.Harness},
		chat:           &chatController{chats: deps.Chats},
		remote:         &remoteController{runtimeConfig: runtimeConfig, services: deps.Remote},
	}
}

func (a *API) Routes() http.Handler {
	a.initializeControllers()
	return newTransport(a.registerGinRoutes)
}

// Each controller owns its unavailable-service response, so partial fixtures stay safe.
func (a *API) initializeControllers() {
	if a.auth == nil {
		a.auth = &authController{runtimeConfig: a.runtimeConfig}
	}
	if a.workspace == nil {
		a.workspace = &workspaceController{}
	}
	if a.hosted == nil {
		a.hosted = &hostedController{}
	}
	if a.item == nil {
		a.item = &itemController{}
	}
	if a.git == nil {
		a.git = &gitController{}
	}
	if a.health == nil {
		a.health = &healthController{}
	}
	if a.state == nil {
		a.state = &stateController{runtimeConfig: a.runtimeConfig}
	}
	if a.search == nil {
		a.search = &searchController{}
	}
	if a.audit == nil {
		a.audit = &auditController{}
	}
	if a.navigation == nil {
		a.navigation = navigation.NewController(nil, nil)
	}
	if a.system == nil {
		a.system = system.NewController(nil)
	}
	if a.aiSessions == nil {
		a.aiSessions = &aiController{runtimeConfig: a.runtimeConfig}
	}
	if a.sessions == nil {
		a.sessions = &sessionsController{aiController: a.aiSessions}
	}
	if a.jira == nil {
		a.jira = &jiraController{}
	}
	if a.knowledge == nil {
		a.knowledge = &knowledgeController{}
	}
	if a.verification == nil {
		a.verification = &verificationController{}
	}
	if a.canvas == nil {
		a.canvas = &canvasController{}
	}
	if a.storage == nil {
		a.storage = &storageController{}
	}
	if a.harness == nil {
		a.harness = &harnessController{}
	}
	if a.harnessBot == nil {
		a.harnessBot = &harnessBotController{}
	}
	if a.chat == nil {
		a.chat = &chatController{}
	}
	if a.remote == nil {
		a.remote = &remoteController{runtimeConfig: a.runtimeConfig}
	}
}
