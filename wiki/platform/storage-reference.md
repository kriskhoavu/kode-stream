---
slug: platform-storage-reference
title: Storage Reference
pageType: REFERENCE
topics: storage, sqlite, postgres, datadir, synchronization
summary: Reference for app-owned storage selection, repository composition, and local manual synchronization.
sourceRef: |
  PM-033 (plan retired) | Storage options
  PM-033 (plan retired) | Repository composition
  PM-033 (plan retired) | Runtime configuration
  PM-033 (plan retired) | Verification
  PM-033 (plan retired) | Delivery
  KS-004 (plan retired) | Storage
lastVerified: 2026-12-15
---

## Backend Selection
<!-- chunkId: platform-storage-reference-backend-selection -->
<!-- keywords: storage option, driver override, sqlite, postgres -->

[live] App-owned state lives outside managed repositories. `KODE_STREAM_STORAGE_OPTION` picks the backend at startup. A server nobody signs in to defaults to `datadir`. A shared server accepts only `database`: SQLite by default, Postgres when `KODE_STREAM_DATABASE_URL` is set. A shared server's start on `datadir` fails. Evidence: `internal/storage/storage.go:133`, `internal/storage/storage.go:145`, `internal/storage/storage.go:150`.

| Server          | Option     | Driver     | Location                             |
|-----------------|------------|------------|--------------------------------------|
| Without sign-in | `datadir`  | `file`     | YAML and JSONL files in the data dir |
| Without sign-in | `database` | `sqlite`   | `<data dir>/kode-stream.db`          |
| Shared server   | `database` | `sqlite`   | `<data dir>/kode-stream.db`          |
| Shared server   | `database` | `postgres` | `KODE_STREAM_DATABASE_URL`           |

| Variable                     | Without sign-in                                      | Shared server                                    |
|------------------------------|------------------------------------------------------|--------------------------------------------------|
| `KODE_STREAM_STORAGE_OPTION` | `datadir` (default) or `database`                    | Must be `database`                               |
| `KODE_STREAM_STORAGE_DRIVER` | Optional override that locks the option              | `sqlite` (default) or `postgres`                 |
| `KODE_STREAM_SQLITE_PATH`    | Optional SQLite file path                            | Optional SQLite file path                        |
| `KODE_STREAM_DATABASE_URL`   | Used only with `KODE_STREAM_STORAGE_DRIVER=postgres` | Optional, secret-managed. Selects Postgres       |
| `KODE_STREAM_MIGRATIONS`     | `auto` (default) or `manual`                         | `auto` or operator-run `manual`                  |
| `KODE_STREAM_DATA_DIR`       | App-state files, SQLite and backups                  | The SQLite store, diagnostics and rollback files |

[live] SQLite opens a pool of four connections with write-ahead logging and a busy timeout of five seconds. Reads run beside one write. Every transaction takes the write lock when it begins, so two claims never take one row. The SQLite file needs a local disk or block storage: its locks are not reliable on a network file system. Evidence: `internal/storage/storage.go:319`, `internal/storage/storage.go:359`.

[live] `make measure-store` runs the harness's claim loops and ten people's board reads together on one SQLite store, seeded past the largest workspace preset, and fails below 52 claims per second or above a one-second board read. Evidence: `scripts/measure-shared-store.sh:12`, `internal/storage/shared_server_measure_test.go:36`.

A set driver overrides the option. Settings then shows the option but cannot change it. On a server without sign-in, the Postgres driver works when a database URL is given, but Settings offers only `datadir` and SQLite.

The data dir resolves in this order: `KODE_STREAM_DATA_DIR`, then `bootstrap.yaml` in the default OS directory, then the default OS directory. Changing `dataDir` or `storageOption` needs a restart.

## Repository Composition
<!-- chunkId: platform-storage-reference-repository-composition -->
<!-- keywords: repository bundle, canvas, session records, knowledge index -->

[live] With SQL storage, the workspace, item, audit, navigation, AI settings, Canvas and session-record repositories all use the SQL bundle. The knowledge index stays file-backed. Evidence: `internal/storage/storage.go:223`, `internal/storage/storage.go:251`.

| Data                          | `datadir` file                            | SQLite / Postgres      |
|-------------------------------|-------------------------------------------|------------------------|
| Workspace registry            | `workspaces.yaml`                         | SQL                    |
| Item index and branch scans   | `item-index.yaml`                         | SQL                    |
| Audit events                  | `audit-log.jsonl`                         | SQL                    |
| Saved filters, recent items   | `saved-filters.yaml`, `recent-items.yaml` | SQL                    |
| AI settings                   | `ai-settings.yaml`                        | SQL                    |
| Canvas layouts and placements | `canvases.yaml`                           | SQL                    |
| AI session records            | `ai-session-records.yaml`                 | SQL                    |
| Knowledge index               | `knowledge-index.yaml`                    | `knowledge-index.yaml` |
| Harness                       | Unsupported                               | SQL                    |

Evidence: `internal/system/system_config_repository.go:52`.

[live] Under `datadir` the Workstream board keeps its plans: plans on every plan branch, the item page's Plan tab and Configure workspace's Sources. Tickets and runs come from the harness, so a `datadir` board has plan cards only. Configure workspace's AI & Headless says the harness needs SQLite and offers the `datadir_to_database` copy, then the switch to SQLite after a restart. SQLite is one file in the data dir and needs no server. Evidence: `web/src/features/workstream/ConfigureWorkspaceDialog.tsx:288`.

Repository source and Git history never enter app-owned storage. Canvas storage holds layout identity, viewport, coordinates, collapsed state, references and revisions only. `/api/health` reports database health and `migrationVersion`. `/api/storage/status` reports the effective option, the lock, the data dir and database health.

## Manual Synchronization
<!-- chunkId: platform-storage-reference-manual-synchronization -->
<!-- keywords: storage sync, confirmation, inactive target, backup -->

[live] Settings can copy `datadir_to_database` or `database_to_datadir`. Sync runs only on a server nobody signs in to, after a confirmation. It rejects concurrent runs and the Postgres driver, and writes only from the active backend to the inactive one. Evidence: `internal/storage/sync.go:18`, `internal/storage/sync.go:66`, `internal/storage/sync.go:98`, `internal/storage/sync.go:104`.

The service stages a full snapshot, backs up the target under `<data dir>/backups/storage-sync/`, then replaces it. Canvas and session records take part. The knowledge store is skipped. After a sync, restart with the intended option. Routes: `/api/storage/status`, `/api/storage/option`, `/api/storage/sync`.

## Backup And Restore
<!-- chunkId: platform-storage-reference-backup-restore -->
<!-- keywords: sqlite dump, pg_dump, manual migrations, restore check -->

- SQLite: stop Kode Stream and copy `kode-stream.db`, or run `sqlite3 kode-stream.db .dump > kode-stream.sql`.
- `datadir`: stop Kode Stream and copy all YAML and JSONL files together.
- Postgres: use a managed snapshot or `pg_dump`.
- Restore: stop Kode Stream, replace the files or database, start with the matching option, then check `/api/health` and the workspace list.
- Manual migrations: run the binary once with `KODE_STREAM_MIGRATIONS=auto` against the target database, then deploy with `KODE_STREAM_MIGRATIONS=manual`.
- Local checks: `KODE_STREAM_STORAGE_OPTION=database ./run.sh restart`, and `./run.sh smoke-storage` for both options.

## Not supported
<!-- chunkId: platform-storage-reference-not-supported -->
<!-- keywords: dual write, shared server sync, shared server datadir -->

[live] Dual writes, sync on a shared server, Postgres sync, knowledge-index migration and `datadir` on a shared server. Evidence: `internal/storage/sync.go:98`, `internal/storage/sync.go:101`, `internal/storage/storage.go:145`.

## Known conflicts
<!-- chunkId: platform-storage-reference-known-conflicts -->
<!-- keywords: postgres canvas, deferred claim, harness datadir -->

- "Postgres Canvas and session persistence is deferred." Both use the SQL repositories. Evidence: `internal/storage/storage.go:273`.

## Related pages

See [[platform-cloud-runtime-reference]] and [[workspace-terminal-canvas-reference]].
