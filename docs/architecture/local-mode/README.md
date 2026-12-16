# Server Without Sign-In Architecture

A server nobody signs in to runs with `KODE_STREAM_AUTH_MODE=none`, the default. Whoever reaches it acts as an admin.
The Go server binds to `127.0.0.1` by default and reads and writes registered repositories on the same machine. The
capability model decides what runs: every capability is on, minus what `KODE_STREAM_DISABLE` turns off. Use it for
direct work with files, Git, terminals, AI, runtime commands and verification. A workspaces file
adds hosted workspaces beside the registered ones, and a hosted workspace takes what a shared server takes.

```mermaid
flowchart LR
  browser[Browser / React UI] -->|JSON API| api[Kode Stream Go server\nloopback by default]
  api --> services[Domain services\nworkspace, Git, AI, verification]
  services --> repo[Registered Git workspace\nfiles and history]
  api --> sqlite[(Store\nkode-stream.db)]
```

Sources: [local-mode.mmd](local-mode.mmd), [sqlite-storage.mmd](sqlite-storage.mmd).

Kode Stream keeps its own state in one store, `kode-stream.db` in the data directory. The store never holds repository
files or Git history. On its first start over a data directory written by an earlier release, the server imports
that directory's files into the store and leaves them in place. Files, import and backup:
[storage reference](../../../wiki/platform/storage-reference.md).

```bash
kode-stream serve -port 4317
```

The Docker variant runs the server and tools in a container and mounts the host repository at `/workspace`. See
the [stack without sign-in](../../../deploy/docker/local/no-sign-in/README.md).
