---
slug: platform-cloud-runtime-reference
title: Shared Server Reference
pageType: REFERENCE
topics: shared server, authentication, capabilities, hosted workspace, authorization, security
summary: Reference for the three settings that describe a server, the shared server people sign in to, capabilities by role and hosted workspaces.
sourceRef: |
  PM-032 (plan retired) | Cloud runtime
  PM-032 (plan retired) | Deployment
  KS-001 (plan retired) | Headless profile
  KS-003 (plan retired) | Cloud is headless
  KS-004 (plan retired) | Plans on every branch
  KS-007 (plan retired) | Preset check
  KS-008 (plan retired) | Provider profiles
  KS-009 | The mode becomes three settings
  KS-009 | A shared server keeps its limits
  KS-009 | A route names its capability
lastVerified: 2026-12-15
---

## Server Settings
<!-- chunkId: platform-cloud-runtime-reference-cloud-model -->
<!-- keywords: shared server, kode_stream_auth_mode, kode_stream_disable, sqlite, postgres, hosted workspace, workspaces file -->

Three settings describe a server. `KODE_STREAM_AUTH_MODE` says whether people sign in. `KODE_STREAM_DISABLE` turns capabilities off. `KODE_STREAM_WORKSPACES_FILE` declares hosted workspaces. A server with `KODE_STREAM_AUTH_MODE=oauth2_proxy` is a shared server. It clones the workspaces its workspaces file declares, runs the harness in them and serves a board where people read and decide. It stores workspace metadata, derived indexes, harness runs, audit events and settings in SQLite in its data directory, or in Postgres when `KODE_STREAM_DATABASE_URL` is set.

| Server                      | Users                     | Storage                       | Workspaces                                                   | People can                                   |
|-----------------------------|---------------------------|-------------------------------|--------------------------------------------------------------|----------------------------------------------|
| A server nobody signs in to | Anyone who reaches it     | `datadir`, SQLite or Postgres | Registered in the browser, and hosted from a workspaces file | Everything on, minus `KODE_STREAM_DISABLE`   |
| A shared server             | Many, through OAuth2Proxy | SQLite or Postgres            | Hosted, from the workspaces file                             | Read, run the harness, administer (`system`) |

[live] `KODE_STREAM_AUTH_MODE` takes `none`, the default, or `oauth2_proxy`. Any other value, `app_oidc` included, fails start. Evidence: `internal/system/runtime_config.go:161`, `internal/system/runtime_config.go:164`.

[live] `KODE_STREAM_DISABLE` takes a comma list of `terminal`, `ai`, `git`, `write`, `host`, `verification`, `workspace_registration` and `harness`. `read` and `system` cannot be disabled. An unknown name fails start. Evidence: `internal/system/runtime_config.go:58`, `internal/system/runtime_config.go:202`.

[live] A set `KODE_STREAM_MODE` fails start, and the error names the three settings. A set `KODE_STREAM_CLOUD_PROFILE` also fails start. Evidence: `internal/system/runtime_config.go:154`, `internal/system/runtime_config.go:157`.

[live] The bind address defaults to `127.0.0.1` on every server. A container or a shared server sets `KODE_STREAM_BIND_ADDR=0.0.0.0`. Evidence: `internal/system/runtime_config.go:173`, `deploy/docker/image/kode-stream/Dockerfile:45`.

[live] A shared server's start needs `KODE_STREAM_PUBLIC_URL`, `KODE_STREAM_COOKIE_SECRET`, `KODE_STREAM_TRUSTED_PROXY_CIDRS`, `KODE_STREAM_PROXY_SIGNATURE_KEY`, `KODE_STREAM_ADMIN_USERS` and `KODE_STREAM_WORKSPACES_FILE`, and fails naming each one missing. Its storage defaults to `database` on SQLite, or on Postgres when `KODE_STREAM_DATABASE_URL` is set. `datadir` fails its start. Evidence: `internal/system/runtime_config.go:212`, `internal/system/runtime_config.go:249`, `internal/storage/storage.go:133`, `internal/storage/storage.go:145`, `internal/storage/storage.go:150`.

[live] A shared server's start also fails on an engine credential variable in the server's own environment, and on a hosted workspace's role without an available provider profile. Evidence: `internal/server/profiles.go:21`, `internal/server/server.go:246`.

[live] The image sets `KODE_STREAM_AUTH_MODE=oauth2_proxy`, so a bare image starts as a shared server and needs its sign-in settings. `KODE_STREAM_AUTH_MODE=none` runs it without sign-in. Evidence: `deploy/docker/image/kode-stream/Dockerfile:43`.

## Authentication Boundary
<!-- chunkId: platform-cloud-runtime-reference-authentication-boundary -->
<!-- keywords: oauth2 proxy, trusted cidr, identity headers, signature, admin users -->

[live] A shared server requires trusted proxy CIDRs that are not catch-all. Evidence: `internal/system/runtime_config.go:231`, `internal/server/api/cloud_auth.go:152`.

[live] A shared server's start needs `KODE_STREAM_PROXY_SIGNATURE_KEY` as `sha256:<key>` with a key of 32 characters or more. An identity counts only on a request from a trusted proxy network that carries OAuth2 Proxy's `GAP-Signature` made with that key. Evidence: `internal/system/runtime_config.go:238`, `internal/server/api/cloud_auth.go:121`, `internal/server/api/proxy_signature.go:28`.

[live] The identity is `X-Forwarded-User` and `X-Forwarded-Email`, the two headers the proxy sets and signs. No header names a role: `KODE_STREAM_ADMIN_USERS` lists the admins, `KODE_STREAM_EDITOR_USERS` lists the editors, and every other signed-in person is a viewer. Evidence: `internal/server/api/cloud_auth.go:120`, `internal/server/api/cloud_auth.go:135`.

[live] On a shared server a protected route without a session answers 401. Where nobody signs in, the route skips the session and the person is an admin. Evidence: `internal/server/api/cloud_auth.go:39`, `internal/server/api/cloud_auth.go:42`.

The chat bot's routes under `/api/harness/bot/` take the bearer token `KODE_STREAM_HARNESS_BOT_TOKEN` instead.

## Child Processes
<!-- chunkId: platform-cloud-runtime-reference-child-processes -->
<!-- keywords: sealed environment, child process, git token, proc environ, verification command -->

[live] A shared server hides its memory from other processes of its user, then moves every variable a build does not need out of its environment. A child process inherits no `KODE_STREAM_*` setting and no credential. `KODE_STREAM_CHILD_ENV` names more variables to leave. Evidence: `internal/server/server.go:97`, `internal/common/environ/environ.go:58`, `internal/system/process_linux.go:9`.

[live] An engine's process receives the variables of its run's profile and of no other. [[platform-harness]] owns the provider profile rules. Evidence: `internal/harness/work_execute.go:112`.

[live] Only `git fetch` and `git push` receive the Git token, the credential helper answers the remote's host alone, and the server's Git runs no hook from a checkout's configuration. Evidence: `internal/git/git_worktree.go:39`, `internal/git/git_worktree.go:31`, `internal/workspace/hosted/sync.go:185`.

[live] A commit never takes a protected path, and what a verification command writes outside the workspace's scope is reverted first. Evidence: `internal/harness/build.go:19`, `internal/harness/build.go:83`.

Every child still runs as the server's user in the server's container. It reads every workspace's files, an engine holds its profile's credential, and a rewritten Git configuration can misdirect a later push. `deploy/headless-harness.md` lists what remains.

## Capabilities
<!-- chunkId: platform-cloud-runtime-reference-capabilities -->
<!-- keywords: role, capabilities, viewer, editor, admin, kode_stream_disable, route policy -->

[live] One function resolves capabilities on every server: every capability on, minus a shared server's fixed set, minus `KODE_STREAM_DISABLE`, then the person's role. `KODE_STREAM_DISABLE` never turns on a capability of the fixed set. Where nobody signs in, everyone is an admin. Evidence: `internal/system/runtime_config.go:96`, `internal/system/runtime_config.go:106`.

[live] A shared server turns off terminal, AI session, Git, write, host, verification and workspace registration for every role. Evidence: `internal/system/runtime_config.go:47`.

[live] A viewer reads only. An editor gets every capability but `system`. An admin gets every capability. Evidence: `internal/system/runtime_config.go:138`.

| Role   | On a shared server          | Where nobody signs in                         |
|--------|-----------------------------|-----------------------------------------------|
| viewer | `read`                      | No viewer: everyone is an admin               |
| editor | `read`, `harness`           | No editor: everyone is an admin               |
| admin  | `read`, `harness`, `system` | Every capability, minus `KODE_STREAM_DISABLE` |

[live] The route policy is the only gate, on every server, with and without sign-in. Each protected route declares one capability. A route whose capability is off for the person answers 403 "<capability> is off for you on this server". Evidence: `internal/server/api/gin_routes.go:77`, `internal/server/api/cloud_auth.go:50`.

[live] The host routes (`select-directory`, `select-file`, `open-path` and `PUT /system/config-paths`) need `host`. Adding, importing and removing a workspace need `workspace_registration`. Evidence: `internal/server/api/gin_routes.go:57`, `internal/server/api/gin_routes.go:67`.

[live] `read` covers a person's own saved filters and recent items, which are stored per user. A viewer saves and deletes their own, and never another person's. Evidence: `internal/server/api/gin_routes.go:109`, `internal/navigation/navigation_controller.go:27`.

[live] `/api/state` reports the signed-in person, their role and their capabilities, and no mode. The UI hides the controls a capability turns off. Evidence: `internal/server/api/transport_controller.go:50`, `internal/server/api/transport_controller.go:58`.

## Hosted Workspaces
<!-- chunkId: platform-cloud-runtime-reference-hosted-workspaces -->
<!-- keywords: kode_stream_workspaces_file, hosted, clone, registry -->

[live] Any server with `KODE_STREAM_WORKSPACES_FILE` reads it at start and clones each declared workspace into its data directory. A server without sign-in clones them beside the workspaces people register in the browser. Each hosted workspace has access mode `hosted`. Evidence: `internal/server/server.go:233`, `internal/workspace/hosted/sync.go:101`.

[live] A hosted workspace's `folders` are its sources, `plans` when the file names none. Each folder may set `planBranches`, by default `harness/*` and `feature/*`. **Refresh** fetches `origin`, so the board shows plans on `origin/feature/*` as soon as they are pushed. Configure workspace shows the sources and the declared harness settings read only. Evidence: `internal/workspace/hosted/file.go:110`, `internal/workstream/workstream_service.go:99`.

[live] The workspaces file also declares a workspace's `jira` connection and its `knowledge` setting. The server writes both to the registry at each start, so the file is their only source. The connection names the token's environment variable, and a `jira` harness source polls nothing without it. Evidence: `internal/workspace/hosted/file.go:39`, `internal/workspace/hosted/sync.go:94`, `internal/harness/adapters/scout/jira/jira.go:42`.

[live] `kode-stream workspaces check <file>` applies the server's rules to a workspaces file without starting the server. It also refuses a file with no workspace and a `jira` source without a `jira` connection, and prints what each workspace declares. Evidence: `cmd/kode-stream/main.go:52`, `internal/workspace/hosted/check.go:12`.

[live] Every person sees every workspace, hosted or registered. Nobody registers a workspace from the browser on a shared server, because `workspace_registration` is off there. Evidence: `internal/server/api/workspace_controller.go:80`, `internal/system/runtime_config.go:54`.

[live] A hosted workspace takes what a shared server takes, on every server: no terminal, AI session, Git, write, host, verification or registration action. A route on a hosted workspace whose capability it does not take answers 403 "a hosted workspace takes no <capability> action". Evidence: `internal/system/runtime_config.go:121`, `internal/server/api/cloud_auth.go:55`.

[live] A route that names its workspace in the body is refused where the workspace is resolved. Creating an item in a hosted workspace answers 403, and so does registering or moving a workspace into a hosted checkout or around one. Evidence: `internal/item/item_service.go:292`, `internal/workspace/registry/registry.go:375`, `internal/server/api/response_helpers.go:54`.

[[platform-harness]] explains how the harness runs there. `deploy/headless-harness.md` is the operator procedure.

## Not supported
<!-- chunkId: platform-cloud-runtime-reference-not-supported -->
<!-- keywords: app oidc, hosted terminal, browser registration, provider write -->

[live] App-owned OIDC. On a shared server: a terminal or AI session, Git and file writes from the browser, and browser registration of a workspace. `hosted` is the only access mode of a declared workspace: no workspace is served by an agent on a person's machine or read through a Git provider's API. Evidence: `internal/system/runtime_config.go:164`, `internal/system/runtime_config.go:47`, `internal/common/models/workspace.go:133`.

## Known conflicts
<!-- chunkId: platform-cloud-runtime-reference-known-conflicts -->
<!-- keywords: source disagreement, open conflict, unresolved claim -->

None recorded.

## Related pages

See [[platform-storage-reference]].
