---
slug: platform-storage-reference
title: Storage Reference
pageType: REFERENCE
topics: storage, sqlite, store, import, migrations
summary: Reference for the store, its settings, its repositories, the first-start import of a data directory, and backup.
sourceRef: |
  PM-033 (plan retired) | Repository composition
  PM-033 (plan retired) | Verification
  KS-004 (plan retired) | Storage
  KS-009 | One store
lastVerified: 2026-12-17
---

## The Store
<!-- chunkId: platform-storage-reference-the-store -->
<!-- keywords: store, sqlite, kode-stream.db, removed settings -->

[live] App-owned state lives outside managed repositories, in one SQLite file: `<data dir>/kode-stream.db`, or the path `KODE_STREAM_SQLITE_PATH` names. Every server has the store, with or without sign-in. Evidence: `internal/storage/storage.go:27`, `internal/storage/storage.go:74`.

| Variable                  | Meaning                                                        |
|---------------------------|----------------------------------------------------------------|
| `KODE_STREAM_DATA_DIR`    | The data directory. It holds the store and the knowledge index |
| `KODE_STREAM_SQLITE_PATH` | Optional. Moves the store's file out of the data directory     |

[live] Start fails, and names the setting, when `KODE_STREAM_STORAGE_OPTION`, `KODE_STREAM_STORAGE_DRIVER`, `KODE_STREAM_DATABASE_URL` or `KODE_STREAM_MIGRATIONS` is set. The error for `KODE_STREAM_DATABASE_URL` says that the store starts empty: nothing is read from Postgres. Evidence: `internal/storage/storage.go:30`, `internal/storage/storage.go:75`.

[live] The store applies its migrations at start, in one transaction each. Evidence: `internal/storage/storage.go:150`, `internal/storage/storage_migrations.go:16`.

[live] SQLite opens a pool of four connections with write-ahead logging and a busy timeout of five seconds. Reads run beside one write. Every transaction takes the write lock when it begins, so two claims never take one row. The file needs a local disk or block storage: SQLite's locks are not reliable on a network file system. Evidence: `internal/storage/storage.go:175`, `internal/storage/storage.go:180`.

[live] `make measure-store` runs the harness's claim loops and ten people's board reads together on one store, seeded past the largest workspace preset, and fails below 52 claims per second or above a one-second board read. Evidence: `scripts/measure-shared-store.sh:12`, `internal/storage/shared_server_measure_test.go:36`.

The data directory resolves in this order: `KODE_STREAM_DATA_DIR`, then `bootstrap.yaml` in the default OS directory, then the default OS directory. Changing `dataDir` needs a restart.

## Repository Composition
<!-- chunkId: platform-storage-reference-repository-composition -->
<!-- keywords: repositories, canvas, session records, knowledge index, harness -->

[live] The workspace, item, audit, navigation, AI settings, Canvas, session-record and harness repositories all use the store. The knowledge index is a derived file, `knowledge-index.yaml`. Evidence: `internal/storage/storage.go:92`, `internal/storage/storage.go:111`.

Repository source and Git history never enter the store. Canvas storage holds layout identity, viewport, coordinates, collapsed state, references and revisions only.

[live] `/api/health` reports the store's health and `migrationVersion`. `/api/storage/status` reports the store's path, its size on disk (the file and its write-ahead log) and its health. The Storage screen shows them and moves the data directory. It offers no other choice. Evidence: `internal/storage/status.go:24`, `internal/storage/status.go:34`, `web/src/features/settings/StorageSettings.tsx:9`.

## First Start Over A Data Directory
<!-- chunkId: platform-storage-reference-first-start-import -->
<!-- keywords: legacy import, workspaces.yaml, item-index.yaml, upgrade, files left in place -->

[live] A data directory written before the store holds YAML and JSONL files. The store's first start imports each file once, in its own transaction, and records it in `import_status`, so a later start imports nothing again. The files stay in place. Evidence: `internal/storage/sqlite_legacy_import.go:23`, `internal/storage/sqlite_legacy_import.go:287`.

| Data                          | File                                      |
|-------------------------------|-------------------------------------------|
| Workspace registry            | `workspaces.yaml`                         |
| Item index and branch scans   | `item-index.yaml`                         |
| Audit events                  | `audit-log.jsonl`                         |
| Saved filters, recent items   | `saved-filters.yaml`, `recent-items.yaml` |
| AI settings                   | `ai-settings.yaml`                        |
| Canvas layouts and placements | `canvases.yaml`                           |
| AI session records            | `ai-session-records.yaml`                 |

[live] The upgrade test starts on a committed data directory that the release before the store wrote, and checks every row and every file. Evidence: `internal/storage/upgrade_test.go:16`.

`kode-stream storage repair-legacy-items --confirm` imports `item-index.yaml` again over the store's items.

## Backup And Restore
<!-- chunkId: platform-storage-reference-backup-restore -->
<!-- keywords: sqlite dump, restore check -->

- Backup: stop Kode Stream and copy `kode-stream.db`, or run `sqlite3 kode-stream.db .dump > kode-stream.sql`.
- Restore: stop Kode Stream, replace the file, start, then check `/api/health` and the workspace list.
- Local check: `make smoke-storage` starts the server on an empty data directory and checks the store's health.

## Related pages

See [[platform-cloud-runtime-reference]] and [[workspace-terminal-canvas-reference]].
