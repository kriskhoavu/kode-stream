# Implementation Plan: KS-009 - One store and no runtime mode

## Overview

Four phases, one commit per repository each, prefix `KS-009:`. A phase passes `make verify` in each repository it
changes, and the tenant repository's verify script where it changes that repository. A phase that removes a path
removes it whole: no second store and no second way to choose a server's behavior stays. The Kode Stream commit of a
phase marks it in `plan.yaml` (`in-progress` after the first, `done` after the last).

## Execution Flow

```text
P1 SQLite on a shared server ──▶ P2 three settings, no mode ──▶ P3 one store ──▶ P4 the chart, CI and CD
        │                                                             ▲
        └── the measurement gates P3 ─────────────────────────────────┘

No image for a cluster is built from P1 to P4.
```

## Phases Summary

| Phase | Name                      | Repository                      | Status  | Verification                       |
|-------|---------------------------|---------------------------------|---------|------------------------------------|
| P1    | SQLite on a shared server | Kode Stream                     | Done    | `make verify`, the measurement     |
| P2    | Three settings, no mode   | Kode Stream                     | Pending | `make verify`, both local stacks   |
| P3    | One store                 | Kode Stream                     | Pending | `make verify`, the upgrade test    |
| P4    | The chart, CI and CD      | deployment, tenant, Kode Stream | Pending | `make verify`, the tenant's verify |

## Terminology Lock

- **Store**: the SQLite file. Never "database option", "storage option" or "driver" after P3.
- **Capability**: one name of `models.Capability`. The setting is `KODE_STREAM_DISABLE`. Never "feature flag".
- **Shared server**: a server with `KODE_STREAM_AUTH_MODE=oauth2_proxy`. Never "Cloud mode" after P2.
- **Workspaces file**, **registry file**, **settings file**: three different files. The README's glossary defines each.
- Chart value `disable`. The chart has no `postgres` value after P4.

---

## Phase P1 — SQLite on a shared server

Nothing is removed in this phase. It proves the store before the later phases depend on it.

### Deliverables

- [x] `ResolveConfig` (`internal/storage/storage.go`) accepts SQLite in Cloud mode and makes it the default there.
      Postgres still works when `KODE_STREAM_DATABASE_URL` is set.
- [x] Tests on SQLite for what only Postgres covered: two concurrent `ClaimStage` calls never claim one stage, an
      event's sequence is unique under concurrent appends, and a per-person saved filter stays with its person.
- [x] A Cloud start with an empty data directory imports nothing and reports the store ready on `/api/health`.
- [x] The measurement, as a Go benchmark or a script under `scripts/`: the harness's claim loops and the board's
      reads together, at the size of the largest workspace preset. It records the slowest read and the claims per
      second. The plan's README gains the numbers and the limit they are held to.
- [x] If the measurement asks for it, and only then: write-ahead logging and a second pool for reads, with the same
      tests. The measurement asked for it. One pool of four connections with write-ahead logging, whose transactions
      take the write lock at `BEGIN`, passes: a second pool was not needed.
- [x] The local Cloud stack (`deploy/docker/local/cloud-mode/`) runs on SQLite, and its compose file has no
      `postgres` service. One harness run on its fake engine passes from task to hand-off.

## Phase P2 — Three settings, no mode

### Deliverables

- [ ] `internal/system/runtime_config.go`: `KODE_STREAM_AUTH_MODE` takes `none` (the default) or `oauth2_proxy`.
      `KODE_STREAM_DISABLE` takes a list of capability names, and an unknown name fails start. `KODE_STREAM_MODE`
      fails start and names the three settings. `RuntimeMode`, `RuntimeModeLocal` and `RuntimeModeCloud` go.
- [ ] Capabilities resolve in one function: every capability on, minus a shared server's fixed set, minus
      `KODE_STREAM_DISABLE`, then the person's role. `/api/state` reports the result, the signed-in person or none,
      and no mode.
- [ ] `policyForRoute` is the only gate, on every server. `cloudHostedExecutionRoute` goes. A test walks the route
      manifest: every route answers 403 when its capability is off, with and without sign-in.
- [ ] A shared server's limits follow sign-in, not a mode: the sealed environment and hidden memory
      (`internal/server/server.go:96`), the providers-file-only rule (`internal/server/profiles.go:21`), and an
      engine without a profile is refused (`internal/harness/credentials.go:48`). `Config.LocalMode` and
      `Config.Headless` go, and the harness runs on every server that has a store.
- [ ] `KODE_STREAM_WORKSPACES_FILE` is accepted on every server. A server without sign-in clones the declared
      workspaces beside the ones registered in the browser. A hosted workspace keeps its action limits there.
- [ ] The remaining mode checks become the fact they stand for: Claude's transcripts are read where no one signs in
      (`internal/ai/claude_transcripts.go:111`), a session is authorized by workspace where people sign in
      (`internal/server/api/ai_controller.go`), and the bind address defaults to loopback unless
      `KODE_STREAM_BIND_ADDR` says otherwise.
- [ ] Frontend: `runtimeContext.mode` goes. The profile menu shows the signed-in person or nothing, the Workspaces
      page reads `workspace_registration` and a workspace's access mode, and no screen names Local or Cloud.
- [ ] Still working, each with a test in this phase: `kode-stream workspaces check`, the import of a registry file,
      and the export and import of a settings file. The settings file's harness block still loads as a workspaces
      file's harness block.
- [ ] A server without sign-in and with `KODE_STREAM_DISABLE=terminal` serves no terminal route, and its UI shows no
      terminal control.
- [ ] Both local stacks (`deploy/docker/local/local-mode/`, `deploy/docker/local/cloud-mode/`) start with the new
      settings. Their folders are named for what they run, not for a mode.

## Phase P3 — One store

Starts only after P1's measurement passes its limit.

### Deliverables

- [ ] The Postgres driver goes: `postgresMigrations`, `PostgresStore`, `PostgresProvider`, `rebindSQL` and each
      statement that differs by driver, the `pgx` dependency and `make test-postgres`.
- [ ] The `datadir` option goes: `DataDirProvider`, the sync between stores (`sync.go`, `sync_backup.go`,
      `sync_snapshot.go`), the persisted option override and the routes `/api/storage/option` and
      `/api/storage/sync`. A file repository stays only where the first-start import reads through it.
- [ ] `KODE_STREAM_STORAGE_OPTION`, `KODE_STREAM_STORAGE_DRIVER`, `KODE_STREAM_DATABASE_URL` and
      `KODE_STREAM_MIGRATIONS` fail start, each named. The error for `KODE_STREAM_DATABASE_URL` says that the store
      starts empty.
- [ ] The Storage screen shows the store's path, its size and its migration version. It offers no choice and no
      sync. The harness's "switch storage to SQLite" hint goes, with `StorageHint`.
- [ ] The upgrade test: a data directory written under `datadir` by the release before this ticket starts on this
      build with its workspaces, saved filters, canvas and AI settings intact, and its files left in place.
- [ ] `make smoke-storage` starts the server on the one store. The repositories named `SQLite…` that Postgres also
      used keep their names: no rename rides with the removal.

## Phase P4 — The chart, CI and CD

One commit in each repository. The Kode Stream docs commit goes first, so the image the chart installs is the one the
docs describe.

### Deliverables

- [ ] Kode Stream: `docs/architecture/` (one runtime page in place of the two mode pages, and
      `deployment-adapters.md`), `deploy/cloud-deployment.md`, `deploy/headless-harness.md`, `docs/development.md`
      and the wiki's storage and Cloud runtime references state the one store and the three settings.
- [ ] deployment, chart `kode-stream`: `templates/postgres/` goes, with the `postgres` value, its schema entry, the
      Secret `kode-stream-postgres`, `KODE_STREAM_DATABASE_URL` and the server NetworkPolicy's rule for PostgreSQL.
      The Deployment sets `KODE_STREAM_AUTH_MODE` and no `KODE_STREAM_MODE`, `KODE_STREAM_STORAGE_OPTION`,
      `KODE_STREAM_STORAGE_DRIVER` or `KODE_STREAM_MIGRATIONS`.
- [ ] deployment, chart `kode-stream`: `disable`, a list in `values.yaml` and the schema, empty by default, renders
      `KODE_STREAM_DISABLE`. The schema refuses a name that is not a capability.
- [ ] deployment, render checks: `scripts/verify/render/kode-stream.sh` and `tags.sh` hold that no PostgreSQL object
      and no removed setting renders, that one claim renders, and that `disable` reaches the server.
      `test/values/kode-stream.yaml` loses `postgres`. `scripts/verify/quota-covers-claims.py` still passes.
- [ ] deployment, docs: `README.md` and `helm/kode-stream/README.md` describe one pod and one claim, and say that the
      claim needs block storage.
- [ ] deployment, CI: `scripts/ci/fen-build.sh` and the `fen-build` Jenkinsfile are read for a Postgres or mode
      assumption about Kode Stream. The phase states what it found, and changes them only if it found one.
- [ ] tenant, on a feature branch: `kode-stream.postgres` goes from each environment's `values.yaml`, the namespace's
      storage quota drops by that claim, and the comment above the quota states the new sum. `helm/fen/README.md`
      follows. `verify.sh` passes, with `FEN_KODE_STREAM` set so the preset passes `kode-stream workspaces check`.
- [ ] tenant, CD: `deploy.sh` still checks the rendered workspaces file against the providers file before the
      rollout. `Jenkinsfile.fen` needs no new parameter.
- [ ] The workspace's `CLAUDE.md`: the Kode Stream line under **Traps** says one pod and one claim.
- [ ] After the owner's yes, in this order: push, `fen-build`, `fen-deploy` to nightly, then one harness run on
      nightly from task to hand-off.
- [ ] After that run passes, the owner deletes the old PostgreSQL claim.
- [ ] Mark the plan done.

## Stop Points

- Stop after P1's measurement and show the numbers. P3 does not start on a guess.
- Never build an image for a cluster between P1 and P4: after P2 the server refuses the setting the chart still sets.
- Never read, print or commit a real credential. Tests and the local stacks use made-up values.
- Never start a run on a real provider without the owner's yes: it spends the owner's tokens.
- Never push, run Jenkins, touch a cluster or delete a claim without the owner's yes, one step at a time.
- Never commit `internal/server/frontend/index.html`.
- Stop and ask if a phase needs a decision the README does not settle.
