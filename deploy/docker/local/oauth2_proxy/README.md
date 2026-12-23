# Local Stack With `KS_AUTH_MODE=oauth2_proxy`

This stack runs a [server with sign-in](../../../cluster-deployment.md) on one machine. OAuth2Proxy is the browser entry,
Keycloak serves the login page, and SQLite holds the state. Kode Stream takes `KS_AUTH_MODE=oauth2_proxy`
and listens on a private Docker network port. It runs the harness on one hosted workspace, the harness sandbox.

## Run

```bash
make up STACK=oauth2_proxy
```

`make up STACK=oauth2_proxy` runs `run.sh`, which:

1. Builds the sandbox in `.run/oauth2_proxy/sandbox` with `scripts/harness-sandbox.sh init`, unless it exists.
   `KS_LOCAL_SANDBOX` names another folder.
2. Starts the Compose stack and waits for `http://kode-stream.localhost:4318/api/health`. A first start clones every
   hosted workspace before the server listens, so the wait lasts up to ten minutes: `KS_LOCAL_HEALTH_ATTEMPTS`
   (300) times `KS_LOCAL_HEALTH_DELAY_SECONDS` (2).
3. Turns the harness on and polls the tasks folder, then exits. The first task runs to the plan approval.

`run.sh` writes what it prints to `.run/oauth2_proxy/up.log`. The gitignored folder `.run/oauth2_proxy/` holds this
stack's files of yours: `providers.yaml`, `workspaces.yaml`, `override.yaml`, `sandbox/`, `up.log`, and `claude.env` if
you keep a Claude Code token there.

The stack holds these parts:

- The image holds Claude Code alone, and the sandbox needs no other CLI. A workspace of yours with a role on Codex needs
  `ENGINES=claudecode,codex make up STACK=oauth2_proxy`. Without it the server stops at start and names the role. See
  [the coding CLIs](../../../headless-harness.md#the-coding-clis).
- `sandbox/workspaces.yaml` is the workspaces file. It declares the sandbox, cloned from `/sandbox/remote.git`, with its
  tasks folder as the source. Its harness settings are read-only on the board.
- `sandbox/providers.yaml` is the providers file. It gives the profile `claude-api` a made-up key, so every role runs
  on that profile.
- `sandbox/fake-claude` stands in for Claude Code. It writes a plan, adds `greet/goodbye.go`, approves every review and
  spends nothing. With `askQuestions: false` on the sandbox, its Planner and Builder each record one choice. It appends
  the names of the variables it receives, never their values, to `/home/kode-stream/fake-claude-env.log`.
- The `kode-stream-data` volume is the data directory. It holds the SQLite store `kode-stream.db` and
  diagnostics.

Approve the plan on the board or through the bot. The run builds, passes its tests and waits at Review. Hand off
pushes `feature/SANDBOX-<n>-…` to the bare remote.

The bot routes skip OAuth2Proxy and take the bearer token `local-harness-bot-token`:

```bash
curl -s -H "Authorization: Bearer local-harness-bot-token" http://kode-stream.localhost:4318/api/harness/bot/approvals
```

A request gives the harness a task as text, with no file in the tasks folder:

```bash
curl -s -H "Authorization: Bearer local-harness-bot-token" -H "Content-Type: application/json" -d '{"workspaceId":"sandbox","text":"Add a goodbye to greet.","startNow":true,"idempotencyKey":"request-1","person":{"personId":"local"}}' http://kode-stream.localhost:4318/api/harness/bot/requests
```

`scripts/harness-sandbox.sh next .run/oauth2_proxy/sandbox` adds the next task, with a draft plan on
`feature/SANDBOX-<n>`. **Refresh** on the board fetches the sandbox and shows the new plan. The run starts from that
branch and continues the plan in place.

`KS_LOCAL_KEYCLOAK_PORT` moves Keycloak off port 8081 and `KS_LOCAL_PORT` moves OAuth2Proxy off port
4318 when another stack holds them. `KS_PUBLIC_URL` follows `KS_LOCAL_PORT` unless you set it. The
browser sign-in then fails, and the bot routes still work.

## Run With Claude Code

`KS_LOCAL_ENGINE=claude` runs the image's real Claude Code instead of `sandbox/fake-claude`. Each run spends
from your Claude plan, inside the harness's daily budget.

1. Run `claude setup-token` and copy the token it prints.
2. Write the providers file `.run/oauth2_proxy/providers.yaml` with one entry, `claude-subscription: {token: <token>}`.
   `KS_PROVIDERS_FILE` names another file.
3. Run `make up STACK=oauth2_proxy KS_LOCAL_ENGINE=claude`.

`compose.claude.yaml` drops the fake engine's mount and mounts your providers file in place of
`sandbox/providers.yaml`. `make up STACK=oauth2_proxy` without `KS_LOCAL_ENGINE` runs the fake
engine again.

A subscription token is for one person's own use. The stack is yours alone, so it may run on `claude-subscription`.

## Add Your Own Workspaces

`run.sh` mounts `.run/oauth2_proxy/workspaces.yaml` as the workspaces file when it exists, and
`KS_WORKSPACES_FILE` names another file. It adds `.run/oauth2_proxy/override.yaml` to the Compose files when it
exists, and `KS_LOCAL_OVERRIDE` names another file. Use them to host a repository of yours beside the sandbox,
with no change to a tracked file:

1. Copy `sandbox/workspaces.yaml` to `.run/oauth2_proxy/workspaces.yaml` and declare each workspace after the sandbox. A
   `remoteUrl` may be a path inside the container.
2. Write `.run/oauth2_proxy/override.yaml` with the mounts and variables your workspaces need. Use absolute host
   paths, because Compose resolves a relative path from this folder.

```yaml
services:
  kode-stream:
    environment:
      JIRA_API_TOKEN: ${JIRA_API_TOKEN:-}
    volumes:
      - /absolute/path/to/shop:/repos/shop:ro
```

3. Run `make up STACK=oauth2_proxy`.

A read-only mount lets the server clone and fetch the repository. Hand off cannot push to it. Compose reads a
variable such as `JIRA_API_TOKEN` from the shell that runs `make up`, so no token is in a file.

## Open It

| URL                                 | What                                       |
|-------------------------------------|--------------------------------------------|
| `http://kode-stream.localhost:4318` | The app, through OAuth2Proxy               |
| `http://keycloak.localhost:8081`    | Keycloak admin console (`admin` / `admin`) |

Use `kode-stream.localhost`, not `127.0.0.1`. The OAuth2Proxy redirect URL uses that host name.

| Username | Password | Email                | Kode Stream role |
|----------|----------|----------------------|------------------|
| `admin`  | `admin`  | `admin@example.com`  | admin            |
| `editor` | `editor` | `editor@example.com` | viewer           |
| `viewer` | `viewer` | `viewer@example.com` | viewer           |

`KS_ADMIN_USERS=admin@example.com` makes `admin` an admin. Everyone else is a viewer.

## Stop Or Reset

```bash
make down STACK=oauth2_proxy
make clean STACK=oauth2_proxy FORCE=1   # also deletes the volumes
```

Keycloak imports `keycloak/kode-stream-realm.json` only on first start. Reset after you change it.
