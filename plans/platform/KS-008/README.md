# KS-008: Provider profiles

## Overview

A coding CLI reaches a model in more than one way: a subscription sign-in, an API key, a gateway with its own address,
or a cloud provider. Kode Stream knows one credential per engine, by a fixed variable name. This ticket adds the
**provider profile**: one named way for one engine to reach a model. A profile is declared in a file of the catalog,
its credential comes from one providers file, and a role of the harness or a terminal picks a profile by its id.

```text
catalog (in the binary)          providers file (the environment's secret)        who picks
profiles/claude-api.yaml    ◀──  claude-api:          {apiKey: ...}          ◀──  harness.models.<role>.profile
profiles/claude-gateway.yaml◀──  claude-gateway:      {token: ..., baseUrl}  ◀──  the terminal's provider entry
profiles/codex-chatgpt.yaml ◀──  codex-chatgpt:       {authFile: ...}
profiles/claude-bedrock.yaml     (no entry: the profile is not available)
```

A profile without an entry in the providers file is declared and not available. Adding a provider is one entry in
one file.

## Motivating Gap

- `EngineCredentials` (`internal/harness/credentials.go`) lists the variables of each engine, and a server needs
  exactly one of them per engine. Two setups of one engine cannot exist together, such as Claude Code on a
  subscription for planning and on an API key for building.
- Codex accepts `OPENAI_API_KEY` alone. Its ChatGPT sign-in keeps a file in `CODEX_HOME`, which the server does not
  count as a credential, so a server cannot run Codex on a subscription.
- A gateway address is one process variable (`ANTHROPIC_BASE_URL`, `OPENAI_BASE_URL`). The whole server has one per
  name, so two profiles of one engine cannot use two addresses.
- OpenCode receives two key names and no declared endpoint, so a model behind an OpenAI-compatible address, such as a
  self-hosted Qwen, has no supported setup.
- Only `CLAUDE_CODE_OAUTH_TOKEN` is known as a subscription. The daily budget must know of each credential whether
  its cost is billed or an estimate.
- The terminal's providers (`internal/ai/ai_launch_service.go`) are a second list, an executable and its arguments,
  with no link to the harness's engines. A person cannot open a terminal on the setup a role uses.
- A Cloud server already keeps its secrets out of its child processes (`internal/common/environ`). It can give a
  child the variables of one profile and nothing else, once it knows which variables belong to which profile.

## Decisions

### A profile is a file of the catalog

The catalog is embedded in the binary: `internal/harness/profiles/<id>.yaml`, one file per profile, one shape.

```yaml
id: claude-gateway
engine: claudecode
billing: billed              # billed | subscription
fields:                      # what the providers file must give
  token:   {env: ANTHROPIC_AUTH_TOKEN, secret: true}
  baseUrl: {env: ANTHROPIC_BASE_URL}
env: {}                      # fixed variables, such as CLAUDE_CODE_USE_BEDROCK: "1"
files: {}                    # a field written as a file, such as CODEX_HOME/auth.json
```

| Profile               | Engine      | Fields                              | Billing      |
|-----------------------|-------------|-------------------------------------|--------------|
| `claude-subscription` | Claude Code | `token` (from `claude setup-token`) | subscription |
| `claude-api`          | Claude Code | `apiKey`                            | billed       |
| `claude-gateway`      | Claude Code | `token`, `baseUrl`                  | billed       |
| `claude-bedrock`      | Claude Code | The cloud's own credential fields   | billed       |
| `claude-vertex`       | Claude Code | The cloud's own credential fields   | billed       |
| `codex-api`           | Codex       | `apiKey`                            | billed       |
| `codex-gateway`       | Codex       | `apiKey`, `baseUrl`                 | billed       |
| `codex-chatgpt`       | Codex       | `authFile`                          | subscription |
| `opencode-anthropic`  | OpenCode    | `apiKey`                            | billed       |
| `opencode-openai`     | OpenCode    | `apiKey`                            | billed       |
| `opencode-compatible` | OpenCode    | `apiKey`, `baseUrl`, `model`        | billed       |

A new provider is a new file and a test. No code names a profile.

### One providers file holds every credential

`KODE_STREAM_PROVIDERS_FILE` names a YAML file, keyed by profile id, each entry holding that profile's fields. A
profile is **available** when every field it requires has a value. An unknown profile or an unknown field fails
start, like the workspaces file. A missing entry is not an error.

On a Cloud server the providers file is the only source. The loose credential variables in the server's environment
(`ANTHROPIC_API_KEY` and the others) are no longer read, and a server that still has one fails start, naming it.
In Local mode a person has no providers file by default: each engine then runs on the CLI's own sign-in, as it does
now, and a providers file adds profiles beside it.

### A child receives one profile

The server holds the providers file in memory. When it starts an engine it sets the variables of the role's profile,
under the engine's own names, and no other profile's. A field declared as a file is written under the engine's state
directory before the first run, and only when the file is absent, because a CLI refreshes its own sign-in file.

### A role picks a profile

`harness.models.<role>` gains `profile`. The engine follows from the profile, so a role names one or the other:
`engine` still works where exactly one profile of that engine is available, and fails start otherwise, naming the
profiles to choose from. `kode-stream workspaces check <file> --providers <file>` applies the same rule before a
deployment.

A refused credential stops its profile, not its engine. Roles on another profile of the same engine keep running, and
the board's **Needs you** names the profile and the fields found, never a value.

### The daily budget follows the profile

A run's cost counts toward the daily budget when its profile is `billed`. `subscriptionCredentials` goes.

### The terminal uses the same profiles

Interactive mode is the terminal of Local mode. A provider entry of the AI settings gains `profile`. Empty means the
CLI's own sign-in, as now. With a profile, the launch wrapper exports that profile's variables for that terminal only.
Cloud keeps no terminal (KS-003).

### Settings show what is available

Settings list every profile of the catalog with its engine, its billing and one state: available, not configured, or
stopped. The API returns field names, never values.

### The chart renders the providers file

The `kode-stream` chart gains `secrets.providers`, a map keyed by profile id, from the environment's encrypted file.
It renders the map into the Secret `kode-stream-providers`, mounts it beside the workspaces file, and refuses a
credential variable in `secrets.runtime`. The deploy script checks the workspace preset against the rendered file.

## Non-Goals

- No fallback from one profile to another inside a run.
- No per-person credential on a Cloud server. A profile belongs to the deployment.
- No terminal in Cloud mode.
- No pod or user of its own for a run. A child still runs as the server's user.
- No model catalog. A role still names its models, and the profile only says how the engine reaches them.

## Risks

- **Subscription terms.** A subscription belongs to one person. Whether a provider allows it on a shared server is
  the owner's question to settle with that provider before a deployment uses `claude-subscription` or
  `codex-chatgpt` for more than one person.
- **A refreshed sign-in file.** Codex rewrites its sign-in file when it refreshes. The file lives on the data claim,
  and the Secret only seeds it. A lost claim needs a new sign-in. P4 proves the refresh on a headless server first.
- **Cloud providers.** Bedrock and Vertex need credential files or a workload identity. P4 declares the fields the
  CLI documents and proves one of them only where an account exists.
- **OpenCode's endpoint.** A compatible endpoint is set in OpenCode's own configuration file, which the profile must
  write. P4 proves it against a local model before the profile ships.

## Glossary

| Term             | Meaning                                                   | Maps To                               |
|------------------|-----------------------------------------------------------|---------------------------------------|
| Provider profile | One named way for one engine to reach a model             | `internal/harness/profiles/<id>.yaml` |
| Catalog          | Every profile the binary declares                         | The embedded files                    |
| Providers file   | The credentials of the profiles a deployment uses         | `KODE_STREAM_PROVIDERS_FILE`          |
| Field            | One value a profile needs: a key, a token, an address     | A key of a providers file entry       |
| Available        | Every required field of the profile has a value           | The state Settings show               |
| Billing          | Whether a run's cost is billed or a subscription estimate | `billing` of the profile              |

## Documents

- [Implementation Plan](implementation-plan.md)
