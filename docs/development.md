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

`go test ./...` skips suites it cannot reach. To test the Postgres driver, point its suites at a running Postgres:

```bash
KODE_STREAM_DATABASE_URL='postgres://kode_stream:kode_stream@127.0.0.1:5432/kode_stream?sslmode=disable' make test-postgres
```

`make measure-store` runs the harness's claim loops and ten people's board reads together on one SQLite store. It
fails below 52 claims per second or above a one-second board read, and takes about a minute. See the
[storage reference](../wiki/platform/storage-reference.md).

## Run It

| Command                       | Starts                                                                                                                             |
|-------------------------------|------------------------------------------------------------------------------------------------------------------------------------|
| `make up`                     | A container nobody signs in to ([stack without sign-in](../deploy/docker/local/no-sign-in/README.md))                              |
| `make up STACK=shared-server` | A shared server with the harness sandbox and a fake engine ([shared server stack](../deploy/docker/local/shared-server/README.md)) |
| `make dev-up`                 | The server from source, in the background (`./run.sh start`)                                                                       |
| `npm run dev`                 | The Vite frontend dev server                                                                                                       |

`make stacks` lists the stacks. `make help` lists every target.

A ticket's plan lives in `plans/platform/KS-<NNN>/` until its knowledge is in the wiki.
