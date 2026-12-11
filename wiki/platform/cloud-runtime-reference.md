---
slug: platform-cloud-runtime-reference
title: Cloud Runtime Reference
pageType: REFERENCE
topics: cloud, authentication, headless, hosted workspace, authorization
summary: Reference for Cloud mode, the headless server - its start requirements, authentication, role capabilities and hosted workspaces.
sourceRef: |
  PM-032 (plan retired) | Cloud runtime
  PM-032 (plan retired) | Deployment
  KS-001 | Headless profile
  KS-003 | Cloud is headless
  KS-004 | Plans on every branch
  KS-007 | Preset check
lastVerified: 2026-12-12
---

## Cloud Model
<!-- chunkId: platform-cloud-runtime-reference-cloud-model -->
<!-- keywords: headless server, postgres, hosted workspace, workspaces file -->

Cloud mode is the headless server. It clones the workspaces its workspaces file declares, runs the harness in them and serves a board where people read and decide. It stores workspace metadata, derived indexes, harness runs, audit events and settings in Postgres.

| Mode  | Users                     | Storage  | Workspaces                       | People can                                   |
|-------|---------------------------|----------|----------------------------------|----------------------------------------------|
| Local | One, no sign-in           | SQLite   | Paths on the machine             | Everything                                   |
| Cloud | Many, through OAuth2Proxy | Postgres | Hosted, from the workspaces file | Read, run the harness, administer (`system`) |

[live] Cloud start needs `oauth2_proxy`, Postgres and `KODE_STREAM_WORKSPACES_FILE`, and fails naming the missing one. A set `KODE_STREAM_CLOUD_PROFILE` fails start, naming it. `KODE_STREAM_WORKSPACES_FILE` without Cloud mode fails start. Evidence: `internal/system/runtime_config.go:68`, `internal/system/runtime_config.go:89`, `internal/system/runtime_config.go:133`, `internal/storage/storage.go:189`.

## Authentication Boundary
<!-- chunkId: platform-cloud-runtime-reference-authentication-boundary -->
<!-- keywords: oauth2 proxy, trusted cidr, identity headers, role -->

[live] Cloud mode accepts only `KODE_STREAM_AUTH_MODE=oauth2_proxy`, requires trusted proxy CIDRs that are not catch-all, and rejects `app_oidc` at startup. Evidence: `internal/system/runtime_config.go:127`, `internal/server/api/cloud_auth.go:136`.

Identity headers count only from a remote address inside a trusted proxy network. The user's role then maps to route capabilities. The chat bot's routes under `/api/harness/bot/` take the bearer token `KODE_STREAM_HARNESS_BOT_TOKEN` instead.

## Capabilities
<!-- chunkId: platform-cloud-runtime-reference-capabilities -->
<!-- keywords: role, capabilities, viewer, editor, admin -->

[live] Every Cloud role reads. Editors and admins run the harness. Admins hold `system`. Evidence: `internal/server/api/cloud_auth.go:230`.

| Role   | Capabilities                |
|--------|-----------------------------|
| viewer | `read`                      |
| editor | `read`, `harness`           |
| admin  | `read`, `harness`, `system` |

[live] `read` covers a person's own saved filters and recent items, which are stored per user. A viewer saves and deletes their own, and never another person's. Evidence: `internal/server/api/gin_routes.go:74`, `internal/navigation/navigation_controller.go:27`.

Every other capability is off for every role: terminal, AI session, Git, write, runtime, verification and workspace registration. Their routes answer 403. A changing request to a workspace execution route outside `/api/harness/` answers 503 even when the role passes. `/api/state` reports the mode and the capabilities, and the UI hides the controls they turn off. Evidence: `internal/server/api/cloud_auth.go:56`, `internal/server/api/cloud_auth.go:247`.

## Hosted Workspaces
<!-- chunkId: platform-cloud-runtime-reference-hosted-workspaces -->
<!-- keywords: kode_stream_workspaces_file, hosted, clone, registry -->

[live] The server reads `KODE_STREAM_WORKSPACES_FILE` at start and clones each declared workspace into its data directory. Each hosted workspace has access mode `hosted`. Evidence: `internal/server/server.go:203`, `internal/workspace/hosted/sync.go:101`.

[live] A hosted workspace's `folders` are its sources, `plans` when the file names none. Each folder may set `planBranches`, by default `harness/*` and `feature/*`. **Refresh** fetches `origin`, so the board shows plans on `origin/feature/*` as soon as they are pushed. Configure workspace shows the sources and the declared harness settings read only. Evidence: `internal/workspace/hosted/file.go:110`, `internal/workstream/workstream_service.go:98`.

[live] The workspaces file also declares a workspace's `jira` connection and its `knowledge` setting. The server writes both to the registry at each start, so the file is their only source. The connection names the token's environment variable, and a `jira` harness source polls nothing without it. Evidence: `internal/workspace/hosted/file.go:39`, `internal/workspace/hosted/sync.go:94`, `internal/harness/adapters/scout/jira/jira.go:40`.

[live] `kode-stream workspaces check <file>` applies the server's rules to a workspaces file without starting the server. It also refuses a file with no workspace and a `jira` source without a `jira` connection, and prints what each workspace declares. Evidence: `cmd/kode-stream/main.go:48`, `internal/workspace/hosted/check.go:12`.

[live] Every person sees every hosted workspace. Nobody registers a workspace from the browser. Evidence: `internal/server/api/workspace_controller.go:79`.

Hosted workspaces take no terminal, AI session, Git or file-write action. [[platform-harness]] explains how the harness runs there. `deploy/headless-harness.md` is the operator procedure.

## Not supported
<!-- chunkId: platform-cloud-runtime-reference-not-supported -->
<!-- keywords: app oidc, hosted terminal, browser registration, provider write -->

[live] App-owned OIDC, a terminal or AI session on the server, Git and file writes from the browser, and browser registration of a workspace. Evidence: `internal/system/runtime_config.go:127`, `internal/server/api/cloud_auth.go:230`.

## Related pages

See [[platform-storage-reference]].
