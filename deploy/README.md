# Deployment and Operations

Operator procedures. Reference lives in [`docs/`](../docs/README.md) and the [wiki](../wiki/index.md).

| Area     | Procedure                                                                                        | Drives                                          |
|----------|--------------------------------------------------------------------------------------------------|-------------------------------------------------|
| Docker   | [Local mode](docker/local/local-mode/README.md), [Cloud mode](docker/local/cloud-mode/README.md) | `docker/local/<mode>/compose.yaml` and `run.sh` |
| Cloud    | [Cloud deployment](cloud-deployment.md)                                                          | A hosted VM or container                        |
| Harness  | [Headless harness server](headless-harness.md)                                                   | A Cloud server running the harness              |
| Homebrew | [Release](homebrew/release.md), [Tap bootstrap](homebrew/homebrew-tap-bootstrap.md)              | `cmd/scripts/distribution/`                     |

`docker/image/` holds one folder per image. `docker/local/` holds the one-machine Compose stacks. Every image builds
from the repository root. The image embeds the UI from `internal/server/frontend/`, so run `npm run build` before you
build an image.

## The Image

`docker/image/kode-stream/Dockerfile` is one image for every mode. `KODE_STREAM_MODE` picks the mode at run time. The
image holds Claude Code and Codex, but no credential. What works depends on what the container holds:

| The container has                      | Agent runs                                                                                    |
|----------------------------------------|-----------------------------------------------------------------------------------------------|
| No credential (Local mode)             | The engines are found. A run fails at the provider until the CLI signs in                     |
| A mounted CLI home (Local mode)        | Work                                                                                          |
| A providers file (Local or Cloud mode) | Work on the profiles it gives. See [provider profiles](headless-harness.md#provider-profiles) |
| No providers file (Cloud mode)         | Each engine reports no configured profile, and its agent runs stay queued                     |

A Local container signs Claude Code in with a mounted `~/.claude` at `/home/kode-stream/.claude`, and Codex with a
mounted `~/.codex` at `/home/kode-stream/.codex`. A providers file adds API key profiles beside them. The local stacks
mount no CLI home. The local Cloud stack mounts a fake `claude` over the real one, with a providers file of made-up
values.

`RUNTIME_BASE` adds a workspace toolchain. See [the image](headless-harness.md#the-image).
