# Headless Harness Server

Cloud mode is the headless server. It runs the engineering harness for a team. No person has a shell on it. It clones the team's
repositories, runs the coding CLIs as one service identity, and takes decisions from the board and the chat bot.
[Cloud deployment](cloud-deployment.md) covers OAuth2Proxy, Postgres and the network. This page covers the
image, the workspaces file and the harness settings.

## The Image

The image is `deploy/docker/image/kode-stream/Dockerfile`, one image for every mode. It holds Kode Stream, Git, curl,
bash, Node 24, Claude Code (`claude`) and Codex (`codex`). Each CLI is pinned by version in an `ARG`
(`CLAUDE_CODE_VERSION`, `CODEX_VERSION`). OpenCode is not in it.

The user is uid 10001, with shell `/bin/bash` and home `/home/kode-stream`, which it owns. Both CLIs keep their state
under the home. The data directory is `/var/lib/kode-stream`.

The harness runs each workspace's tests, so the workspace's toolchain must be in the image. `RUNTIME_BASE` names the
runtime stage's base image, `debian:bookworm-slim` by default. Pass any apt-based image that holds the toolchain:

```bash
docker build --file deploy/docker/image/kode-stream/Dockerfile \
  --build-arg RUNTIME_BASE=eclipse-temurin:25-jdk@sha256:<digest> --tag kode-stream:jdk .
```

`make image-check` builds both bases and runs each tool as uid 10001. It probes the host's native platform only.

The image holds no credential and no workspace. The deployment passes each credential as an environment variable.
Codex's sandbox needs unprivileged user namespaces, which a container runtime may refuse.

## Environment

| Variable                                  | Value                                                                    |
|-------------------------------------------|--------------------------------------------------------------------------|
| `KODE_STREAM_MODE`                        | `cloud`                                                                  |
| `KODE_STREAM_WORKSPACES_FILE`             | Required. The path of the workspaces file                                |
| `KODE_STREAM_HARNESS_BOT_TOKEN`           | The bearer token of the chat bot's routes                                |
| `KODE_STREAM_HARNESS_BOT_WEBHOOK_URL`     | Where the harness posts its events                                       |
| `KODE_STREAM_HARNESS_BOT_WEBHOOK_SECRET`  | The key of each post's HMAC signature                                    |
| `KODE_STREAM_HARNESS_DAILY_BUDGET_USD`    | Optional. No agent run starts once the day's billed cost reaches it      |
| `GITHUB_TOKEN` or `BITBUCKET_TOKEN`       | The token Git and the pull-request adapter use for the provider          |
| The variable a `jira` connection names    | The Jira token of that workspace                                         |
| One engine credential per engine          | See the table below                                                      |

The workspaces file declares each workspace: its id, name, remote URL, default branch, folders, Jira connection,
Knowledge setting and harness settings. The harness settings take the shape of `.kode-stream/settings.yaml`. An unknown
key fails start. A remote URL never holds a token.

`kode-stream workspaces check <file>` loads a workspaces file with the server's loader and prints what each workspace
declares. It contacts no remote. It exits non-zero on a file the server would stop on, and on a `jira` source in a
workspace with no `jira` connection. Run it in the image a deployment installs, before the install.

A `jira` source needs the workspace's `jira` connection. The connection names the variable that holds the token, and
the deployment passes that variable to the server. `knowledge.enabled` turns the Knowledge view on for the folders
shown in it.

```yaml
version: 1
workspaces:
  - id: shop
    name: Shop
    remoteUrl: https://github.com/team/shop.git
    defaultBranch: main
    folders:
      - {path: plans, shownIn: [workstream]}
      - {path: wiki, shownIn: [knowledge]}
    jira:
      deploymentType: cloud
      baseUrl: https://team.atlassian.net
      projectKey: SHOP
      accountEmail: bot@team.example
      tokenEnvVar: JIRA_API_TOKEN
    knowledge: {enabled: true}
    harness:
      autoStart: true
      askQuestions: false
      tests: [make verify]
      sources:
        - {kind: jira, enabled: true, query: project = SHOP AND status = Ready}
      models:
        planner: {engine: claudecode, model: opus}
```

`autoStart: true` starts each task the sources find. `askQuestions: false` lets a run go on with nobody to answer: an
agent takes the best option itself, and its choices show at plan approval and at Review. A person still approves the
plan.

## Engine Credentials

Each engine a workspace uses needs exactly one credential. None, or more than one, stops that engine, and the board's
**Needs you** names the engine and the variables found.

| Engine      | One of                                                                                                                      | Cost      |
|-------------|-----------------------------------------------------------------------------------------------------------------------------|-----------|
| Claude Code | `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX` | Estimated for `CLAUDE_CODE_OAUTH_TOKEN`, else billed |
| Codex       | `OPENAI_API_KEY`                                                                                                            | Billed    |
| OpenCode    | `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`                                                                                       | Billed    |

The daily budget counts billed cost only.

## Rotate An Engine Credential

A credential the provider refuses stops its engine. The harness sends `engine.unavailable` to the chat bot and starts
no run on that engine until a restart. Queued agent runs wait.

1. Create the new credential at the provider.
2. Replace the variable's value in the deployment's secret store.
3. Restart the server. It clears the stop and starts the queued runs.
4. Revoke the old credential.

## Try It On One Machine

`make up STACK=cloud` runs Cloud mode with the harness sandbox and a fake engine. See
[the local Cloud stack](docker/local/cloud-mode/README.md).
