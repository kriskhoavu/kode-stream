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

`scripts/chat-engine-facts.sh` checks the seven facts about Claude Code that a chat rests on, with the installed CLI.
It prints pass or fail for each. Run it when you move to a new version of Claude Code, and after a change to a chat
turn's arguments. It needs `claude`, `jq`, `perl` and `uuidgen`. It makes nine short runs on your own Claude Code
sign-in and costs a few cents, so it is not part of `make verify`. `CHAT_FACTS_MODEL` names the model, by default
`haiku`. The script removes its files and its transcripts at the end. See the
[chat reference](../wiki/domains/workspace/reference/chat-reference.md).

## Themes

No colour lives in a rule. Every rule reads a role token (`--surface`, `--accent`, `--success`…), and
`web/src/styles/tokens.test.ts` fails on a colour outside the two token blocks of `web/src/styles/app.css` and
`web/src/styles/themes/`. The token blocks hold the default theme, `lattice`, so the console's vendored tokens stay
one extraction.

To add a theme:

1. Copy `web/src/styles/themes/neon.css` to `<theme>.css`, set every value for both modes, and import it in `app.css`.
2. Add the id, name, description, band and preview swatches to `web/src/app/theme.ts`.
3. Run `npm test`. `web/src/styles/themes/contrast.test.ts` holds every text pair of every theme at 4.5:1 and the
   focus ring at 3:1, and `web/src/app/theme.test.ts` holds the swatches equal to the file.

See [appearance](../wiki/domains/workspace/concepts/appearance.md).

## Run It

| Command                      | Starts                                                                                                                               |
|------------------------------|--------------------------------------------------------------------------------------------------------------------------------------|
| `make up`                    | A container nobody signs in to ([`none` stack](../deploy/docker/local/none/README.md))                                               |
| `make up STACK=oauth2_proxy` | A server with sign-in, the harness sandbox and a fake engine ([`oauth2_proxy` stack](../deploy/docker/local/oauth2_proxy/README.md)) |
| `make dev-up`                | The server from source, in the background (`./run.sh start`)                                                                         |
| `npm run dev`                | The Vite frontend dev server                                                                                                         |

`make stacks` lists the stacks. `make help` lists every target.

A ticket's plan lives in `plans/platform/KS-<NNN>/` until its knowledge is in the wiki.
