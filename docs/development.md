# Development

## Prerequisites

| Tool   | Version                     |
|--------|-----------------------------|
| Go     | 1.25.0 (pinned by `go.mod`) |
| Node   | 22 (as in CI)               |
| Docker | Only for the Compose stacks |

```bash
npm ci --no-audit --no-fund
```

## Verify

Run before every commit:

```bash
make verify   # npm run typecheck, npm test, go test ./..., go test -race ./..., npm run build
```

CI (`.github/workflows/release.yml`) runs the same checks except the race pass.

`make smoke-storage` starts the server natively on an empty data directory, on its own port, and checks the store's
health and path through `/api/health` and `/api/storage/status`.

`make measure-store` runs the harness's claim loops and ten people's board reads together on one SQLite store. It
fails below 52 claims per second or above a one-second board read, and takes about a minute. See the
[storage reference](../wiki/platform/storage-reference.md).

## Run It

| Command                                      | Starts                                                                                                                               |
|----------------------------------------------|--------------------------------------------------------------------------------------------------------------------------------------|
| `make up`                                    | A container nobody signs in to ([`none` stack](../deploy/docker/local/none/README.md))                                               |
| `make up KODE_STREAM_AUTH_MODE=oauth2_proxy` | A server with sign-in, the harness sandbox and a fake engine ([`oauth2_proxy` stack](../deploy/docker/local/oauth2_proxy/README.md)) |
| `make dev-up`                                | The server from source, in the background (`./run.sh start`)                                                                         |
| `npm run dev`                                | The Vite frontend dev server                                                                                                         |

`make stacks` lists the stacks. `make help` lists every target.

A ticket's plan lives in `plans/platform/KS-<NNN>/` until its knowledge is in the wiki.
