# Development

## Prerequisites

| Tool   | Version                     |
|--------|-----------------------------|
| Go     | 1.27.5 (pinned by `go.mod`) |
| Node   | 26 (as in CI) or 24.15+     |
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

`scripts/chat-engine-facts.sh` checks the facts about Claude Code that a chat rests on, with the installed CLI. It
prints pass or fail for each:

| Facts    | What they are about                                                                                    |
|----------|--------------------------------------------------------------------------------------------------------|
| 1 to 7   | A chat's own turns: the resume, the read tools, the refused tools, the MCP file, the stream, the brief |
| 8 to 12  | A fork of a Claude session: its history, its later turns, its rights, a fork in the middle of a turn   |
| 13, 14   | Why a chat only forks: the lost turn of a second process, and the refused resume beside a copy         |
| 15 to 18 | What the list reads: the registry file of a live process, its start time, and the transcript's lines   |
| 19 to 21 | A fork chat's first turn: its cost, its arguments together, and a first turn that was cut              |
| 22       | A later turn of a chat reads the conversation from the prompt cache                                    |
| 23 to 29 | A turn that may edit: its open input, its question to the host, the answers, the permission modes       |
| 30       | With `--long` only: a fork of a session of about 200,000 tokens                                        |

Run the script when you move to a new version of Claude Code, and after a change to a chat turn's arguments or to the
code that reads Claude sessions. `--questions` checks facts 23 to 29 only, with four turns, for about five cents. The
script needs `claude`, `git`, `jq`, `perl` and `uuidgen`.

The script makes short runs on your own Claude Code sign-in, for a few cents, so it is not part of `make verify`.
`CHAT_FACTS_MODEL` names the model, by default `haiku`. `--long` costs about 20 cents more. The script sends a turn only
to a session that it made. At the end it stops its processes and removes its files, its transcripts and what its dead
processes left in the registry. It does not start without a temporary directory of its own. See the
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
