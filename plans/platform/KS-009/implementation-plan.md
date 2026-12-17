# Implementation Plan: KS-009 - One store and no runtime mode

## Overview

Four phases, one commit per repository each, prefix `KS-009:`. A phase passes `make verify` in each repository it
changes, and the tenant repository's verify script where it changes that repository. A phase that removes a path
removes it whole: no second store and no second way to choose a server's behavior stays. The Kode Stream commit of a
phase marks it in `plan.yaml` (`in-progress` after the first, `done` after the last).

## Execution Flow

```text
P1 SQLite on a server with sign-in ──▶ P2 three settings, no mode ──▶ P3 one store ──▶ P4 the chart, CI and CD
        │                                                             ▲
        └── the measurement gates P3 ─────────────────────────────────┘

No image for a cluster is built from P1 to P4.
```

## Phases Summary

| Phase | Name                            | Repository                      | Status  | Verification                        |
|-------|---------------------------------|---------------------------------|---------|-------------------------------------|
| P1    | SQLite on a server with sign-in | Kode Stream                     | Done    | `make verify`, the measurement      |
| P2    | Three settings, no mode         | Kode Stream                     | Started | `make verify`, both local stacks    |
| P3    | One store                       | Kode Stream                     | Done    | `make verify`, `make smoke-storage` |
| P4    | The chart, CI and CD            | deployment, tenant, Kode Stream | Partial | `make verify`, the tenant's verify  |

## Terminology Lock

- **Store**: the SQLite file. Never "database option", "storage option" or "driver" after P3.
- **Capability**: one name of `models.Capability`. The setting is `KODE_STREAM_DISABLE`. Never "feature flag".
- **Server with sign-in**: a server with `KODE_STREAM_AUTH_MODE=oauth2_proxy`. Never a mode name after P2.
- **Workspaces file**, **registry file**, **settings file**: three different files. The README's glossary defines each.
- Chart value `disable`. The chart has no `postgres` value after P4.

---

## Phase P1 — SQLite on a server with sign-in

Nothing is removed in this phase. It proves the store before the later phases depend on it.

### Deliverables

- [x] `ResolveConfig` (`internal/storage/storage.go`) accepts SQLite on a server with sign-in and makes it the default there.
      Postgres still works when `KODE_STREAM_DATABASE_URL` is set.
- [x] Tests on SQLite for what only Postgres covered: two concurrent `ClaimStage` calls never claim one stage, an
      event's sequence is unique under concurrent appends, and a per-person saved filter stays with its person.
- [x] A start with sign-in on an empty data directory imports nothing and reports the store ready on `/api/health`.
- [x] The measurement, as a Go benchmark or a script under `scripts/`: the harness's claim loops and the board's
      reads together, at the size of the largest workspace preset. It records the slowest read and the claims per
      second. The plan's README gains the numbers and the limit they are held to.
- [x] If the measurement asks for it, and only then: write-ahead logging and a second pool for reads, with the same
      tests. The measurement asked for it. One pool of four connections with write-ahead logging, whose transactions
      take the write lock at `BEGIN`, passes: a second pool was not needed.
- [x] The `oauth2_proxy` stack (`deploy/docker/local/oauth2_proxy/`) runs on SQLite, and its compose file has no
      `postgres` service. One harness run on its fake engine passes from task to hand-off.

## Phase P2 — Three settings, no mode

### Deliverables

- [x] `internal/system/runtime_config.go`: `KODE_STREAM_AUTH_MODE` takes `none` (the default) or `oauth2_proxy`.
      `KODE_STREAM_DISABLE` takes a list of capability names, and an unknown name fails start. The server ignores
      `KODE_STREAM_MODE`. `RuntimeMode` and its two values go.
- [x] Capabilities resolve in one function: every capability on, minus the fixed set of a server with sign-in, minus
      `KODE_STREAM_DISABLE`, then the person's role. `/api/state` reports the result, the signed-in person or none,
      and no mode.
- [x] `policyForRoute` is the only gate, on every server. The gate that matched text in a path goes. A test walks the route
      manifest: every route answers 403 when its capability is off, with and without sign-in.
- [x] The limits of a server with sign-in follow sign-in, not a mode: the sealed environment and hidden memory
      (`internal/server/server.go:96`), the providers-file-only rule (`internal/server/profiles.go:21`), and an
      engine without a profile is refused (`internal/harness/credentials.go:48`). `Config.LocalMode` and
      `Config.Headless` go, and the harness runs on every server that has a store.
- [x] `KODE_STREAM_WORKSPACES_FILE` is accepted on every server. A server without sign-in clones the declared
      workspaces beside the ones registered in the browser. A hosted workspace keeps its action limits there.
- [x] The remaining mode checks become the fact they stand for: Claude's transcripts are read where no one signs in
      (`internal/ai/claude_transcripts.go:111`), a session is authorized by workspace where people sign in
      (`internal/server/api/ai_controller.go`), and the bind address defaults to loopback unless
      `KODE_STREAM_BIND_ADDR` says otherwise.
- [x] Frontend: `runtimeContext.mode` goes. The profile menu shows the signed-in person or nothing, the Workspaces
      page reads `workspace_registration` and a workspace's access mode, and no screen names a mode.
- [x] Still working, each with a test in this phase: `kode-stream workspaces check`, the import of a registry file,
      and the export and import of a settings file. The settings file's harness block still loads as a workspaces
      file's harness block.
- [x] A server without sign-in and with `KODE_STREAM_DISABLE=terminal` serves no terminal route, and its UI shows no
      terminal control.
- [ ] Both local stacks (`deploy/docker/local/none/`, `deploy/docker/local/oauth2_proxy/`) start with the new
      settings. `make up STACK=<value>` selects one, named for the `KODE_STREAM_AUTH_MODE` value it runs.

## Phase P3 — One store

Starts only after P1's measurement passes its limit.

### Deliverables

- [x] The Postgres driver goes: `postgresMigrations`, `PostgresStore`, `PostgresProvider`, `rebindSQL` and each
      statement that differs by driver, the `pgx` dependency and `make test-postgres`.
- [x] The `datadir` option goes: `DataDirProvider`, the sync between stores (`sync.go`, `sync_backup.go`,
      `sync_snapshot.go`), the persisted option override and the routes `/api/storage/option` and
      `/api/storage/sync`.
- [x] No start reads a data directory's files: the first-start import, its repair command and every file repository
      go. A test that needs a repository opens the store in a temporary folder through `storagetest`. A package that
      the store imports uses a double in a test-only package (`registrytest`, `indextest`) or a `_test.go` file.
- [x] The server ignores `KODE_STREAM_STORAGE_OPTION`, `KODE_STREAM_STORAGE_DRIVER`, `KODE_STREAM_DATABASE_URL`,
      `KODE_STREAM_MIGRATIONS`, `KODE_STREAM_MODE` and the mode's profile variable, as it ignores any unknown
      variable.
- [x] The Storage screen shows the store's path, its size and its migration version. It offers no choice and no
      sync. The harness's "switch storage to SQLite" hint goes, with `StorageHint`.
- [x] `make smoke-storage` starts the server on the one store. The repositories named `SQLite…` that Postgres also
      used keep their names: no rename rides with the removal.

## Phase P4 — The chart, CI and CD

One commit in each repository. The Kode Stream docs commit goes first, so the image the chart installs is the one the
docs describe.

### Deliverables

- [x] Kode Stream: `docs/architecture/` (one runtime page in place of the two mode pages, and
      `deployment-adapters.md`), `deploy/cluster-deployment.md`, `deploy/headless-harness.md`, `docs/development.md`
      and the wiki's storage and sign-in references state the one store and the three settings.
- [x] deployment, chart `kode-stream`: `templates/postgres/` goes, with the `postgres` value, its schema entry, the
      Secret `kode-stream-postgres`, `KODE_STREAM_DATABASE_URL` and the server NetworkPolicy's rule for PostgreSQL.
      The Deployment sets `KODE_STREAM_AUTH_MODE` and no `KODE_STREAM_MODE`, `KODE_STREAM_STORAGE_OPTION`,
      `KODE_STREAM_STORAGE_DRIVER` or `KODE_STREAM_MIGRATIONS`.
- [x] deployment, chart `kode-stream`: `disable`, a list in `values.yaml` and the schema, empty by default, renders
      `KODE_STREAM_DISABLE`. The schema refuses a name that is not a capability.
- [x] deployment, render checks: `scripts/verify/render/kode-stream.sh` and `tags.sh` hold that no PostgreSQL object
      and no removed setting renders, that one claim renders, and that `disable` reaches the server.
      `test/values/kode-stream.yaml` loses `postgres`. `scripts/verify/quota-covers-claims.py` still passes.
- [x] deployment, docs: `README.md` and `helm/kode-stream/README.md` describe one pod and one claim, and say that the
      claim needs block storage.
- [x] deployment, CI: `scripts/ci/fen-build.sh` and the `fen-build` Jenkinsfile are read for a Postgres or mode
      assumption about Kode Stream. The phase states what it found, and changes them only if it found one. Neither
      has one: `images.sh` builds `fen-kode-stream` from its Dockerfile, and the Jenkinsfile clones the public
      repository. Neither changed.
- [x] tenant, on a feature branch: `kode-stream.postgres` goes from each environment's `values.yaml`, the namespace's
      storage quota drops by that claim, and the comment above the quota states the new sum. `helm/fen/README.md`
      follows. `verify.sh` passes, with `FEN_KODE_STREAM` set so the preset passes `kode-stream workspaces check`.
- [x] tenant, CD: `deploy.sh` still checks the rendered workspaces file against the providers file before the
      rollout. `Jenkinsfile.fen` needs no new parameter.
- [x] The workspace's `CLAUDE.md`: the Kode Stream line under **Traps** says one pod and one claim.
- [ ] After the owner's yes, in this order: push, `fen-build`, `fen-deploy` to nightly, then one harness run on
      nightly from task to hand-off.
- [ ] After that run passes, the owner deletes the old PostgreSQL claim.
- [ ] After the nightly deploy, measure the store on the cluster's block storage: P1's measurement ran on a laptop's
      disk.
- [ ] Mark the plan done.

## Stop Points

- Stop after P1's measurement and show the numbers. P3 does not start on a guess.
- Never build an image for a cluster between P1 and P4.
- Never read, print or commit a real credential. Tests and the local stacks use made-up values.
- Never start a run on a real provider without the owner's yes: it spends the owner's tokens.
- Never push, run Jenkins, touch a cluster or delete a claim without the owner's yes, one step at a time.
- Never commit `internal/server/frontend/index.html`.
- Stop and ask if a phase needs a decision the README does not settle.
