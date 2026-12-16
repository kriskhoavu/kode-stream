# Deployment and Operations

Operator procedures. Reference lives in [`docs/`](../docs/README.md) and the [wiki](../wiki/index.md).

| Area          | Procedure                                                                                                   | Drives                                           |
|---------------|-------------------------------------------------------------------------------------------------------------|--------------------------------------------------|
| Docker        | [Without sign-in](docker/local/no-sign-in/README.md), [Shared server](docker/local/shared-server/README.md) | `docker/local/<stack>/compose.yaml` and `run.sh` |
| Shared server | [Shared server deployment](cloud-deployment.md)                                                             | A hosted VM or container                         |
| Harness       | [Harness server](headless-harness.md)                                                                       | A shared server running the harness              |
| Homebrew      | [Release](homebrew/release.md), [Tap bootstrap](homebrew/homebrew-tap-bootstrap.md)                         | `cmd/scripts/distribution/`                      |

`docker/image/` holds one folder per image. `docker/local/` holds the one-machine Compose stacks. Every image builds
from the repository root. The image embeds the UI from `internal/server/frontend/`, so run `npm run build` before you
build an image.

## The Image

`docker/image/kode-stream/Dockerfile` is one image for every server. The image sets
`KODE_STREAM_AUTH_MODE=oauth2_proxy`, so a bare image starts as a shared server and needs its sign-in settings.
`KODE_STREAM_AUTH_MODE=none` runs it without sign-in. [Harness server](headless-harness.md#the-image) lists what the
image holds. What works depends on what the container holds:

| The container has                 | Agent runs                                                                                    |
|-----------------------------------|-----------------------------------------------------------------------------------------------|
| No credential (no sign-in)        | The engines are found. A run fails at the provider until the CLI signs in                     |
| A mounted CLI home (no sign-in)   | Work                                                                                          |
| A providers file (any server)     | Work on the profiles it gives. See [provider profiles](headless-harness.md#provider-profiles) |
| No providers file (shared server) | The server does not start while a workspace runs the harness. The error names each role       |

A container without sign-in signs Claude Code in with a mounted `~/.claude` at `/home/kode-stream/.claude`, and Codex
with a mounted `~/.codex` at `/home/kode-stream/.codex`. A providers file adds API key profiles beside them. The local
stacks mount no CLI home. The shared server stack mounts a fake `claude` over the real one, with a providers file of
made-up values.

