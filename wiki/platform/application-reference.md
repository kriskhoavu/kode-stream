---
slug: platform-application-reference
title: Application Architecture And Distribution Reference
pageType: REFERENCE
topics: application architecture, domain packages, frontend features, release, doctor
summary: Reference for Kode Stream's domain-service architecture, centralized API transport, embedded frontend, packaged release boundary, container image, and the coding CLIs that the image holds.
sourceRef: |
  PM-003 (plan retired) | Architecture refactor
  PM-015 (plan retired) | Performance and render review
  PM-017 (plan retired) | Rollout and distribution
  PM-023 (plan retired) | Domain-oriented packaging
  KS-002 (plan retired) | Coding CLIs in the image
  KS-012 (plan retired) | The image holds the engines it names
lastVerified: 2026-12-23
---

# Application Architecture And Distribution Reference

## Current Application Boundary
<!-- chunkId: platform-application-reference-boundary -->
<!-- keywords: Go service, embedded assets, domain packages -->

[live] Kode Stream is one Go binary. The server composes the domain services and exposes them through one Gin transport package. The built web client is embedded in the same binary. Evidence: `internal/server/server.go:61`, `internal/server/api/boundary_test.go:37`.

Domain packages own behavior. `internal/server/api` owns HTTP adaptation and routes, not domain policy. The package map is in `docs/architecture/overview.md`.

## Frontend Boundary
<!-- chunkId: platform-application-reference-frontend -->
<!-- keywords: React, feature module, shared API, lazy chunks -->

[live] The client is built from feature modules composed by pages. The router and the shared API client are its integration points. Evidence: `web/src/app/router.ts:9`, `web/src/shared/api/index.ts:18`.

Large surfaces may load lazily, but the production build still reports a large main chunk.

## Release Artifacts
<!-- chunkId: platform-application-reference-release -->
<!-- keywords: GitHub release, darwin, linux, windows, checksum -->

[live] A tagged release builds macOS arm64 and amd64, Linux amd64 and Windows amd64 artifacts and publishes checksums. Evidence: `.github/workflows/release.yml:107`.

Each binary includes the frontend. Release CI checks the lockfile's registry origin and exercises the database paths of a server without sign-in and of a server with sign-in before it packages.

## Container Image
<!-- chunkId: platform-application-reference-container-image -->
<!-- keywords: dockerfile, runtime base, uid 10001, image check -->

[live] One image serves every server: `deploy/docker/image/kode-stream/Dockerfile`. It sets `KS_AUTH_MODE=oauth2_proxy`, so a bare image starts as a server with sign-in, and `KS_AUTH_MODE=none` runs it without sign-in. It holds Kode Stream, Git, bash, Node 26 and the coding CLIs that its build names, and no credential or workspace. It runs as uid 10001 with home `/home/kode-stream`. `RUNTIME_BASE` swaps the base image to add a workspace's toolchain, and `make image-check` runs each tool in the built image. `deploy/headless-harness.md` is the procedure. Evidence: `deploy/docker/image/kode-stream/Dockerfile:3`, `deploy/docker/image/kode-stream/Dockerfile:39`, `deploy/docker/image/kode-stream/Dockerfile:44`, `deploy/docker/image/kode-stream/Dockerfile:49`, `deploy/docker/image/kode-stream/Dockerfile:55`, `Makefile:73`.

## Coding CLIs In The Image
<!-- chunkId: platform-application-reference-image-engines -->
<!-- keywords: engine manifest, KS_ENGINES, build argument, claude code, codex -->

[live] The image installs the CLIs that its build argument `ENGINES` names, by default Claude Code alone. The code of every engine stays in the binary. Evidence: `deploy/docker/image/kode-stream/Dockerfile:27`, `internal/workspace/settingsfile/engines.go:16`.

| Thing        | Where                                      | What it says                                                                  |
|--------------|--------------------------------------------|-------------------------------------------------------------------------------|
| The manifest | `deploy/docker/image/kode-stream/engines`  | One line per CLI the image can hold: engine id, command, npm package, version |
| `ENGINES`    | A build argument, by default `claudecode`  | The engine ids to install, separated by commas                                |
| `KS_ENGINES` | A variable the image sets to the same list | The engines that count on the server. Unset, as on a local server, all count  |

Evidence: `deploy/docker/image/kode-stream/engines:3`, `deploy/docker/image/kode-stream/Dockerfile:54`, `internal/workspace/settingsfile/engines.go:19`.

[live] The manifest has Claude Code and Codex. The build fails, and installs nothing, on an id outside the manifest, an empty list or a line of another shape. A test holds that each id of the manifest is an engine of the code. Evidence: `deploy/docker/image/kode-stream/engines:4`, `deploy/docker/image/kode-stream/install-engines.sh:17`, `deploy/docker/image/kode-stream/install-engines.sh:23`, `internal/server/engines_test.go:42`.

[live] An id in `KS_ENGINES` that is no engine stops the server at start and stops `kode-stream workspaces check`. [[platform-harness-reference]] says what refuses a role on an engine that does not count. Evidence: `internal/system/runtime_config.go:167`, `cmd/kode-stream/main.go:98`.

[live] `make image-check` builds the default image, one on a JDK base and one with every line of the manifest. Each CLI that an image names must run at the manifest's version, and a CLI that it does not name must not be on the path. Evidence: `scripts/image-check.sh:35`, `scripts/image-check.sh:66`.

To add a CLI:

1. Add its line to the manifest. Its id must be an engine of the code.
2. Run `make image-check`.
3. Add its id to `ENGINES` in the build of each image that needs it.
4. Give its provider profile in the providers file of each server that runs roles on it.

To move a CLI to a new version, change its line in the manifest.

## Installation And Diagnosis
<!-- chunkId: platform-application-reference-installation -->
<!-- keywords: Homebrew, formula, doctor -->

[live] Local installation uses the `kriskhoavu/homebrew-tap` formula. `kode-stream doctor` checks the environment and repository setup. `kode-stream workspaces check` checks a workspaces file. Evidence: `cmd/kode-stream/main.go:49`.

[live] `kode-stream chat-tools` and `kode-stream guard` are no commands for a person. Claude Code starts the first during a chat's turn. The server starts the second around every CLI and check it runs for a chat or the harness, so that they end with the server. Evidence: `cmd/kode-stream/main.go:57`, `cmd/kode-stream/main.go:62`, `cmd/kode-stream/main.go:40`. See [[workspace-chat-reference]].

The formula updater moves every release URL and checksum together, so a formula never mixes versions.

## Not supported
<!-- chunkId: platform-application-reference-not-supported -->
<!-- keywords: plan CLI, init command, publish command -->

[live] The CLI has no `init`, `plan create` or `plan publish` command. Evidence: `cmd/kode-stream/main.go:31`.

[live] The manifest has no line for OpenCode, so no image installs it. No start of a server installs a CLI. Evidence: `deploy/docker/image/kode-stream/engines:3`, `deploy/docker/image/kode-stream/Dockerfile:61`.

## Known conflicts
<!-- chunkId: platform-application-reference-known-conflicts -->
<!-- keywords: local only premise, package topology, performance review -->

- "Kode Stream is local-only." It also runs as a server with sign-in. See [[platform-sign-in-reference]].
- "The image holds every engine of the harness." It holds those that `ENGINES` names, by default Claude Code. Evidence: `deploy/docker/image/kode-stream/Dockerfile:27`.
- "`KS_ENGINES` adds a CLI." It only says what the image holds. A CLI comes from the build. Evidence: `deploy/docker/image/kode-stream/Dockerfile:54`.

## Related pages

See [[platform-api-transport-reference]], [[platform-harness-reference]] and [[platform-storage-reference]].
