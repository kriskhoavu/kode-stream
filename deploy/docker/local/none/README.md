# Local Stack With `KS_AUTH_MODE=none`

Runs Kode Stream inside Docker on `127.0.0.1:4317`. Nobody signs in, so everyone is an admin and every capability is on.
A host directory is mounted at `/workspace`.

The app state is one SQLite file, `kode-stream.db`, in the `kode-stream-data` volume. `make up` runs `run.sh`,
which checks the mount first. See the [storage reference](../../../../wiki/platform/storage-reference.md).

## Workspace Mount

The repository root is mounted by default. To mount another directory:

```bash
KS_LOCAL_WORKSPACE=/absolute/path/to/repository make up
```

Register `/workspace` or a subdirectory in the app. The container needs write access to it for edits and Git.
`KS_LOCAL_PORT` changes the host port.

## Container Limits

- Git is in the image, but credentials are not. Provide them before any authenticated Git operation.
- The image holds Claude Code alone, signed in to nothing. The stack mounts no CLI home and passes no token, so an AI
  session or a harness run fails at the provider. `ENGINES=claudecode,codex make up` builds an image that also holds
  Codex. See [the image](../../../README.md#the-image).
- The host terminal, native file dialogs and path reveal are not available.
- `KS_DISABLE` turns capabilities off. `KS_DISABLE=terminal make up` serves no terminal route and
  shows no terminal control.
- `/api/health` reports the store's health. `make health` probes it.

## Stop Or Reset

```bash
make down
make clean FORCE=1   # deletes the app-state volume, not the mounted workspace
```
