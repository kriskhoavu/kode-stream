# KS-009: One store and no runtime mode

## Overview

Kode Stream starts in one of two modes, Local or Cloud, and keeps its state in one of three stores: files, SQLite or
Postgres. This ticket leaves one store, SQLite, and removes the mode. A server is then described by three independent
settings: whether people sign in, which capabilities are off, and whether a workspaces file declares its workspaces.

```text
today                                         after KS-009
KODE_STREAM_MODE = local | cloud       ──▶    KODE_STREAM_AUTH_MODE   = none | oauth2_proxy
  (sign-in, capabilities, workspaces,         KODE_STREAM_DISABLE     = terminal,ai,...
   store, child environment, bind)            KODE_STREAM_WORKSPACES_FILE (any server)

datadir | SQLite | Postgres            ──▶    SQLite, one file in the data directory
```

The FEN chart follows in the last phase: it installs one pod and one claim, with no PostgreSQL.

## Motivating Gap

- `KODE_STREAM_MODE` decides eight things at once: sign-in, the default capabilities, where workspaces come from, the
  store, the child processes' environment, where an engine's credential comes from, the bind address and whether
  Claude's transcripts are read. No one of them can change alone. A local server cannot turn its terminal off, and a
  workspaces file fails start outside Cloud mode (`internal/system/runtime_config.go:99`).
- The capability table already exists (`internal/common/models/workspace.go:155`). `/api/state` reports it and the UI
  hides the controls it turns off. The mode only picks its values (`defaultCapabilities`), and fourteen Go files and
  nine frontend files still ask for the mode by name.
- Cloud refuses SQLite with one check (`internal/storage/storage.go:188`). The harness in Local mode already runs on
  SQLite and on nothing else: on `datadir` it reports unsupported (`internal/harness/status.go:85`). SQLite and
  Postgres share every repository, and each driver has eighteen migrations. They differ in three statements.
- A deployment pays for Postgres with a StatefulSet, a Service, a NetworkPolicy, a generated password, a database URL
  and a second claim, for one server pod that is replaced and never rolled.
- Three stores need a sync between two of them (`internal/storage/sync*.go`, 804 lines), a Storage screen to choose,
  and a second migration list.

## Decisions

### One store

The store is SQLite, one file at `<data dir>/kode-stream.db`. The Postgres driver, the `datadir` option, the sync
between stores and the Storage screen's choice go. The knowledge index stays a derived file, as it is under every
option today.

A person on `datadir` loses nothing: the first start imports the files into SQLite, which the SQLite path already
does (`internal/storage/sqlite_legacy_import.go`), and leaves the files in place.

`KODE_STREAM_STORAGE_OPTION`, `KODE_STREAM_STORAGE_DRIVER`, `KODE_STREAM_DATABASE_URL` and `KODE_STREAM_MIGRATIONS` are
removed. A server that still has one fails start and names it.

### SQLite on a shared server is measured first

P1 measures SQLite before anything is removed: the harness's claim loops and the board's reads together, at the size
of the largest workspace preset. `make measure-store` runs the measurement (`scripts/measure-shared-store.sh`, which
runs `BenchmarkSharedServerClaimsAndBoardReads` in `internal/storage`) and fails when a round breaks a limit.

**The load.** The largest preset any environment declares holds three workspaces, and their plan folders hold tens of
plans. The store is seeded well past that: three workspaces of 500 plan items each, 1,000 tasks, 300 runs with five
stages and eight agent runs each, 20,000 events, and ten people's filters and recent items. Five claim loops run flat
out, one per loop of the harness (the stage loop and the four role pools). Each cycle reads the settings and the
day's spend, queues work, claims it, finishes it and appends events. Ten people read the board flat out: the
workspaces, each workspace's items and queue, the last 100 runs with each live run's stage and agents, the open
approvals, the newest 200 events, and their own filters and recent items. Both loads are far above real use: a real
claim is followed by minutes of agent work, and a person's board reads again only when something changes.

**The limits.** They come from what the harness and a person need, not from a result.

| Measure            | Limit       | How it was chosen                                                                                                                                                          |
|--------------------|-------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Claims per second  | At least 52 | The most the harness asks for in one second: every slot of its four pools at the maximum (4 × 8) and a full stage cycle (20 claims), at the shortest worker interval (1 s) |
| Slowest board read | 1,000 ms    | A board that takes longer than a second to refresh reads as a stall                                                                                                        |

**The result.** Three rounds of 200 reads by the measured person, on an Apple M1 Pro:

| Connection setup                                                       | Claims per second | p99 board read  | Slowest board read | Verdict                                               |
|------------------------------------------------------------------------|-------------------|-----------------|--------------------|-------------------------------------------------------|
| One connection, rollback journal                                       | 27 to 30          | 590 to 2,449 ms | 719 to 3,496 ms    | Fails claims in every round, the read in two of three |
| Write-ahead logging, four connections, the write lock taken at `BEGIN` | 132 to 134        | 131 to 133 ms   | 150 to 163 ms      | Passes                                                |

On one connection every board read waits behind the five claim loops. The store therefore opens a pool of four
connections with write-ahead logging (`internal/storage/storage.go`, `sqliteDataSource`): reads run beside one write,
and every transaction takes the write lock when it begins, so a claim that reads and then writes never shares a row
with another claim. Eight connections claimed faster (157 per second) but made the slowest read slower (258 ms).
`synchronous=NORMAL` changed neither number, so commits keep SQLite's full durability. One pool serves reads and
writes: a second pool for reads was not needed.

The measurement ran on a laptop's disk. The cluster's block storage is not measured.

The data claim needs block storage. SQLite's locks are not reliable on a network file system.

### The mode becomes three settings

| Setting                       | Values                 | Replaces                                              |
|-------------------------------|------------------------|-------------------------------------------------------|
| `KODE_STREAM_AUTH_MODE`       | `none`, `oauth2_proxy` | The mode's sign-in. `none` is the default             |
| `KODE_STREAM_DISABLE`         | A list of capabilities | The mode's default capabilities                       |
| `KODE_STREAM_WORKSPACES_FILE` | A path, on any server  | "Cloud only". A server with the file declares from it |

`KODE_STREAM_MODE` is removed, and a server that still has it fails start and names the three settings.

`KODE_STREAM_DISABLE` names capabilities: `terminal`, `ai`, `git`, `write`, `runtime`, `verification`,
`workspace_registration`, `harness`. An unknown name fails start. A capability that is off answers 403 on its routes,
and the UI hides its controls, as it does today.

### A shared server keeps its limits

A **shared server** is a server with sign-in. It holds a model credential and a push token for everyone who signs in,
so these stay fixed and are not toggles:

- Its child processes get a sealed environment, and its memory is hidden from them.
- An engine's credential comes from the providers file only.
- `terminal`, `ai`, `git`, `write`, `runtime`, `verification` and `workspace_registration` are off for every role.
  The roles (`viewer`, `editor`, `admin`) grant `read`, `harness` and `system` as they do now.

`KODE_STREAM_DISABLE` turns more off on any server. It never turns one of these on.

### A route names its capability

Today a second gate refuses a changing request by matching text in its path (`cloudHostedExecutionRoute`). Each route
already declares a capability in `policyForRoute`. That declaration becomes the only gate, on every server, so a
capability is off in one way.

### The workspaces file works as it does now

The workspaces file keeps its shape, its strictness and `kode-stream workspaces check`. A hosted workspace still takes
no terminal, Git or file-write action. Two things stay as they are and are covered by tests in each phase:

- The import of a registry file (`/api/workspaces/import`), on a server where `workspace_registration` is on.
- The export and import of a workspace's settings file (`/api/workspaces/:id/settings-file/…`), whose harness block
  has the shape of the workspaces file's.

What changes: a server without sign-in accepts a workspaces file, so a preset can be tried on one machine, beside
workspaces registered in the browser.

### The chart installs one pod and one claim

The `kode-stream` chart drops its PostgreSQL and the settings this ticket removes. It gains `disable`, a list shown in
`values.yaml`, which renders `KODE_STREAM_DISABLE`. The server's NetworkPolicy loses its rule for PostgreSQL.

## Non-Goals

- No move of existing Postgres data into SQLite. A deployment starts with an empty store. The workspaces file
  declares the workspaces again, and the history of past runs is not kept.
- No terminal, Git or file write on a shared server.
- No second replica. The server stays one process.
- No backup of the store. The claim is backed up as the deployment decides.
- No export of a whole workspaces file from a server's registry. None exists today.

## Risks

- **Load on one store.** A long write holds every other write, and reads run beside it. `make measure-store` holds
  the claim rate and the slowest read to their limits, and P3 does not start until it passes.
- **Postgres users of the public image.** A deployment on Postgres starts empty after the upgrade. The start error
  for `KODE_STREAM_DATABASE_URL` says so.
- **`datadir` users.** The import at first start is the only way across. P3 tests it against a `datadir` written by
  the release before this ticket.
- **A window between the phases.** After P2 the server refuses `KODE_STREAM_MODE`, and the chart sets it until P4. No
  image is built for a cluster between P1 and P4.
- **The old claim.** Helm removes the StatefulSet and leaves its claim. The owner deletes the claim by hand.

## Glossary

| Term            | Meaning                                                | Maps To                              |
|-----------------|--------------------------------------------------------|--------------------------------------|
| Store           | Where Kode Stream keeps its own state                  | `<data dir>/kode-stream.db`          |
| Capability      | One group of routes a server can turn off              | `models.Capability`                  |
| Shared server   | A server with sign-in                                  | `KODE_STREAM_AUTH_MODE=oauth2_proxy` |
| Workspaces file | The file that declares a server's hosted workspaces    | `KODE_STREAM_WORKSPACES_FILE`        |
| Registry file   | A file of registered workspaces, read by the import    | `/api/workspaces/import`             |
| Settings file   | One workspace's shared settings, exported and imported | `.kode-stream/settings.yaml`         |

## Documents

- [Implementation Plan](implementation-plan.md)
