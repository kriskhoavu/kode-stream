---
slug: platform-storage-reference
title: Storage Reference
pageType: REFERENCE
topics: storage, sqlite, store, migrations
summary: Reference for the store, its settings, its repositories, what it keeps of a chat and of a Claude session, and backup.
sourceRef: |
  PM-033 (plan retired) | Repository composition
  PM-033 (plan retired) | Verification
  KS-004 (plan retired) | Storage
  KS-009 | One store
  KS-009 | SQLite on a server with sign-in is measured first
  KS-009 | Non-Goals
  KS-011 (plan retired) | What the store keeps
  KS-012 (plan retired) | What the store keeps
  KS-014 (plan retired) | A chat is the interactive session
lastVerified: 2027-01-01
---

## The Store
<!-- chunkId: platform-storage-reference-the-store -->
<!-- keywords: store, sqlite, kode-stream.db, data directory -->

[live] App-owned state lives outside managed repositories, in one SQLite file: `<data dir>/kode-stream.db`, or the path `KS_SQLITE_PATH` names. Every server has the store, with or without sign-in. Evidence: `internal/storage/storage.go:29`, `internal/storage/storage.go:64`.

| Variable         | Meaning                                                        |
|------------------|----------------------------------------------------------------|
| `KS_DATA_DIR`    | The data directory. It holds the store and the knowledge index |
| `KS_SQLITE_PATH` | Optional. Moves the store's file out of the data directory     |

[live] The store applies its migrations at start, in one transaction each. Evidence: `internal/storage/storage.go:131`, `internal/storage/storage_migrations.go:17`.

[live] SQLite opens a pool of four connections with write-ahead logging and a busy timeout of five seconds. Reads run beside one write. Every transaction takes the write lock when it begins, so two claims never take one row. The file needs a local disk or block storage: SQLite's locks are not reliable on a network file system. Evidence: `internal/storage/storage.go:156`, `internal/storage/storage.go:161`.

[live] The store sets no `synchronous` pragma, so a commit keeps SQLite's default durability. Evidence: `internal/storage/storage.go:162`.

The data directory resolves in this order: `KS_DATA_DIR`, then `bootstrap.yaml` in the default OS directory, then the default OS directory. Changing `dataDir` needs a restart.

## Store Measurement
<!-- chunkId: platform-storage-reference-store-measurement -->
<!-- keywords: claims per second, board read, write-ahead log, connection pool, block storage -->

[live] `make measure-store` measures the store under the harness's claim loops and ten people's board reads together. It runs three rounds of 200 reads and fails a round below 52 claims per second or above a one-second board read. Evidence: `scripts/measure-store.sh:8`, `scripts/measure-store.sh:12`, `scripts/measure-store.sh:14`, `internal/storage/store_measure_test.go:36`.

[live] Both limits come from what the harness and a person need. The harness asks for at most 52 claims in one second: every slot of its four role pools at the maximum (4 × 8) and a full stage cycle (20), at the shortest worker interval of one second. A board that takes longer than a second to refresh reads as a stall. Evidence: `scripts/measure-store.sh:10`, `scripts/measure-store.sh:13`.

[live] The measurement seeds the store past the largest workspace preset: three workspaces of 500 plan items each, 1,000 tasks, 300 runs with five stages and eight agent runs each, 20,000 events, and ten people's filters and recent items. Five claim loops run with no interval and no agent work: the stage loop and the four role pools. Evidence: `internal/storage/store_measure_test.go:20`, `internal/storage/store_measure_test.go:32`.

[live] The pool holds four connections because of this measurement. Eight connections claimed a little faster and made the slowest read slower. Evidence: `internal/storage/storage.go:154`.

[open] How fast is the store on a cluster's block storage? The recorded numbers come from a laptop's disk (Apple M1 Pro), and no check holds them. One connection with a rollback journal reached 27 to 30 claims per second, and its slowest read took 719 to 3,496 ms. Four connections with write-ahead logging reached 132 to 134 claims per second, and the slowest read took 150 to 163 ms. Eight connections reached 157 claims per second with a slowest read of 258 ms. `synchronous=NORMAL` changed neither number.

## Repository Composition
<!-- chunkId: platform-storage-reference-repository-composition -->
<!-- keywords: repositories, canvas, session records, knowledge index, harness -->

[live] The workspace, item, audit, navigation, AI settings, Canvas, session-record, harness and chat repositories all use the store. The knowledge index is a derived file, `knowledge-index.yaml`. Evidence: `internal/storage/storage.go:76`, `internal/storage/storage.go:94`, `internal/storage/storage.go:97`.

[live] Three tables hold the chats. `chats` holds one row per chat, `chat_events` one row per link, unlink and task that the chat created or noted, and `chat_notes` one row per note that a person keeps beside a chat. The title is the one text of a conversation that the store keeps. It is the first line of the first message, or the card's key and title for a chat that starts on a card, until a person renames the chat. A note is the person's own text. The messages and the answers stay in Claude Code's transcript, and the store holds its path. [[workspace-chat-reference]] lists the columns. Evidence: `internal/storage/storage_migrations.go:285`, `internal/storage/storage_migrations.go:292`, `internal/chat/chat.go:118`, `internal/ai/ai_chat_sessions.go:209`.

[live] Migration 20 adds two columns to `chats`: `origin_conversation`, the id of the Claude session that a chat continues, and `origin_source`, `desktop` or `cli`. Both are empty for a chat that started as a chat. The chat takes the session's title as its own. The store holds nothing else of a Claude session, and nothing at all of one that no chat continues. Evidence: `internal/storage/storage_migrations.go:262`, `internal/storage/storage_migrations.go:295`, `internal/chat/claude_sessions.go:103`.

[live] Migration 23 adds four columns to `chats`: `level`, `item_key`, `work_dir` and `allowed_tools`. [[workspace-chat-reference]] says what each holds. The store holds no question and no answer of a chat. Evidence: `internal/storage/storage_migrations.go:301`, `internal/chat/question.go:178`.

[live] Migration 21 adds `remote_sessions`, one row per paired browser of remote access: the SHA-256 digest of its cookie, the Tailscale login, the device and two times. The store holds no pairing code and no cookie value. See [[platform-remote-access-reference]]. Evidence: `internal/storage/storage_migrations.go:267`, `internal/storage/sqlite_remote_sessions.go:1`.

Repository source and Git history never enter the store. Canvas storage holds layout identity, viewport, coordinates, collapsed state, references and revisions only.

[live] `/api/health` reports the store's health and `migrationVersion`. `/api/storage/status` reports the store's path, its size on disk (the file and its write-ahead log) and its health. The Storage screen shows them and moves the data directory. It offers no other choice. Evidence: `internal/storage/status.go:24`, `internal/storage/status.go:34`, `web/src/features/settings/StorageSettings.tsx:9`.

## Backup And Restore
<!-- chunkId: platform-storage-reference-backup-restore -->
<!-- keywords: backup, sqlite dump, restore check -->

- Backup: stop Kode Stream and copy `kode-stream.db`, or run `sqlite3 kode-stream.db .dump > kode-stream.sql`.
- A backup of the store holds no message of a chat. The transcripts are in Claude Code's own directory. It holds each chat's title and notes.
- Restore: stop Kode Stream, replace the file, start, then check `/api/health` and the workspace list.
- Local check: `make smoke-storage` starts the server on an empty data directory and checks the store's health.

## Not supported
<!-- chunkId: platform-storage-reference-not-supported -->
<!-- keywords: other database, postgresql, message text, session text -->

[live] SQLite is the only store, and no setting chooses another. The store keeps no message of a chat and no text of a Claude session, but the title. It keeps a chat's notes. Evidence: `internal/storage/storage.go:64`, `internal/chat/chat.go:97`.

[live] The server reads no PostgreSQL database and no file store. It has no import from either, no sync between stores and no route that chooses a store: `/api/storage/status` is the only storage route. A deployment that held its state in PostgreSQL starts with an empty store, and its workspaces file declares the workspaces again. Evidence: `internal/storage/storage.go:131`, `internal/server/api/gin_routes.go:266`.

[live] The server ignores `KODE_STREAM_STORAGE_OPTION`, `KODE_STREAM_STORAGE_DRIVER`, `KODE_STREAM_DATABASE_URL` and `KODE_STREAM_MIGRATIONS`, as it ignores any variable it does not read. Evidence: `internal/storage/storage.go:64`.

[live] The server makes no backup of the store. Whoever deploys it backs up the file or the claim. Evidence: no code under `internal/` or `cmd/` copies or dumps the store, and `internal/storage/status.go:24` only reports it.

[open] Does a second server process on one store work? The store is one file with one writer at a time, the harness keeps its runs in one process, and no test runs two servers on one file.

## Known conflicts
<!-- chunkId: platform-storage-reference-known-conflicts -->
<!-- keywords: transcript location, session list, backup scope -->

- "The list of Claude sessions comes from the store." The server reads it from Claude Code's files at each request. Evidence: `internal/ai/claude_sessions.go:36`.
- "A backup of the store holds the chats." It holds their rows. The text is in Claude Code's transcripts.
- "The store is files in the data directory, SQLite or PostgreSQL, by a setting." The store is one SQLite file on every server, since KS-009. Evidence: `internal/storage/storage.go:64`.
- "A server with sign-in needs PostgreSQL." It runs on the same SQLite file as every other server, since KS-009. Its data claim needs block storage.

## Related pages

See [[platform-sign-in-reference]], [[workspace-chat-reference]] and [[workspace-terminal-canvas-reference]].
