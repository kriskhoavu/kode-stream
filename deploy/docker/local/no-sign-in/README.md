# Stack Without Sign-In

Runs Kode Stream inside Docker on `127.0.0.1:4317`. Nobody signs in, so everyone is an admin and every capability is on.
A host directory is mounted at `/workspace`.

| Storage             | Command                                       | App state                                             |
|---------------------|-----------------------------------------------|-------------------------------------------------------|
| `datadir` (default) | `make up`                                     | YAML and JSONL in the `kode-stream-local-data` volume |
| `database`          | `KODE_STREAM_STORAGE_OPTION=database make up` | SQLite in the same volume                             |

`make up` runs `run.sh`, which validates the storage option and the mount first. Switching the option does not move
state. To keep it, run the app's storage sync first. See the
[storage reference](../../../../wiki/platform/storage-reference.md).

Under `datadir` the board shows plan cards only, because tickets and runs come from the harness, which needs SQLite.
The board's Configure workspace, under AI & Headless, offers the copy into SQLite. Restart the stack with
`KODE_STREAM_STORAGE_OPTION=database make up` afterwards.

## Workspace Mount

The repository root is mounted by default. To mount another directory:

```bash
KODE_STREAM_LOCAL_WORKSPACE=/absolute/path/to/repository make up
```

Register `/workspace` or a subdirectory in the app. The container needs write access to it for edits and Git.
`KODE_STREAM_LOCAL_PORT` changes the host port.

## Container Limits

- Git is in the image, but credentials are not. Provide them before any authenticated Git operation.
- The image holds Claude Code and Codex, signed in to nothing. The stack mounts no CLI home and passes no token, so an
  AI session or a harness run fails at the provider. See [the image](../../../README.md#the-image).
- The host terminal, native file dialogs and path reveal are not available.
- `KODE_STREAM_DISABLE` turns capabilities off. `KODE_STREAM_DISABLE=terminal make up` serves no terminal route and
  shows no terminal control.
- `/api/health` reports database status only. A `datadir` container answers 503 there and never reports healthy,
  although it serves normally. `make health` probes the app root instead.

## Stop Or Reset

```bash
make down
make clean FORCE=1   # deletes the app-state volume, not the mounted workspace
```
