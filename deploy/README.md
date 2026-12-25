# Deployment and Operations

Operator procedures. Reference lives in [`docs/`](../docs/README.md) and the [wiki](../wiki/index.md).

| Area     | Procedure                                                                                    | Drives                                           |
|----------|----------------------------------------------------------------------------------------------|--------------------------------------------------|
| Docker   | [`none`](docker/local/none/README.md), [`oauth2_proxy`](docker/local/oauth2_proxy/README.md) | `docker/local/<stack>/compose.yaml` and `run.sh` |
| Cluster  | [Cluster deployment](cluster-deployment.md)                                                  | A hosted VM or container                         |
| Harness  | [Harness server](headless-harness.md)                                                        | A server with sign-in running the harness        |
| Remote   | [Remote access](remote-access.md)                                                            | Tailscale `serve` on a machine without sign-in   |
| Homebrew | [Release](homebrew/release.md), [Tap bootstrap](homebrew/homebrew-tap-bootstrap.md)          | `cmd/scripts/distribution/`                      |

`docker/image/` holds one folder per image. `docker/local/` holds the one-machine Compose stacks. Every image builds
from the repository root. The image embeds the UI from `internal/server/frontend/`, so run `npm run build` before you
build an image.

## The Image

`docker/image/kode-stream/Dockerfile` is one image for every server. The image sets
`KS_AUTH_MODE=oauth2_proxy`, so a bare image starts as a server with sign-in and needs its sign-in settings.
`KS_AUTH_MODE=none` runs it without sign-in.

The build argument `ENGINES` names the coding CLIs the image holds, by default `claudecode`: Claude Code alone. The
manifest `docker/image/kode-stream/engines` lists every CLI the image can hold, with its version. [Harness
server](headless-harness.md#the-image) lists what else the image holds and how to add a CLI. What works depends on
what the container holds:

| The container has                | Agent runs                                                                                    |
|----------------------------------|-----------------------------------------------------------------------------------------------|
| No credential (no sign-in)       | The engines of `ENGINES` are found. A run fails at the provider until the CLI signs in        |
| A mounted CLI home (no sign-in)  | Work                                                                                          |
| A providers file (any server)    | Work on the profiles it gives. See [provider profiles](headless-harness.md#provider-profiles) |
| No providers file (with sign-in) | The server does not start while a workspace runs the harness. The error names each role       |

A container without sign-in signs Claude Code in with a mounted `~/.claude` at `/home/kode-stream/.claude`. An image
that holds Codex signs it in with a mounted `~/.codex` at `/home/kode-stream/.codex`. A providers file adds API key
profiles beside them. The local stacks mount no CLI home. The `oauth2_proxy` stack mounts a fake `claude` over the
real one, with a providers file of made-up values.

