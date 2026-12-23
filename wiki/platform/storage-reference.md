---
slug: platform-storage-reference
title: Storage Reference
pageType: REFERENCE
topics: storage, sqlite, store, migrations
summary: Reference for the store, its settings, its repositories, and backup.
sourceRef: |
  PM-033 (plan retired) | Repository composition
  PM-033 (plan retired) | Verification
  KS-004 (plan retired) | Storage
  KS-009 | One store
  KS-011 (plan retired) | What the store keeps
lastVerified: 2026-12-22
---

## The Store
<!-- chunkId: platform-storage-reference-the-store -->
<!-- keywords: store, sqlite, kode-stream.db, data directory -->

[live] App-owned state lives outside managed repositories, in one SQLite file: `<data dir>/kode-stream.db`, or the path `KS_SQLITE_PATH` names. Every server has the store, with or without sign-in. Evidence: `internal/storage/storage.go:28`, `internal/storage/storage.go:62`.

| Variable         | Meaning                                                        |
|------------------|----------------------------------------------------------------|
| `KS_DATA_DIR`    | The data directory. It holds the store and the knowledge index |
| `KS_SQLITE_PATH` | Optional. Moves the store's file out of the data directory     |

[live] The store applies its migrations at start, in one transaction each. Evidence: `internal/storage/storage.go:128`, `internal/storage/storage_migrations.go:17`.

[live] SQLite opens a pool of four connections with write-ahead logging and a busy timeout of five seconds. Reads run beside one write. Every transaction takes the write lock when it begins, so two claims never take one row. The file needs a local disk or block storage: SQLite's locks are not reliable on a network file system. Evidence: `internal/storage/storage.go:153`, `internal/storage/storage.go:158`.

[live] `make measure-store` runs the harness's claim loops and ten people's board reads together on one store, seeded past the largest workspace preset, and fails below 52 claims per second or above a one-second board read. Evidence: `scripts/measure-store.sh:12`, `internal/storage/store_measure_test.go:36`.

The data directory resolves in this order: `KS_DATA_DIR`, then `bootstrap.yaml` in the default OS directory, then the default OS directory. Changing `dataDir` needs a restart.

## Repository Composition
<!-- chunkId: platform-storage-reference-repository-composition -->
<!-- keywords: repositories, canvas, session records, knowledge index, harness -->

[live] The workspace, item, audit, navigation, AI settings, Canvas, session-record, harness and chat repositories all use the store. The knowledge index is a derived file, `knowledge-index.yaml`. Evidence: `internal/storage/storage.go:74`, `internal/storage/storage.go:92`, `internal/storage/storage.go:95`.

[live] Two tables hold the chats. `chats` holds one row per chat, and `chat_events` one row per link, unlink and created request. The title, the first line of the first message unless a person renames the chat, is the one text of a conversation that the store keeps. The messages and the answers stay in Claude Code's transcript, and the store holds its path. [[workspace-chat-reference]] lists the columns. Evidence: `internal/storage/storage_migrations.go:265`, `internal/chat/chat.go:90`.

Repository source and Git history never enter the store. Canvas storage holds layout identity, viewport, coordinates, collapsed state, references and revisions only.

[live] `/api/health` reports the store's health and `migrationVersion`. `/api/storage/status` reports the store's path, its size on disk (the file and its write-ahead log) and its health. The Storage screen shows them and moves the data directory. It offers no other choice. Evidence: `internal/storage/status.go:24`, `internal/storage/status.go:34`, `web/src/features/settings/StorageSettings.tsx:9`.

## Backup And Restore
<!-- chunkId: platform-storage-reference-backup-restore -->
<!-- keywords: sqlite dump, restore check -->

- Backup: stop Kode Stream and copy `kode-stream.db`, or run `sqlite3 kode-stream.db .dump > kode-stream.sql`.
- A backup of the store holds no text of a chat. The transcripts are in Claude Code's own directory.
- Restore: stop Kode Stream, replace the file, start, then check `/api/health` and the workspace list.
- Local check: `make smoke-storage` starts the server on an empty data directory and checks the store's health.

## Related pages

See [[platform-sign-in-reference]], [[workspace-chat-reference]] and [[workspace-terminal-canvas-reference]].
