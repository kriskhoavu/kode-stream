---
slug: platform-cloud-runtime-reference
title: Cloud Runtime Reference
pageType: REFERENCE
topics: cloud, authentication, headless, hosted workspace, authorization, security
summary: Reference for Cloud mode, the headless server - its start requirements, authentication, role capabilities and hosted workspaces.
sourceRef: |
  PM-032 (plan retired) | Cloud runtime
  PM-032 (plan retired) | Deployment
  KS-001 (plan retired) | Headless profile
  KS-003 (plan retired) | Cloud is headless
  KS-004 (plan retired) | Plans on every branch
  KS-007 (plan retired) | Preset check
  KS-008 (plan retired) | Provider profiles
lastVerified: 2026-12-15
---

## Cloud Model
<!-- chunkId: platform-cloud-runtime-reference-cloud-model -->
<!-- keywords: headless server, sqlite, postgres, hosted workspace, workspaces file -->

Cloud mode is the headless server. It clones the workspaces its workspaces file declares, runs the harness in them and serves a board where people read and decide. It stores workspace metadata, derived indexes, harness runs, audit events and settings in SQLite in its data directory, or in Postgres when `KODE_STREAM_DATABASE_URL` is set.

| Mode  | Users                     | Storage             | Workspaces                       | People can                                   |
|-------|---------------------------|---------------------|----------------------------------|----------------------------------------------|
| Local | One, no sign-in           | `datadir` or SQLite | Paths on the machine             | Everything                                   |
| Cloud | Many, through OAuth2Proxy | SQLite or Postgres  | Hosted, from the workspaces file | Read, run the harness, administer (`system`) |

[live] Cloud start needs `KODE_STREAM_PUBLIC_URL`, `KODE_STREAM_COOKIE_SECRET`, `KODE_STREAM_TRUSTED_PROXY_CIDRS`, `KODE_STREAM_PROXY_SIGNATURE_KEY`, `KODE_STREAM_ADMIN_USERS` and `KODE_STREAM_WORKSPACES_FILE`, and fails naming each one missing. The auth mode defaults to `oauth2_proxy`, and storage to `database` on SQLite, or on Postgres when `KODE_STREAM_DATABASE_URL` is set. Evidence: `internal/system/runtime_config.go:117`, `internal/system/runtime_config.go:105`, `internal/storage/storage.go:133`, `internal/storage/storage.go:151`.

[live] Start also fails on a set `KODE_STREAM_CLOUD_PROFILE`, on `KODE_STREAM_WORKSPACES_FILE` without Cloud mode, on an engine credential variable in the server's own environment, and on a hosted workspace's role without an available provider profile. Evidence: `internal/system/runtime_config.go:76`, `internal/system/runtime_config.go:99`, `internal/server/profiles.go:21`, `internal/server/server.go:243`.

## Authentication Boundary
<!-- chunkId: platform-cloud-runtime-reference-authentication-boundary -->
<!-- keywords: oauth2 proxy, trusted cidr, identity headers, signature, admin users -->

[live] Cloud mode accepts only `KODE_STREAM_AUTH_MODE=oauth2_proxy`, requires trusted proxy CIDRs that are not catch-all, and rejects `app_oidc` at startup. Evidence: `internal/system/runtime_config.go:133`, `internal/system/runtime_config.go:143`, `internal/server/api/cloud_auth.go:132`.

[live] Cloud start needs `KODE_STREAM_PROXY_SIGNATURE_KEY` as `sha256:<key>` with a key of 32 characters or more. An identity counts only on a request from a trusted proxy network that carries OAuth2 Proxy's `GAP-Signature` made with that key. Evidence: `internal/system/runtime_config.go:138`, `internal/server/api/cloud_auth.go:100`, `internal/server/api/proxy_signature.go:28`.

[live] The identity is `X-Forwarded-User` and `X-Forwarded-Email`, the two headers the proxy sets and signs. No header names a role: `KODE_STREAM_ADMIN_USERS` lists the admins, `KODE_STREAM_EDITOR_USERS` lists the editors, and every other signed-in person is a viewer. Evidence: `internal/server/api/cloud_auth.go:100`.

The role maps to route capabilities. The chat bot's routes under `/api/harness/bot/` take the bearer token `KODE_STREAM_HARNESS_BOT_TOKEN` instead.

## Child Processes
<!-- chunkId: platform-cloud-runtime-reference-child-processes -->
<!-- keywords: sealed environment, child process, git token, proc environ, verification command -->

[live] A Cloud server hides its memory from other processes of its user, then moves every variable a build does not need out of its environment. A child process inherits no `KODE_STREAM_*` setting and no credential. `KODE_STREAM_CHILD_ENV` names more variables to leave. Evidence: `internal/server/server.go:100`, `internal/common/environ/environ.go:58`, `internal/system/process_linux.go:9`.

[live] An engine's process receives the variables of its run's profile and of no other. [[platform-harness]] owns the provider profile rules. Evidence: `internal/harness/work_execute.go:112`.

[live] Only `git fetch` and `git push` receive the Git token, the credential helper answers the remote's host alone, and the server's Git runs no hook from a checkout's configuration. Evidence: `internal/git/git_worktree.go:39`, `internal/git/git_worktree.go:31`, `internal/workspace/hosted/sync.go:185`.

[live] A commit never takes a protected path, and what a verification command writes outside the workspace's scope is reverted first. Evidence: `internal/harness/build.go:19`, `internal/harness/build.go:83`.

Every child still runs as the server's user in the server's container. It reads every workspace's files, an engine holds its profile's credential, and a rewritten Git configuration can misdirect a later push. `deploy/headless-harness.md` lists what remains.

## Capabilities
<!-- chunkId: platform-cloud-runtime-reference-capabilities -->
<!-- keywords: role, capabilities, viewer, editor, admin -->

[live] Every Cloud role reads. Editors and admins run the harness. Admins hold `system`. Evidence: `internal/server/api/cloud_auth.go:230`.

| Role   | Capabilities                |
|--------|-----------------------------|
| viewer | `read`                      |
| editor | `read`, `harness`           |
| admin  | `read`, `harness`, `system` |

[live] `read` covers a person's own saved filters and recent items, which are stored per user. A viewer saves and deletes their own, and never another person's. Evidence: `internal/server/api/gin_routes.go:81`, `internal/navigation/navigation_controller.go:27`.

Every other capability is off for every role: terminal, AI session, Git, write, runtime, verification and workspace registration. Their routes answer 403. A changing request to a workspace execution route outside `/api/harness/` answers 503 even when the role passes. `/api/state` reports the mode and the capabilities, and the UI hides the controls they turn off. Evidence: `internal/server/api/cloud_auth.go:56`, `internal/server/api/cloud_auth.go:243`.

## Hosted Workspaces
<!-- chunkId: platform-cloud-runtime-reference-hosted-workspaces -->
<!-- keywords: kode_stream_workspaces_file, hosted, clone, registry -->

[live] The server reads `KODE_STREAM_WORKSPACES_FILE` at start and clones each declared workspace into its data directory. Each hosted workspace has access mode `hosted`. Evidence: `internal/server/server.go:235`, `internal/workspace/hosted/sync.go:101`.

[live] A hosted workspace's `folders` are its sources, `plans` when the file names none. Each folder may set `planBranches`, by default `harness/*` and `feature/*`. **Refresh** fetches `origin`, so the board shows plans on `origin/feature/*` as soon as they are pushed. Configure workspace shows the sources and the declared harness settings read only. Evidence: `internal/workspace/hosted/file.go:110`, `internal/workstream/workstream_service.go:99`.

[live] The workspaces file also declares a workspace's `jira` connection and its `knowledge` setting. The server writes both to the registry at each start, so the file is their only source. The connection names the token's environment variable, and a `jira` harness source polls nothing without it. Evidence: `internal/workspace/hosted/file.go:39`, `internal/workspace/hosted/sync.go:94`, `internal/harness/adapters/scout/jira/jira.go:42`.

[live] `kode-stream workspaces check <file>` applies the server's rules to a workspaces file without starting the server. It also refuses a file with no workspace and a `jira` source without a `jira` connection, and prints what each workspace declares. Evidence: `cmd/kode-stream/main.go:52`, `internal/workspace/hosted/check.go:12`.

[live] Every person sees every hosted workspace. Nobody registers a workspace from the browser. Evidence: `internal/server/api/workspace_controller.go:79`.

Hosted workspaces take no terminal, AI session, Git or file-write action. [[platform-harness]] explains how the harness runs there. `deploy/headless-harness.md` is the operator procedure.

## Not supported
<!-- chunkId: platform-cloud-runtime-reference-not-supported -->
<!-- keywords: app oidc, hosted terminal, browser registration, provider write -->

[live] App-owned OIDC, a terminal or AI session on the server, Git and file writes from the browser, and browser registration of a workspace. `hosted` is the only workspace access mode: no workspace is served by an agent on a person's machine or read through a Git provider's API. Evidence: `internal/system/runtime_config.go:144`, `internal/server/api/cloud_auth.go:230`, `internal/common/models/workspace.go:134`.

## Known conflicts
<!-- chunkId: platform-cloud-runtime-reference-known-conflicts -->
<!-- keywords: source disagreement, open conflict, unresolved claim -->

None recorded.

## Related pages

See [[platform-storage-reference]].
