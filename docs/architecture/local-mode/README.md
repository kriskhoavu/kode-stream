# Server Without Sign-In Architecture

A server nobody signs in to runs with `KODE_STREAM_AUTH_MODE=none`, the default. Whoever reaches it acts as an admin.
The Go server binds to `127.0.0.1` by default and reads and writes registered repositories on the same machine. The
capability model decides what runs: every capability is on, minus what `KODE_STREAM_DISABLE` turns off. Use it for
direct work with files, Git, terminals, AI, runtime commands and verification. It needs no Postgres. A workspaces file
adds hosted workspaces beside the registered ones, and a hosted workspace takes what a shared server takes.

```mermaid
flowchart LR
  browser[Browser / React UI] -->|JSON API| api[Kode Stream Go server\nloopback by default]
  api --> services[Domain services\nworkspace, Git, AI, verification]
  services --> repo[Registered Git workspace\nfiles and history]
  api --> storage{App-state storage option}
  storage -->|default| datadir[(datadir\nYAML / JSONL)]
  storage -->|database| sqlite[(SQLite\nkode-stream.db)]
```

Sources: [local-mode.mmd](local-mode.mmd), [storage-options.mmd](storage-options.mmd),
[datadir-storage.mmd](datadir-storage.mmd), [sqlite-storage.mmd](sqlite-storage.mmd).

The storage choice changes where Kode Stream keeps its own state. It never changes who owns repository files or Git
history. Options, files, sync and backup: [storage reference](../../../wiki/platform/storage-reference.md).

```bash
kode-stream serve -port 4317                                     # datadir (default)
KODE_STREAM_STORAGE_OPTION=database kode-stream serve -port 4317 # SQLite
```

The Docker variant runs the server and tools in a container and mounts the host repository at `/workspace`. See
the [stack without sign-in](../../../deploy/docker/local/no-sign-in/README.md).
