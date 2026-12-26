package api

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"kode-stream/internal/common/models"
	"kode-stream/internal/remote"
)

type routeAccess string

const (
	publicRoute    routeAccess = "public"
	protectedRoute routeAccess = "protected"
)

type routeSpec struct {
	method  string
	path    string
	owner   string
	access  routeAccess
	handler gin.HandlerFunc
}

type routePolicy struct {
	capability models.Capability
	// also is a second capability that the route needs, or empty.
	also models.Capability
	// localOnly marks a route a remote request never gets, whatever its capabilities.
	localOnly bool
}

func (a *API) registerGinRoutes(api *gin.RouterGroup) {
	registerRoutes(api, routeManifest(a), a.auth, a.remoteRefusals)
}

// registerRoutes puts every route behind its gate. A route with no policy or no remote decision stops the server.
func registerRoutes(api *gin.RouterGroup, routes []routeSpec, auth *authController, refusals *remote.Refusals) {
	for _, route := range routes {
		localOnly, decided := remoteDecision(route)
		if !decided {
			panic("API route has no remote decision: " + route.method + " " + route.path + " (family " + route.owner + ")")
		}
		if route.access == publicRoute {
			if localOnly {
				api.Handle(route.method, route.path, localOnlyRoute(refusals), route.handler)
				continue
			}
			api.Handle(route.method, route.path, route.handler)
		}
	}
	for _, route := range routes {
		if route.access == protectedRoute {
			policy, ok := policyForRoute(route)
			if !ok {
				panic("protected API route has no authorization policy: " + route.method + " " + route.path)
			}
			api.Handle(route.method, route.path, auth.authMiddleware(policy), route.handler)
		}
	}
}

// remoteFamilies says, for every route family, whether a remote request may reach it at all. A family that is not
// here fails registration, so a new one cannot open to a remote session by default. False makes the whole family
// local-only. A paired browser is the owner, so a family is closed only when a remote browser is never its caller.
var remoteFamilies = map[string]bool{
	"health": true,
	// Sign-in routes serve a server with sign-in, which takes no remote access.
	"auth": false,
	// The bot routes take whoever holds the bot's token, and a turn's own process calls the chat tools.
	"harness-bot":      false,
	"chat-tools":       false,
	"hosted-workspace": true,
	"audit":            true,
	"navigation":       true,
	"system":           true,
	"storage":          true,
	"canvas":           true,
	"state":            true,
	"search":           true,
	"ai":               true,
	"workspace":        true,
	"workspace-files":  true,
	"workspace-search": true,
	"workspace-health": true,
	"workspace-stream": true,
	"item":             true,
	"item-search":      true,
	"jira":             true,
	"knowledge":        true,
	"verification":     true,
	"git":              true,
	"harness":          true,
	"chat":             true,
	// Redeeming a code and ending one's own session are the remote routes. The rest of the family is local-only.
	"remote": true,
}

// localOnlyRoutes are the routes of an open family that a remote request never gets: the ones that manage remote
// access. A pairing starts only at the machine, and only the machine sees and ends other sessions and sees who was
// refused. They guard the app's screens, not a paired session: its terminal is a process on the machine. The value
// is the reason.
var localOnlyRoutes = map[string]string{
	http.MethodGet + " /remote/access":          "remote access is managed at the machine",
	http.MethodPost + " /remote/pairings":       "a pairing starts only at the machine",
	http.MethodGet + " /remote/sessions":        "a remote browser sees no other session",
	http.MethodDelete + " /remote/sessions/:id": "a remote browser ends only its own session",
	http.MethodDelete + " /remote/sessions":     "a remote browser ends only its own session",
	http.MethodDelete + " /remote/attempts":     "only the machine sees and clears the refused attempts",
}

// remoteDecision says whether a remote request never gets the route. It decides nothing for a family remoteFamilies
// does not name.
func remoteDecision(route routeSpec) (localOnly, decided bool) {
	open, known := remoteFamilies[route.owner]
	if !known {
		return false, false
	}
	_, listed := localOnlyRoutes[route.method+" "+route.path]
	return !open || listed, true
}

func localOnlyRoute(refusals *remote.Refusals) gin.HandlerFunc {
	return func(c *gin.Context) {
		if remote.Is(c.Request.Context()) {
			refuseRemote(c.Writer, refusals)
			c.Abort()
			return
		}
		c.Next()
	}
}

// These workspace routes take a POST body but only scan a branch for the board.
var readOnlyWorkspacePosts = map[string]bool{
	"/workspaces/:id/workstream/branch":   true,
	"/workspaces/:id/workstream/checkout": true,
}

// These routes add a workspace to the registry or take one out of it.
var registrationRoutes = map[string]bool{
	http.MethodPost + " /workspaces":                true,
	http.MethodPost + " /workspaces/import-preview": true,
	http.MethodPost + " /workspaces/import":         true,
	http.MethodPost + " /workspaces/stream-create":  true,
	http.MethodDelete + " /workspaces/:id":          true,
}

// These routes act on the machine the server runs on: a native file dialog, a path opened in its file manager, the
// data directory it starts from. Only the person at that machine uses them.
var hostRoutes = map[string]bool{
	http.MethodPost + " /system/select-directory": true,
	http.MethodPost + " /system/select-file":      true,
	http.MethodPost + " /system/open-path":        true,
	http.MethodPut + " /system/config-paths":      true,
}

// policyForRoute declares the capability of every protected route, and whether it is local-only. It is the only gate:
// a route answers 403 when its capability is off for the person on this server, and a remote request gets 403 from a
// local-only route. No capability is taken from a remote session. A route family fails registration until its
// policy and its remote decision are declared here, even for GET.
func policyForRoute(route routeSpec) (routePolicy, bool) {
	localOnly, decided := remoteDecision(route)
	if !decided {
		return routePolicy{}, false
	}
	policy := routePolicy{capability: models.CapabilityRead, localOnly: localOnly}
	if registrationRoutes[route.method+" "+route.path] {
		policy.capability = models.CapabilityWorkspaceRegistration
		return policy, true
	}
	if hostRoutes[route.method+" "+route.path] {
		policy.capability = models.CapabilityHost
		return policy, true
	}
	switch route.owner {
	case "system", "storage", "hosted-workspace":
		// Only an admin adds or removes a hosted workspace, and only from the allowed remotes.
		policy.capability = models.CapabilitySystem
	case "ai":
		if isMutatingMethod(route.method) {
			policy.capability = models.CapabilityAI
		}
	case "verification":
		if isMutatingMethod(route.method) {
			policy.capability = models.CapabilityVerification
		}
	case "harness":
		if isMutatingMethod(route.method) {
			policy.capability = models.CapabilityHarness
		}
		// The review session is a person's terminal in the run's worktree.
		if strings.HasSuffix(route.path, "/review-session") {
			policy.capability = models.CapabilityTerminal
		}
	case "remote":
		// Managing remote access is the server's own setting. A remote browser only pairs and ends its own session.
		if localOnly {
			policy.capability = models.CapabilitySystem
		}
	case "chat":
		// A list of chats is personal, so reading one needs the capability too.
		policy.capability = models.CapabilityChat
		// An answer lets the agent work on the checkout, as a terminal session does. The terminal of a chat is such a session.
		if strings.HasSuffix(route.path, "/questions/:question") || strings.HasSuffix(route.path, "/terminal") {
			policy.also = models.CapabilityAI
		}
		// Only a person who may start a run records one.
		if strings.HasSuffix(route.path, "/sessions/:id/tasks") {
			policy.also = models.CapabilityHarness
		}
	case "chat-tools":
		// A running turn's process calls it. The capability is the first gate. The handler then takes only a loopback caller
		// with the token of a running turn.
		policy.capability = models.CapabilityChat
	case "git":
		policy.capability = models.CapabilityGit
	case "navigation":
		// Saved filters and recent items belong to the person who made them, so reading the board is enough.
	case "workspace":
		// Loading the board's plans scans a branch and changes no file, so reading is enough.
		if isMutatingMethod(route.method) && !readOnlyWorkspacePosts[route.path] {
			policy.capability = models.CapabilityWrite
		}
	case "audit", "canvas", "state", "search", "workspace-files", "workspace-search", "workspace-health", "item", "item-search", "jira", "knowledge", "workspace-stream":
		if isMutatingMethod(route.method) {
			policy.capability = models.CapabilityWrite
		}
	default:
		return routePolicy{}, false
	}
	return policy, true
}

// Registration and tests share this inventory, so auth grouping cannot drift from the router.
func routeManifest(a *API) []routeSpec {
	return []routeSpec{
		{http.MethodGet, "/health", "health", publicRoute, ginHTTPHandler(a.health.health)},
		{http.MethodGet, "/auth/login", "auth", publicRoute, a.auth.route(a.auth.authLogin)},
		{http.MethodGet, "/auth/callback", "auth", publicRoute, a.auth.route(a.auth.authCallback)},
		{http.MethodPost, "/auth/logout", "auth", publicRoute, a.auth.route(a.auth.authLogout)},
		// The bot routes authenticate themselves with the bot's bearer token.
		{http.MethodGet, "/harness/bot/status", "harness-bot", publicRoute, a.harnessBot.route(a.harnessBot.status)},
		{http.MethodGet, "/harness/bot/queue", "harness-bot", publicRoute, a.harnessBot.route(a.harnessBot.queue)},
		{http.MethodGet, "/harness/bot/approvals", "harness-bot", publicRoute, a.harnessBot.route(a.harnessBot.approvals)},
		{http.MethodGet, "/harness/bot/runs/:id", "harness-bot", publicRoute, a.harnessBot.route(a.harnessBot.run)},
		{http.MethodPost, "/harness/bot/runs/:id/decision", "harness-bot", publicRoute, a.harnessBot.route(a.harnessBot.decideRun)},
		{http.MethodPost, "/harness/bot/approvals/:id/decide", "harness-bot", publicRoute, a.harnessBot.route(a.harnessBot.decideApproval)},
		{http.MethodPost, "/harness/bot/tasks", "harness-bot", publicRoute, a.harnessBot.route(a.harnessBot.createTask)},
		{http.MethodPost, "/harness/bot/requests", "harness-bot", publicRoute, a.harnessBot.route(a.harnessBot.createRequest)},

		{http.MethodGet, "/audit-events", "audit", protectedRoute, ginHTTPHandler(a.audit.auditEvents)},
		{http.MethodGet, "/saved-filters", "navigation", protectedRoute, ginHTTPHandler(a.navigation.Filters)},
		{http.MethodPost, "/saved-filters", "navigation", protectedRoute, ginHTTPHandler(a.navigation.SaveFilter)},
		{http.MethodDelete, "/saved-filters/:id", "navigation", protectedRoute, ginHTTPHandler(a.navigation.DeleteFilter)},
		{http.MethodGet, "/recent-items", "navigation", protectedRoute, ginHTTPHandler(a.navigation.Recents)},
		{http.MethodPost, "/recent-items", "navigation", protectedRoute, ginHTTPHandler(a.navigation.RecordRecent)},
		{http.MethodPost, "/system/select-directory", "system", protectedRoute, ginHTTPHandler(a.system.SelectDirectory)},
		{http.MethodPost, "/system/select-file", "system", protectedRoute, ginHTTPHandler(a.system.SelectFile)},
		{http.MethodPost, "/system/open-path", "system", protectedRoute, ginHTTPHandler(a.system.OpenPath)},
		{http.MethodGet, "/system/config-paths", "system", protectedRoute, ginHTTPHandler(a.system.ConfigPaths)},
		{http.MethodPut, "/system/config-paths", "system", protectedRoute, ginHTTPHandler(a.system.UpdateConfigPaths)},
		{http.MethodGet, "/storage/status", "storage", protectedRoute, ginHTTPHandler(a.storage.storageStatusRoute)},
		{http.MethodPost, "/canvas/default", "canvas", protectedRoute, ginHTTPHandler(a.canvas.resolveDefaultCanvas)},
		{http.MethodGet, "/canvas/layouts/:id", "canvas", protectedRoute, ginHTTPHandler(a.canvas.canvasLayout)},
		{http.MethodPatch, "/canvas/layouts/:id/placements", "canvas", protectedRoute, ginHTTPHandler(a.canvas.patchCanvasPlacements)},
		{http.MethodPatch, "/canvas/layouts/:id/viewport", "canvas", protectedRoute, ginHTTPHandler(a.canvas.patchCanvasViewport)},
		{http.MethodDelete, "/canvas/layouts/:id/placements/:nodeId", "canvas", protectedRoute, ginHTTPHandler(a.canvas.removeCanvasPlacement)},
		{http.MethodGet, "/state", "state", protectedRoute, a.state.route(a.state.state)},
		{http.MethodGet, "/search", "search", protectedRoute, ginHTTPHandler(a.search.searchItems)},
		{http.MethodGet, "/ai/capabilities", "ai", protectedRoute, ginHTTPHandler(a.aiSessions.aiCapabilities)},
		{http.MethodGet, "/ai/presets", "ai", protectedRoute, ginHTTPHandler(a.aiSessions.aiPresets)},
		{http.MethodGet, "/ai/providers/:id/capabilities", "ai", protectedRoute, ginHTTPHandler(a.aiSessions.aiProviderCapabilities)},
		{http.MethodGet, "/ai/settings", "ai", protectedRoute, ginHTTPHandler(a.aiSessions.aiSettings)},
		{http.MethodPut, "/ai/settings", "ai", protectedRoute, ginHTTPHandler(a.aiSessions.saveAISettings)},
		{http.MethodGet, "/workspaces", "workspace", protectedRoute, a.workspace.route(a.workspace.listWorkspaces)},
		{http.MethodGet, "/workspaces/files/search", "workspace-files", protectedRoute, a.workspace.filesRoute(a.workspace.workspacePathSearch)},
		{http.MethodGet, "/workspaces/files/content-search", "workspace-search", protectedRoute, a.workspace.searchRoute(a.workspace.workspaceContentSearch)},
		{http.MethodGet, "/workspaces/:id/runtime", "verification", protectedRoute, ginHTTPHandler(a.verification.workspaceRuntime)},
		{http.MethodGet, "/workspaces/:id/health", "workspace-health", protectedRoute, a.workspace.healthRoute(a.workspace.workspaceHealth)},
		{http.MethodGet, "/workspaces/:id/source-structure", "workspace", protectedRoute, a.workspace.route(a.workspace.getSourceStructure)},
		{http.MethodGet, "/workspaces/:id/tree", "workspace-files", protectedRoute, a.workspace.filesRoute(a.workspace.workspaceTree)},
		{http.MethodGet, "/workspaces/:id/files", "workspace-files", protectedRoute, a.workspace.filesRoute(a.workspace.workspaceFile)},
		{http.MethodGet, "/workspaces/:id/files/diff", "workspace-files", protectedRoute, a.workspace.filesRoute(a.workspace.workspaceFileDiff)},
		{http.MethodGet, "/workspaces/:id/git/path-status", "workspace-files", protectedRoute, a.workspace.filesRoute(a.workspace.workspacePathGitStates)},
		{http.MethodGet, "/items", "item", protectedRoute, a.item.route(a.item.listItems)},
		{http.MethodGet, "/items/:id", "item", protectedRoute, a.item.route(a.item.itemDetail)},
		{http.MethodGet, "/items/:id/ai-session-eligibility", "ai", protectedRoute, ginHTTPHandler(a.aiSessions.aiSessionEligibility)},
		{http.MethodGet, "/items/:id/jira", "jira", protectedRoute, ginHTTPHandler(a.jira.jiraIssue)},
		{http.MethodGet, "/items/:id/jira/attachments/:attachmentId", "jira", protectedRoute, ginHTTPHandler(a.jira.jiraAttachment)},
		{http.MethodGet, "/items/:id/verification-tests", "item", protectedRoute, a.item.route(a.item.itemVerificationTests)},
		{http.MethodGet, "/items/:id/e2e-runbooks", "item", protectedRoute, a.item.route(a.item.itemE2ERunbooks)},
		{http.MethodGet, "/items/:id/files", "item", protectedRoute, a.item.route(a.item.itemFiles)},
		{http.MethodGet, "/items/:id/content-search", "item-search", protectedRoute, a.item.searchRoute(a.item.itemContentSearch)},
		{http.MethodGet, "/items/:id/files/:fileID", "item", protectedRoute, a.item.route(a.item.itemFileContent)},
		{http.MethodGet, "/items/:id/diff", "item", protectedRoute, a.item.route(a.item.itemDiff)},
		{http.MethodGet, "/workspaces/:id/jira/issues/:issueKey", "jira", protectedRoute, ginHTTPHandler(a.jira.workspaceJiraIssue)},
		{http.MethodGet, "/workspaces/:id/jira/issues/:issueKey/attachments/:attachmentId", "jira", protectedRoute, ginHTTPHandler(a.jira.workspaceJiraAttachment)},
		{http.MethodPost, "/workspaces", "workspace", protectedRoute, a.workspace.route(a.workspace.createWorkspace)},
		{http.MethodPost, "/workspaces/import-preview", "workspace", protectedRoute, a.workspace.route(a.workspace.previewWorkspaceImport)},
		{http.MethodPost, "/workspaces/import", "workspace", protectedRoute, a.workspace.route(a.workspace.importWorkspaces)},
		{http.MethodPut, "/workspaces/:id", "workspace", protectedRoute, a.workspace.route(a.workspace.updateWorkspace)},
		{http.MethodDelete, "/workspaces/:id", "workspace", protectedRoute, a.workspace.route(a.workspace.deleteWorkspace)},
		{http.MethodGet, "/hosted-workspaces", "hosted-workspace", protectedRoute, a.hosted.route(a.hosted.list)},
		{http.MethodPost, "/hosted-workspaces", "hosted-workspace", protectedRoute, a.hosted.route(a.hosted.add)},
		{http.MethodDelete, "/hosted-workspaces/:id", "hosted-workspace", protectedRoute, a.hosted.route(a.hosted.remove)},
		{http.MethodPost, "/workspaces/:id/scan", "workspace", protectedRoute, a.workspace.route(a.workspace.scanWorkspace)},
		{http.MethodPost, "/workspaces/:id/jira/test", "jira", protectedRoute, ginHTTPHandler(a.jira.testJiraConnection)},
		{http.MethodPut, "/workspaces/:id/runtime", "verification", protectedRoute, ginHTTPHandler(a.verification.saveWorkspaceRuntime)},
		{http.MethodPost, "/workspaces/:id/workstream/branch", "workspace", protectedRoute, a.workspace.workstreamRoute(a.workspace.loadWorkstreamBranch)},
		{http.MethodPost, "/workspaces/:id/workstream/checkout", "workspace", protectedRoute, a.workspace.workstreamRoute(a.workspace.loadWorkstreamCheckout)},
		{http.MethodPut, "/workspaces/:id/source-structure", "workspace", protectedRoute, a.workspace.route(a.workspace.saveSourceStructure)},
		{http.MethodDelete, "/workspaces/:id/source-structure", "workspace", protectedRoute, a.workspace.route(a.workspace.resetSourceStructure)},
		{http.MethodPut, "/workspaces/:id/files", "workspace-files", protectedRoute, a.workspace.filesRoute(a.workspace.saveWorkspaceFile)},
		{http.MethodPost, "/workspaces/:id/files", "workspace-files", protectedRoute, a.workspace.filesRoute(a.workspace.createWorkspaceFile)},
		{http.MethodPost, "/workspaces/:id/directories", "workspace-files", protectedRoute, a.workspace.filesRoute(a.workspace.createWorkspaceDirectory)},
		{http.MethodPost, "/workspaces/:id/paths/rename", "workspace-files", protectedRoute, a.workspace.filesRoute(a.workspace.renameWorkspacePath)},
		{http.MethodPost, "/workspaces/:id/files/revert", "workspace-files", protectedRoute, a.workspace.filesRoute(a.workspace.revertWorkspaceFile)},
		{http.MethodPost, "/items/:id/jira/refresh", "jira", protectedRoute, ginHTTPHandler(a.jira.refreshJiraIssue)},
		{http.MethodPut, "/items/:id/verification-tests", "item", protectedRoute, a.item.route(a.item.saveItemVerificationTests)},
		{http.MethodPost, "/items/:id/files/:fileID", "item", protectedRoute, a.item.route(a.item.saveItemFile)},
		{http.MethodPost, "/items/:id/files/:fileID/revert", "item", protectedRoute, a.item.route(a.item.revertItemFile)},
		{http.MethodPatch, "/items/:id/metadata", "item", protectedRoute, a.item.route(a.item.saveItemMetadata)},
		{http.MethodPatch, "/items/:id/status", "item", protectedRoute, a.item.route(a.item.updateItemStatus)},
		{http.MethodPost, "/items", "item", protectedRoute, a.item.route(a.item.createItem)},
		{http.MethodGet, "/knowledge/wikis", "knowledge", protectedRoute, ginHTTPHandler(a.knowledge.knowledgeWikis)},
		{http.MethodGet, "/knowledge/wikis/:workspaceID/:root/pages", "knowledge", protectedRoute, ginHTTPHandler(a.knowledge.knowledgePages)},
		{http.MethodGet, "/knowledge/wikis/:workspaceID/:root/pages/:slug", "knowledge", protectedRoute, ginHTTPHandler(a.knowledge.knowledgePage)},
		{http.MethodGet, "/knowledge/wikis/:workspaceID/:root/pages/:slug/e2e-runbook", "knowledge", protectedRoute, ginHTTPHandler(a.knowledge.knowledgeE2ERunbook)},
		{http.MethodGet, "/knowledge/wikis/:workspaceID/:root/graph", "knowledge", protectedRoute, ginHTTPHandler(a.knowledge.knowledgeGraph)},
		{http.MethodPost, "/knowledge/wikis/:workspaceID/:root/rescan", "knowledge", protectedRoute, ginHTTPHandler(a.knowledge.knowledgeRescan)},
		{http.MethodPost, "/knowledge/workspaces/:workspaceID/sync", "knowledge", protectedRoute, ginHTTPHandler(a.knowledge.knowledgeSync)},
		{http.MethodPost, "/knowledge/workspaces/:workspaceID/enrich", "knowledge", protectedRoute, ginHTTPHandler(a.knowledge.knowledgeEnrich)},
		{http.MethodPost, "/workspaces/:id/verification-jobs", "verification", protectedRoute, ginHTTPHandler(a.verification.createVerificationJob)},
		{http.MethodPost, "/workspaces/:id/verification-checkpoints", "verification", protectedRoute, ginHTTPHandler(a.verification.ingestVerificationCheckpoint)},
		{http.MethodGet, "/workspaces/:id/verification-jobs/:jobId", "verification", protectedRoute, ginHTTPHandler(a.verification.verificationJob)},
		{http.MethodGet, "/workspaces/:id/verification-jobs/:jobId/artifacts", "verification", protectedRoute, ginHTTPHandler(a.verification.verificationArtifacts)},
		{http.MethodPost, "/workspaces/:id/verification-jobs/:jobId/rerun", "verification", protectedRoute, ginHTTPHandler(a.verification.rerunVerificationJob)},
		{http.MethodGet, "/workspaces/:id/git/status", "git", protectedRoute, a.git.route(a.git.gitStatus)},
		{http.MethodGet, "/workspaces/:id/git/activity", "git", protectedRoute, a.git.route(a.git.gitActivity)},
		{http.MethodGet, "/workspaces/:id/git/branches", "git", protectedRoute, a.git.route(a.git.gitBranches)},
		{http.MethodGet, "/workspaces/:id/git/stashes", "git", protectedRoute, a.git.route(a.git.gitStashes)},
		{http.MethodPost, "/workspaces/:id/git/stashes/:ref/apply", "git", protectedRoute, a.git.route(a.git.gitApplyStash)},
		{http.MethodPost, "/workspaces/:id/git/fetch", "git", protectedRoute, a.git.route(a.git.gitFetch)},
		{http.MethodPost, "/workspaces/:id/git/pull", "git", protectedRoute, a.git.route(a.git.gitPull)},
		{http.MethodPost, "/workspaces/:id/git/push", "git", protectedRoute, a.git.route(a.git.gitPush)},
		{http.MethodPost, "/workspaces/:id/git/commit", "git", protectedRoute, a.git.route(a.git.gitCommit)},
		{http.MethodPost, "/workspaces/:id/git/branches", "git", protectedRoute, a.git.route(a.git.gitCreateBranch)},
		{http.MethodPost, "/workspaces/:id/git/switch", "git", protectedRoute, a.git.route(a.git.gitSwitchBranch)},
		{http.MethodPost, "/workspaces/stream-create", "workspace-stream", protectedRoute, a.workspace.route(a.workspace.createWorkspaceStream)},
		{http.MethodGet, "/ai/session-records", "ai", protectedRoute, ginHTTPHandler(a.aiSessions.aiSessionRecords)},
		{http.MethodPost, "/items/:id/ai-sessions", "ai", protectedRoute, ginHTTPHandler(a.aiSessions.launchAISession)},
		{http.MethodPost, "/items/:id/ai-sessions/embedded", "ai", protectedRoute, ginHTTPHandler(a.aiSessions.startEmbeddedAISession)},
		{http.MethodPost, "/items/:id/ai-sessions/prompt", "ai", protectedRoute, ginHTTPHandler(a.aiSessions.cardPrompt)},
		{http.MethodPost, "/workspaces/:id/ai-sessions", "ai", protectedRoute, ginHTTPHandler(a.aiSessions.launchWorkspaceAISession)},
		{http.MethodPost, "/workspaces/:id/ai-sessions/embedded", "ai", protectedRoute, ginHTTPHandler(a.aiSessions.startEmbeddedWorkspaceAISession)},
		{http.MethodGet, "/workspaces/:id/claude-transcripts", "ai", protectedRoute, ginHTTPHandler(a.aiSessions.claudeTranscripts)},
		{http.MethodGet, "/workspaces/:id/claude-transcripts/:sessionId/tail", "ai", protectedRoute, ginHTTPHandler(a.aiSessions.claudeTranscriptTail)},
		{http.MethodGet, "/ai/sessions/:sessionId", "ai", protectedRoute, ginHTTPHandler(a.aiSessions.embeddedAISession)},
		{http.MethodPost, "/ai/sessions/:sessionId/grant", "ai", protectedRoute, ginHTTPHandler(a.aiSessions.embeddedAISessionGrant)},
		{http.MethodDelete, "/ai/sessions/:sessionId", "ai", protectedRoute, ginHTTPHandler(a.aiSessions.cancelEmbeddedAISession)},
		{http.MethodGet, "/ai/sessions/:sessionId/channel", "ai", protectedRoute, ginHTTPHandler(a.aiSessions.embeddedAISessionChannel)},
		{http.MethodGet, "/sessions", "ai", protectedRoute, ginHTTPHandler(a.sessions.globalSessions)},
		{http.MethodGet, "/sessions/:id/changes", "ai", protectedRoute, ginHTTPHandler(a.sessions.sessionChanges)},
		{http.MethodGet, "/sessions/:id/diff", "ai", protectedRoute, ginHTTPHandler(a.sessions.sessionDiff)},
		{http.MethodDelete, "/sessions/:id", "ai", protectedRoute, ginHTTPHandler(a.sessions.deleteSession)},

		{http.MethodGet, "/harness/status", "harness", protectedRoute, a.harness.route(a.harness.status)},
		{http.MethodGet, "/harness/settings", "harness", protectedRoute, a.harness.route(a.harness.settings)},
		{http.MethodPut, "/harness/settings", "harness", protectedRoute, a.harness.route(a.harness.saveSettings)},
		{http.MethodGet, "/workspaces/:id/settings-file", "harness", protectedRoute, a.harness.route(a.harness.settingsFile)},
		{http.MethodPost, "/workspaces/:id/settings-file/export", "harness", protectedRoute, a.harness.route(a.harness.exportSettingsFile)},
		{http.MethodPost, "/workspaces/:id/settings-file/import", "harness", protectedRoute, a.harness.route(a.harness.importSettingsFile)},
		{http.MethodGet, "/harness/tasks", "harness", protectedRoute, a.harness.route(a.harness.tasks)},
		{http.MethodGet, "/harness/tasks/:id", "harness", protectedRoute, a.harness.route(a.harness.task)},
		{http.MethodGet, "/harness/queue", "harness", protectedRoute, a.harness.route(a.harness.queue)},
		{http.MethodGet, "/harness/runs", "harness", protectedRoute, a.harness.route(a.harness.runs)},
		{http.MethodGet, "/harness/runs/:id", "harness", protectedRoute, a.harness.route(a.harness.run)},
		{http.MethodGet, "/harness/agent-runs/:id", "harness", protectedRoute, a.harness.route(a.harness.agentRun)},
		{http.MethodGet, "/harness/agent-runs/:id/transcript", "harness", protectedRoute, a.harness.route(a.harness.agentRunTranscript)},
		{http.MethodGet, "/harness/approvals", "harness", protectedRoute, a.harness.route(a.harness.approvals)},
		{http.MethodGet, "/harness/events", "harness", protectedRoute, a.harness.route(a.harness.events)},
		{http.MethodPost, "/harness/tasks", "harness", protectedRoute, a.harness.route(a.harness.createTask)},
		{http.MethodPost, "/harness/tasks/:id/pin", "harness", protectedRoute, a.harness.route(a.harness.pinTask)},
		{http.MethodPost, "/harness/tasks/:id/priority", "harness", protectedRoute, a.harness.route(a.harness.setPriority)},
		{http.MethodPost, "/harness/tasks/:id/dismiss", "harness", protectedRoute, a.harness.route(a.harness.dismissTask)},
		{http.MethodPost, "/harness/tasks/:id/remove", "harness", protectedRoute, a.harness.route(a.harness.removeTask)},
		{http.MethodPost, "/harness/tasks/:id/reset", "harness", protectedRoute, a.harness.route(a.harness.resetTask)},
		{http.MethodPost, "/harness/tasks/:id/start", "harness", protectedRoute, a.harness.route(a.harness.startTask)},
		{http.MethodPost, "/harness/tasks/:id/questions", "harness", protectedRoute, a.harness.route(a.harness.setTaskQuestions)},
		{http.MethodPost, "/harness/scout/poll", "harness", protectedRoute, a.harness.route(a.harness.pollScouts)},
		{http.MethodPost, "/harness/queue/clear", "harness", protectedRoute, a.harness.route(a.harness.clearQueue)},
		{http.MethodPost, "/harness/approvals/:id/decide", "harness", protectedRoute, a.harness.route(a.harness.decide)},
		{http.MethodPost, "/harness/roles/:role/pause", "harness", protectedRoute, a.harness.route(a.harness.pauseRole)},
		{http.MethodPost, "/harness/roles/:role/resume", "harness", protectedRoute, a.harness.route(a.harness.resumeRole)},
		{http.MethodGet, "/harness/cost", "harness", protectedRoute, a.harness.route(a.harness.cost)},
		{http.MethodGet, "/harness/runs/:id/changes", "harness", protectedRoute, a.harness.route(a.harness.runChanges)},
		{http.MethodGet, "/harness/runs/:id/plan", "harness", protectedRoute, a.harness.route(a.harness.runPlan)},
		{http.MethodGet, "/harness/runs/:id/diff", "harness", protectedRoute, a.harness.route(a.harness.runFileDiff)},
		{http.MethodGet, "/harness/runs/:id/tree", "harness", protectedRoute, a.harness.route(a.harness.runTree)},
		{http.MethodGet, "/harness/runs/:id/file", "harness", protectedRoute, a.harness.route(a.harness.runFile)},
		{http.MethodPost, "/harness/runs/:id/cancel", "harness", protectedRoute, a.harness.route(a.harness.cancelRun)},
		{http.MethodPost, "/harness/runs/:id/review-session", "harness", protectedRoute, a.harness.route(a.harness.reviewSession)},

		{http.MethodGet, "/chat/sessions", "chat", protectedRoute, a.chat.route(a.chat.list)},
		{http.MethodPost, "/chat/sessions", "chat", protectedRoute, a.chat.route(a.chat.create)},
		{http.MethodGet, "/chat/sessions/:id", "chat", protectedRoute, a.chat.route(a.chat.get)},
		{http.MethodPatch, "/chat/sessions/:id", "chat", protectedRoute, a.chat.route(a.chat.change)},
		{http.MethodDelete, "/chat/sessions/:id", "chat", protectedRoute, a.chat.route(a.chat.delete)},
		{http.MethodPost, "/chat/sessions/:id/messages", "chat", protectedRoute, a.chat.route(a.chat.send)},
		{http.MethodPost, "/chat/sessions/:id/stop", "chat", protectedRoute, a.chat.route(a.chat.stop)},
		{http.MethodPost, "/chat/sessions/:id/questions/:question", "chat", protectedRoute, a.chat.route(a.chat.answer)},
		{http.MethodPut, "/chat/sessions/:id/level", "chat", protectedRoute, a.chat.route(a.chat.setLevel)},
		{http.MethodPost, "/chat/sessions/:id/terminal", "chat", protectedRoute, a.chat.route(a.chat.openTerminal)},
		{http.MethodGet, "/chat/sessions/:id/turns", "chat", protectedRoute, a.chat.route(a.chat.turns)},
		{http.MethodGet, "/chat/sessions/:id/events", "chat", protectedRoute, a.chat.route(a.chat.events)},
		{http.MethodGet, "/chat/sessions/:id/timeline", "chat", protectedRoute, a.chat.route(a.chat.timeline)},
		{http.MethodPost, "/chat/sessions/:id/tasks", "chat", protectedRoute, a.chat.route(a.chat.recordTask)},
		{http.MethodGet, "/chat/sessions/:id/notes", "chat", protectedRoute, a.chat.route(a.chat.notes)},
		{http.MethodPut, "/chat/sessions/:id/notes", "chat", protectedRoute, a.chat.route(a.chat.setNotes)},
		{http.MethodGet, "/chat/tasks/:taskId", "chat", protectedRoute, a.chat.route(a.chat.taskChat)},
		{http.MethodGet, "/chat/claude-sessions", "chat", protectedRoute, a.chat.route(a.chat.claudeSessions)},
		{http.MethodGet, "/chat/claude-sessions/:id/turns", "chat", protectedRoute, a.chat.route(a.chat.claudeSessionTurns)},
		{http.MethodPost, "/chat/tools/call", "chat-tools", protectedRoute, a.chat.route(a.chat.callTool)},

		{http.MethodGet, "/remote/access", "remote", protectedRoute, ginHTTPHandler(a.remote.access)},
		{http.MethodPost, "/remote/pairings", "remote", protectedRoute, ginHTTPHandler(a.remote.createPairing)},
		{http.MethodGet, "/remote/sessions", "remote", protectedRoute, ginHTTPHandler(a.remote.sessions)},
		{http.MethodDelete, "/remote/sessions/:id", "remote", protectedRoute, ginHTTPHandler(a.remote.endSession)},
		{http.MethodDelete, "/remote/sessions", "remote", protectedRoute, ginHTTPHandler(a.remote.endSessions)},
		{http.MethodDelete, "/remote/attempts", "remote", protectedRoute, ginHTTPHandler(a.remote.clearAttempts)},
		{http.MethodPost, "/remote/pair", "remote", protectedRoute, ginHTTPHandler(a.remote.pair)},
		{http.MethodPost, "/remote/session/end", "remote", protectedRoute, ginHTTPHandler(a.remote.endOwnSession)},
	}
}

func guardedHTTPHandler(available bool, message string, handler http.HandlerFunc) gin.HandlerFunc {
	if available {
		return ginHTTPHandler(handler)
	}
	return ginHTTPHandler(func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusServiceUnavailable, message)
	})
}

func (a *workspaceController) route(handler http.HandlerFunc) gin.HandlerFunc {
	return guardedHTTPHandler(a.workspaces != nil, "workspace service is unavailable", handler)
}

func (a *workspaceController) filesRoute(handler http.HandlerFunc) gin.HandlerFunc {
	return guardedHTTPHandler(a.files != nil, "workspace files are unavailable", handler)
}

func (a *workspaceController) searchRoute(handler http.HandlerFunc) gin.HandlerFunc {
	return guardedHTTPHandler(a.contentSearch != nil, "workspace content search is unavailable", handler)
}

func (a *workspaceController) healthRoute(handler http.HandlerFunc) gin.HandlerFunc {
	return guardedHTTPHandler(a.health != nil, "workspace health is unavailable", handler)
}

func (a *workspaceController) workstreamRoute(handler http.HandlerFunc) gin.HandlerFunc {
	return guardedHTTPHandler(a.workstream != nil, "workstream service is unavailable", handler)
}

func (a *itemController) route(handler http.HandlerFunc) gin.HandlerFunc {
	return guardedHTTPHandler(a.items != nil, "item service is unavailable", handler)
}

func (a *itemController) searchRoute(handler http.HandlerFunc) gin.HandlerFunc {
	return guardedHTTPHandler(a.contentSearch != nil, "item content search is unavailable", handler)
}

func (a *gitController) route(handler http.HandlerFunc) gin.HandlerFunc {
	return guardedHTTPHandler(a.gitOps != nil, "Git service is unavailable", handler)
}

func (a *authController) route(handler http.HandlerFunc) gin.HandlerFunc {
	return guardedHTTPHandler(a.available, "sign-in is unavailable", handler)
}

func (a *hostedController) route(handler http.HandlerFunc) gin.HandlerFunc {
	return guardedHTTPHandler(a != nil && a.manager != nil && a.workspaces != nil, "hosted workspaces are unavailable", handler)
}

func (a *stateController) route(handler http.HandlerFunc) gin.HandlerFunc {
	return guardedHTTPHandler(a.workspaces != nil, "workspace state is unavailable", handler)
}
