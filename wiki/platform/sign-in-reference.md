---
slug: platform-sign-in-reference
title: Sign-In Reference
pageType: REFERENCE
topics: sign-in, authentication, capabilities, hosted workspace, authorization, security
summary: Reference for the four settings that describe a server, the server with sign-in, capabilities by role and hosted workspaces.
sourceRef: |
  PM-032 (plan retired) | Cloud runtime
  PM-032 (plan retired) | Deployment
  KS-001 (plan retired) | Headless profile
  KS-003 (plan retired) | Cloud is headless
  KS-004 (plan retired) | Plans on every branch
  KS-007 (plan retired) | Preset check
  KS-008 (plan retired) | Provider profiles
  KS-009 | The mode becomes three settings
  KS-009 | A server with sign-in keeps its limits
  KS-009 | A route names its capability
  KS-009 | The workspaces file works as it does now
  KS-009 | Non-Goals
  KS-011 (plan retired) | The capability
  KS-012 (plan retired) | The image holds the engines it names
  KS-014 (plan retired) | A chat may edit where a terminal may start
lastVerified: 2026-12-26
---

## Server Settings
<!-- chunkId: platform-sign-in-reference-servers -->
<!-- keywords: sign-in, ks_auth_mode, ks_disable, ks_workspaces_file, bind address -->

Four settings describe a server. `KS_AUTH_MODE` says whether people sign in. `KS_DISABLE` turns capabilities off. `KS_WORKSPACES_FILE` declares hosted workspaces. `KS_ALLOWED_REMOTES` lists the remotes an admin may add as hosted workspaces. A server with `KS_AUTH_MODE=oauth2_proxy` is a server with sign-in. It clones the workspaces its workspaces file declares, runs the harness in them and serves a board where people read and decide. It stores workspace metadata, derived indexes, harness runs, audit events and settings in its store, one SQLite file in its data directory.

| Server                   | Users                     | Workspaces                                                   | People can                                   |
|--------------------------|---------------------------|--------------------------------------------------------------|----------------------------------------------|
| A server without sign-in | Anyone who reaches it     | Registered in the browser, and hosted from a workspaces file | Everything on, minus `KS_DISABLE`            |
| A server with sign-in    | Many, through OAuth2Proxy | Hosted, from the workspaces file                             | Read, run the harness, administer (`system`) |

[live] `KS_AUTH_MODE` takes `none`, the default, or `oauth2_proxy`. Any other value, `app_oidc` included, fails start. Evidence: `internal/system/runtime_config.go:171`, `internal/system/runtime_config.go:174`.

[live] `KS_DISABLE` takes a comma list of `terminal`, `ai`, `git`, `write`, `host`, `verification`, `workspace_registration`, `harness` and `chat`. `read` and `system` cannot be disabled. An unknown name fails start. Evidence: `internal/system/runtime_config.go:62`, `internal/system/runtime_config.go:224`.

[live] The bind address defaults to `127.0.0.1` on every server. A container or a server with sign-in sets `KS_BIND_ADDR=0.0.0.0`. Evidence: `internal/system/runtime_config.go:191`, `deploy/docker/image/kode-stream/Dockerfile:57`.

[live] At start, a server with sign-in needs `KS_PUBLIC_URL`, `KS_COOKIE_SECRET`, `KS_TRUSTED_PROXY_CIDRS`, `KS_PROXY_SIGNATURE_KEY`, `KS_ADMIN_USERS` and `KS_WORKSPACES_FILE`, and fails naming each one missing. Evidence: `internal/system/runtime_config.go:297`, `internal/system/runtime_config.go:335`.

[live] At start, a server with sign-in also fails on an engine credential variable in the server's own environment, and on a hosted workspace's role without an available provider profile. Evidence: `internal/server/profiles.go:21`, `internal/server/server.go:308`.

[live] The image sets `KS_AUTH_MODE=oauth2_proxy`, so a bare image starts as a server with sign-in and needs its sign-in settings. `KS_AUTH_MODE=none` runs it without sign-in. Evidence: `deploy/docker/image/kode-stream/Dockerfile:55`.

[live] The image also sets `KS_ENGINES`, the engines whose CLI it holds. An operator does not set it. An unknown engine in it fails start, and so does a hosted workspace's role on an engine it does not name. Evidence: `deploy/docker/image/kode-stream/Dockerfile:54`, `internal/system/runtime_config.go:181`, `internal/server/server.go:304`. See [[platform-application-reference]].

## Authentication Boundary
<!-- chunkId: platform-sign-in-reference-authentication-boundary -->
<!-- keywords: oauth2 proxy, trusted cidr, identity headers, signature, admin users -->

[live] A server with sign-in requires trusted proxy CIDRs that are not catch-all. Evidence: `internal/system/runtime_config.go:316`, `internal/server/api/auth.go:166`.

[live] At start, a server with sign-in needs `KS_PROXY_SIGNATURE_KEY` as `sha256:<key>` with a key of 32 characters or more. An identity counts only on a request from a trusted proxy network that carries OAuth2 Proxy's `GAP-Signature` made with that key. Evidence: `internal/system/runtime_config.go:323`, `internal/server/api/auth.go:135`, `internal/server/api/proxy_signature.go:28`.

[live] The identity is `X-Forwarded-User` and `X-Forwarded-Email`, the two headers the proxy sets and signs. No header names a role: `KS_ADMIN_USERS` lists the admins, `KS_EDITOR_USERS` lists the editors, and every other signed-in person is a viewer. Evidence: `internal/server/api/auth.go:134`, `internal/server/api/auth.go:149`.

[live] On a server with sign-in a protected route without a session answers 401. Where nobody signs in, the route skips the session and the person is an admin. Evidence: `internal/server/api/auth.go:41`, `internal/server/api/auth.go:44`.

The chat bot's routes under `/api/harness/bot/` take the bearer token `KS_HARNESS_BOT_TOKEN` instead.

## Child Processes
<!-- chunkId: platform-sign-in-reference-child-processes -->
<!-- keywords: sealed environment, child process, git token, proc environ, verification command -->

[live] A server with sign-in hides its memory from other processes of its user, then moves every variable a build does not need out of its environment. A child process inherits no `KS_*` setting and no credential. `KS_CHILD_ENV` names more variables to leave. Evidence: `internal/server/server.go:113`, `internal/common/environ/environ.go:61`, `internal/system/process_linux.go:9`.

[live] An engine's process receives the variables of its run's profile and of no other. [[platform-harness]] owns the provider profile rules. Evidence: `internal/harness/work_execute.go:112`.

[live] Only `git fetch` and `git push` receive the Git token, it goes to the remote's host alone, and the server's Git runs no hook from a checkout's configuration. A credential helper answers for GitHub and Bitbucket Cloud. Bitbucket Data Center refuses that helper's user, so its token travels as a bearer header that Git reads from its environment. Evidence: `internal/git/git_worktree.go:38`, `internal/git/git_worktree.go:32`, `internal/workspace/hosted/sync.go:228`, `internal/common/environ/environ.go:103`.

[live] A commit never takes a protected path, and what a verification command writes outside the workspace's scope is reverted first. Evidence: `internal/harness/build.go:19`, `internal/harness/build.go:86`.

Every child still runs as the server's user in the server's container. It reads every workspace's files, an engine holds its profile's credential, and a rewritten Git configuration can misdirect a later push. `deploy/headless-harness.md` lists what remains.

## Capabilities
<!-- chunkId: platform-sign-in-reference-capabilities -->
<!-- keywords: capabilities, viewer, editor, admin, route policy -->

[live] One function resolves capabilities on every server: every capability on, minus the fixed set of a server with sign-in, minus `KS_DISABLE`, then the person's role. `KS_DISABLE` never turns on a capability of the fixed set. Where nobody signs in, everyone is an admin. Evidence: `internal/system/runtime_config.go:112`, `internal/system/runtime_config.go:122`.

[live] A server with sign-in turns off terminal, AI session, Git, write, host, verification, workspace registration and chat for every role. Evidence: `internal/system/runtime_config.go:50`.

[live] So a server with sign-in serves no chat: every route under `/api/chat` answers 403, reads included, and the left nav lists none. A chat runs on the Claude Code sign-in of whoever runs the server. Evidence: `internal/system/runtime_config.go:58`, `internal/server/api/gin_routes.go:204`. See [[workspace-chat]].

[live] A viewer reads only. An editor gets every capability but `system`. An admin gets every capability. Evidence: `internal/system/runtime_config.go:154`.

| Role   | On a server with sign-in    | Where nobody signs in                |
|--------|-----------------------------|--------------------------------------|
| viewer | `read`                      | No viewer: everyone is an admin      |
| editor | `read`, `harness`           | No editor: everyone is an admin      |
| admin  | `read`, `harness`, `system` | Every capability, minus `KS_DISABLE` |

[live] The route policy is the only gate, on every server, with and without sign-in. Each protected route declares one capability. Three chat routes declare two: the answer to a question and the terminal declare `chat` and `ai`, and the note of a started task declares `chat` and `harness`. A route whose capability is off for the person answers 403 "<capability> is off for you on this server". Evidence: `internal/server/api/gin_routes.go:165`, `internal/server/api/gin_routes.go:209`, `internal/server/api/auth.go:61`.

[live] The route that sets a chat's level declares `chat` alone. The chat service refuses a level above **Read only** without `ai`. Evidence: `internal/server/api/gin_routes.go:416`, `internal/chat/level.go:111`.

[live] The host routes (`select-directory`, `select-file`, `open-path` and `PUT /system/config-paths`) need `host`. Adding, importing and removing a workspace need `workspace_registration`. Evidence: `internal/server/api/gin_routes.go:144`, `internal/server/api/gin_routes.go:154`.

[live] `read` covers a person's own saved filters and recent items, which are stored per user. A viewer saves and deletes their own, and never another person's. Evidence: `internal/server/api/gin_routes.go:221`, `internal/navigation/navigation_controller.go:27`.

[live] `/api/state` reports the signed-in person, their role and their capabilities, and no mode. The UI hides the controls a capability turns off. Evidence: `internal/server/api/transport_controller.go:52`, `internal/server/api/transport_controller.go:60`.

## Hosted Workspaces
<!-- chunkId: platform-sign-in-reference-hosted-workspaces -->
<!-- keywords: hosted workspace, workspaces file, ks_allowed_remotes, add workspace, jira integration -->

[live] Any server with `KS_WORKSPACES_FILE` reads it at start and clones each declared workspace into its data directory. A server without sign-in clones them beside the workspaces people register in the browser. Each hosted workspace has access mode `hosted`. Evidence: `internal/server/server.go:294`, `internal/workspace/hosted/sync.go:112`.

[live] `KS_ALLOWED_REMOTES` lists the remotes an admin may add as hosted workspaces, beside the workspaces file. An entry is the HTTP or HTTPS URL of a host, an owner, a Bitbucket Data Center project or one repository, and it holds every repository below it at a whole path part. The server refuses any other remote, an entry it cannot parse stops start, and an empty list adds nothing. Evidence: `internal/workspace/hosted/allowed.go:30`, `internal/workspace/hosted/allowed.go:54`, `internal/server/server.go:294`.

[live] Only an admin adds or removes such a workspace: the three `/api/hosted-workspaces` routes declare `system`, with sign-in and without. The server answers 202 and clones in the background, and the list reports `cloning`, `ready` or `failed`. The workspace is hosted, follows the remote's default branch unless one is named, and is fetched again at each start from its record in the store. One whose remote left the list keeps its record and is not fetched. A removal deletes the record and the checkout, and the server refuses to remove a workspace the file declares. Evidence: `internal/server/api/gin_routes.go:180`, `internal/workspace/hosted/manager.go:91`, `internal/workspace/hosted/manager.go:141`, `internal/workspace/hosted/manager.go:212`.

[live] The workspaces file declares each Jira site once in `integrations.jira`, under an id: type, base URL, account and the token's variable. A workspace's `jira` names an integration and its own project, or holds a whole connection of its own. A workspace an admin adds may use an integration: the request names it (`jiraIntegration`) and a project key (`jiraProjectKey`), and the server takes every other field from the file. The route refuses a body with any other field, so a browser sets no Jira host and no token variable. The list shows each integration by its id and host, never its token variable. At each start an added workspace follows its integration, and has no Jira once the file declares that integration no more. Evidence: `internal/workspace/hosted/file.go:35`, `internal/workspace/hosted/file.go:134`, `internal/workspace/hosted/jira.go:54`, `internal/server/api/hosted_controller.go:35`, `internal/workspace/hosted/manager.go:109`.

[live] A hosted workspace's `folders` are its sources, `plans` when the file names none. Each folder may set `planBranches`, by default `harness/*` and `feature/*`. **Refresh** fetches `origin`, so the board shows plans on `origin/feature/*` as soon as they are pushed. Configure workspace shows the sources and the declared harness settings read only. Evidence: `internal/workspace/hosted/file.go:171`, `internal/workstream/workstream_service.go:98`.

[live] The workspaces file also declares a workspace's `jira` connection and its `knowledge` setting. The server writes both to the registry at each start, so the file is their only source. The connection names the token's environment variable, and a `jira` harness source polls nothing without it. Evidence: `internal/workspace/hosted/file.go:60`, `internal/workspace/hosted/sync.go:105`, `internal/harness/adapters/scout/jira/jira.go:39`.

[live] `kode-stream workspaces check <file>` applies the server's rules to a workspaces file without starting the server. It also refuses a file with no workspace and a `jira` source without a `jira` connection, and prints what each workspace declares. Evidence: `cmd/kode-stream/main.go:53`, `internal/workspace/hosted/check.go:12`.

[live] Every person sees every workspace, hosted or registered. Nobody registers a workspace from the browser on a server with sign-in, because `workspace_registration` is off there. Evidence: `internal/server/api/workspace_controller.go:81`, `internal/system/runtime_config.go:57`.

[live] A hosted workspace takes what a server with sign-in takes, on every server: no terminal, AI session, chat, Git, write, host, verification or registration action. A route on a hosted workspace whose capability it does not take answers 403 "a hosted workspace takes no <capability> action". Evidence: `internal/system/runtime_config.go:137`, `internal/server/api/auth.go:69`.

[live] A route that names its workspace in the body is refused where the workspace is resolved. Creating an item in a hosted workspace or linking a chat to one answers 403, and so does registering or moving a workspace into a hosted checkout or around one. Evidence: `internal/item/item_service.go:257`, `internal/chat/link.go:120`, `internal/workspace/registry/registry.go:45`, `internal/server/api/response_helpers.go:54`.

[[platform-harness]] explains how the harness runs there. `deploy/headless-harness.md` is the operator procedure.

## Not supported
<!-- chunkId: platform-sign-in-reference-not-supported -->
<!-- keywords: app oidc, hosted terminal, browser registration, provider write -->

[live] App-owned OIDC. On a server with sign-in: a terminal or AI session, a chat, Git and file writes from the browser, and browser registration of a workspace. `hosted` is the only access mode of a declared workspace: no workspace is served by an agent on a person's machine or read through a Git provider's API. Evidence: `internal/system/runtime_config.go:174`, `internal/system/runtime_config.go:50`, `internal/common/models/workspace.go:133`.

[live] A runtime mode. The server reads no `KODE_STREAM_MODE` and no profile variable of a mode, and ignores both as it ignores any variable it does not read. Evidence: `internal/system/runtime_config.go:169`.

[live] An export of a whole workspaces file from a server's registry. The server exports one workspace's settings file, and `kode-stream workspaces` only checks a workspaces file. Evidence: `internal/server/api/gin_routes.go:375`, `cmd/kode-stream/main.go:78`.

## Known conflicts
<!-- chunkId: platform-sign-in-reference-known-conflicts -->
<!-- keywords: local mode, cloud mode, kode_stream_mode, workspaces file refused -->

- "A server runs in Local mode or Cloud mode." No mode exists, since KS-009. `KS_AUTH_MODE`, `KS_DISABLE` and `KS_WORKSPACES_FILE` each change one thing, and `KS_ALLOWED_REMOTES` adds the remotes an admin may host. Evidence: `internal/system/runtime_config.go:169`.
- "A workspaces file fails start on a server without sign-in." Every server accepts one, since KS-009. A server without sign-in clones its workspaces beside the ones registered in the browser. Evidence: `internal/server/server.go:294`.
- "`KS_DISABLE` can turn a capability on for a server with sign-in." It only turns capabilities off. The fixed set of a server with sign-in stays off. Evidence: `internal/system/runtime_config.go:117`.
- "A second gate refuses a changing request by its path." The route policy is the only gate, since KS-009. Evidence: `internal/server/api/gin_routes.go:165`.

## Related pages

See [[platform-storage-reference]] and [[workspace-chat-reference]].
