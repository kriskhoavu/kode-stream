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
  KS-011 (plan retired) | What the store keeps
  KS-012 (plan retired) | What the store keeps
  KS-014 plan | A chat is the interactive session
lastVerified: 2026-12-26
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

[live] `make measure-store` runs the harness's claim loops and ten people's board reads together on one store, seeded past the largest workspace preset, and fails below 52 claims per second or above a one-second board read. Evidence: `scripts/measure-store.sh:12`, `internal/storage/store_measure_test.go:36`.

The data directory resolves in this order: `KS_DATA_DIR`, then `bootstrap.yaml` in the default OS directory, then the default OS directory. Changing `dataDir` needs a restart.

## Repository Composition
<!-- chunkId: platform-storage-reference-repository-composition -->
<!-- keywords: repositories, canvas, session records, knowledge index, harness -->

[live] The workspace, item, audit, navigation, AI settings, Canvas, session-record, harness and chat repositories all use the store. The knowledge index is a derived file, `knowledge-index.yaml`. Evidence: `internal/storage/storage.go:76`, `internal/storage/storage.go:94`, `internal/storage/storage.go:97`.

[live] Three tables hold the chats. `chats` holds one row per chat, `chat_events` one row per link, unlink and task that the chat created or noted, and `chat_notes` one row per note that a person keeps beside a chat. The title is the one text of a conversation that the store keeps. It is the first line of the first message, or the card's key and title for a chat that starts on a card, until a person renames the chat. A note is the person's own text. The messages and the answers stay in Claude Code's transcript, and the store holds its path. [[workspace-chat-reference]] lists the columns. Evidence: `internal/storage/storage_migrations.go:281`, `internal/storage/storage_migrations.go:288`, `internal/chat/chat.go:118`, `internal/ai/ai_chat_sessions.go:209`.

[live] Migration 20 adds two columns to `chats`: `origin_conversation`, the id of the Claude session that a chat continues, and `origin_source`, `desktop` or `cli`. Both are empty for a chat that started as a chat. The chat takes the session's title as its own. The store holds nothing else of a Claude session, and nothing at all of one that no chat continues. Evidence: `internal/storage/storage_migrations.go:262`, `internal/storage/storage_migrations.go:291`, `internal/chat/claude_sessions.go:103`.

[live] Migration 23 adds four columns to `chats`: `level`, `item_key`, `work_dir` and `allowed_tools`. [[workspace-chat-reference]] says what each holds. The store holds no question and no answer of a chat. Evidence: `internal/storage/storage_migrations.go:297`, `internal/chat/question.go:178`.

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

## Known conflicts
<!-- chunkId: platform-storage-reference-known-conflicts -->
<!-- keywords: transcript location, session list, backup scope -->

- "The list of Claude sessions comes from the store." The server reads it from Claude Code's files at each request. Evidence: `internal/ai/claude_sessions.go:36`.
- "A backup of the store holds the chats." It holds their rows. The text is in Claude Code's transcripts.

## Related pages

See [[platform-sign-in-reference]], [[workspace-chat-reference]] and [[workspace-terminal-canvas-reference]].
