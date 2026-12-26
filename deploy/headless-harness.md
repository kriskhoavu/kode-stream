# Harness Server

A server with sign-in runs the engineering harness for a team. No person has a shell on it. It clones the team's
repositories, runs the coding CLIs as one service identity, and takes decisions from the board and the chat bot.
[Cluster deployment](cluster-deployment.md) covers OAuth2Proxy, the store and the network. This page covers the
image, the workspaces file and the harness settings.

## The Image

The image is `deploy/docker/image/kode-stream/Dockerfile`, one image for every server. It holds Kode Stream, Git,
curl, bash, Node 26 and the coding CLIs that its build names. By default that is Claude Code (`claude`) alone.

The user is uid 10001, with shell `/bin/bash` and home `/home/kode-stream`, which it owns. Each CLI keeps its state
under the home. The data directory is `/var/lib/kode-stream`.

The harness runs each workspace's tests, so the workspace's toolchain must be in the image. `RUNTIME_BASE` names the
runtime stage's base image, `debian:bookworm-slim` by default. Pass any apt-based image that holds the toolchain:

```bash
docker build --file deploy/docker/image/kode-stream/Dockerfile \
  --build-arg RUNTIME_BASE=eclipse-temurin:25-jdk@sha256:<digest> --tag kode-stream:jdk .
```

`make image-check` builds the default image, the image on a JDK base and an image with every CLI of the manifest. It runs
each tool as uid 10001 and fails when a CLI that `ENGINES` does not name is on the path. It probes the host's native
platform only.

The image sets `KS_AUTH_MODE=oauth2_proxy` and `KS_BIND_ADDR=0.0.0.0`, so a bare image starts with
sign-in and needs its sign-in settings. `KS_AUTH_MODE=none` runs it without sign-in.

The image holds no credential and no workspace. The deployment gives each engine credential in the providers file.
In an image that holds Codex, its sandbox needs unprivileged user namespaces, which a container runtime may refuse.

### The Coding CLIs

Three things say which CLIs the image holds:

| Thing        | Where                                      | What it says                                                        |
|--------------|--------------------------------------------|---------------------------------------------------------------------|
| The manifest | `deploy/docker/image/kode-stream/engines`  | Each CLI the image can hold: engine id, command, package, version   |
| `ENGINES`    | A build argument, by default `claudecode`  | The engine ids to install, separated by commas                      |
| `KS_ENGINES` | A variable the image sets to the same list | The engines that count. Do not set it: the image knows its CLIs     |

An engine id is `claudecode`, `codex` or `opencode`. The build fails on an id outside the manifest and installs nothing.
OpenCode is not in the manifest.

```bash
docker build --file deploy/docker/image/kode-stream/Dockerfile \
  --build-arg ENGINES=claudecode,codex --tag kode-stream:codex .
```

`KS_ENGINES` decides what a server runs on:

- An unknown id stops the server at start, and stops `kode-stream workspaces check`.
- A role of the workspaces file on an engine outside the list stops both too. The message names the workspace, the role
  and the engine. A role that names a profile counts as the profile's engine, and a role the file does not name as
  Claude Code.
- The board refuses to move a role to such an engine, with the same words. A role that was on it before stays, and its
  runs wait.
- No session and no chat starts such an engine. **Settings**, under **AI tools**, says that the image does not hold it.
- Unset, as on a local server, every engine counts.

To move a CLI to a new version, change its line in the manifest. To add a CLI:

1. Add its line to the manifest. Its engine id must be an engine of the code.
2. Run `make image-check`, which builds an image with every line.
3. Add its id to `ENGINES` in the build of each image that needs it.
4. Give its provider profile in the [providers file](#provider-profiles) of each server that runs roles on it.

## Environment

| Variable                              | Value                                                                |
|---------------------------------------|----------------------------------------------------------------------|
| `KS_AUTH_MODE`                        | `oauth2_proxy`, which the image sets                                 |
| `KS_ENGINES`                          | The engines that count. The image sets it to the CLIs it holds       |
| `KS_WORKSPACES_FILE`                  | Required on a server with sign-in. The path of the workspaces file   |
| `KS_ALLOWED_REMOTES`                  | Optional. Remotes an admin may add as hosted workspaces, by comma    |
| `KS_HARNESS_BOT_TOKEN`                | The bearer token of the chat bot's routes                            |
| `KS_HARNESS_BOT_WEBHOOK_URL`          | Where the harness posts its events                                   |
| `KS_HARNESS_BOT_WEBHOOK_SECRET`       | The key of each post's HMAC signature                                |
| `KS_HARNESS_DAILY_BUDGET_USD`         | Optional. No agent run starts once the day's billed cost reaches it  |
| `GITHUB_TOKEN` or `BITBUCKET_TOKEN`   | The token Git and the pull-request adapter use for the provider      |
| The variable a Jira integration names | The Jira token of that integration                                   |
| `KS_PROVIDERS_FILE`                   | The providers file: the credentials of the provider profiles in use  |
| `KS_CHILD_ENV`                        | Optional. More variable names a child process keeps, comma-separated |

The workspaces file declares the server's integrations and each workspace: its id, name, remote URL, default branch,
folders, Jira connection, Knowledge setting and harness settings. It works on every server. A server without sign-in clones the declared
workspaces beside the ones people register in the browser. A declared workspace is hosted: it takes no terminal, AI
session, Git, write, runtime or verification action on any server. The harness settings take the shape of
`.kode-stream/settings.yaml`. An unknown key fails start. A remote URL never holds a token.

`kode-stream workspaces check <file>` loads a workspaces file with the server's loader and prints what each workspace
declares. It contacts no remote. It exits non-zero on a file the server would stop on, and on a `jira` source in a
workspace with no `jira` connection. It also exits non-zero on a role whose engine the image does not hold. With
`--providers <file>` it also prints the profile each role runs on, and exits non-zero on a role whose profile is
unknown or not configured, as the server does at start. Run it in the image a deployment installs, before the install:

```bash
kode-stream workspaces check /etc/kode-stream/workspaces.yaml --providers /etc/kode-stream-providers/providers.yaml
```

`integrations.jira` declares each Jira site once, under an id: its type, base URL, account and the variable that holds
its token. The deployment passes that variable to the server. A workspace's `jira` names an integration and the
workspace's project. A workspace may instead hold a whole connection of its own, with the integration's fields beside
`projectKey`. A `jira` source needs the workspace's `jira`. `knowledge.enabled` turns the Knowledge view on for the
folders shown in it.

```yaml
version: 1
integrations:
  jira:
    team:
      deploymentType: cloud
      baseUrl: https://team.atlassian.net
      accountEmail: bot@team.example
      tokenEnvVar: JIRA_API_TOKEN
workspaces:
  - id: shop
    name: Shop
    remoteUrl: https://github.com/team/shop.git
    defaultBranch: main
    folders:
      - {path: plans, shownIn: [workstream]}
      - {path: wiki, shownIn: [knowledge]}
    jira: {integration: team, projectKey: SHOP}
    knowledge: {enabled: true}
    harness:
      autoStart: true
      askQuestions: false
      tests: [make verify]
      sources:
        - {kind: jira, enabled: true, query: project = SHOP AND status = Ready}
      models:
        planner: {engine: claudecode, model: opus}
        coder: {profile: codex-api, model: gpt-5}
```

This `coder` needs an image whose `ENGINES` names `codex`.

`autoStart: true` starts each task the sources find. `askQuestions: false` lets a run go on with nobody to answer: an
agent takes the best option itself, and its choices show at plan approval and at Review. A person still approves a
plan that the Planner wrote.

## Adding A Repository

`KS_ALLOWED_REMOTES` lists the remotes an admin may add as hosted workspaces, separated by commas. The workspaces file
still declares its own. Empty, the server adds none.

Each entry is an HTTP or HTTPS URL: a host, an owner, one repository, or a Bitbucket Data Center project such as
`https://git.example.com/projects/SHOP`. An entry holds every repository below it, and only at a whole path part:
`/team` does not hold `/team-other`.

On a server with sign-in, an admin opens **Workspaces**, then **Add workspace**, and gives the repository's URL, a
name and the folders that hold its plans or knowledge. The URL is a clone URL or a Bitbucket Data Center repository
page (`/projects/<key>/repos/<name>`). The server clones in the background, and the list shows the clone until the
workspace is ready, or why it is not.

A server without sign-in keeps its own **Add workspace**, which registers a path or clones any remote. There the
route `POST /api/hosted-workspaces` adds a hosted workspace.

- The workspace is hosted, with the limits of a declared one, and clones with the same token.
- Its id follows its name, so a second workspace of one repository takes another name.
- It follows the remote's default branch unless the admin names one.
- Its record is in the store, so the server fetches it again at each start. A workspace whose remote left the list
  keeps its record and is not fetched.
- The board sets its harness. No file declares it.
- It may use a Jira integration of the workspaces file for its own project. The form offers each integration by its id
  and host, and the server takes the base URL, the account and the token's variable from the file. The browser sets
  none of them, because a connection that named any variable and any host could send a secret of the server away. A
  server whose file declares no Jira integration offers none. The workspace follows its integration at each start,
  and has no Jira once the file declares that integration no more.
- An admin removes it with its checkout, with **Remove** on the workspace. Only the workspaces file removes a
  workspace it declares.

## Provider Profiles

A provider profile is one way for one engine to reach a model. The catalog is built into the server, one file per
profile under `internal/harness/profiles/`. A profile names its engine, its billing, and the fields it needs.

| Profile               | Engine      | Fields                       | What the engine receives                                      | Billing      |
|-----------------------|-------------|------------------------------|---------------------------------------------------------------|--------------|
| `claude-subscription` | Claude Code | `token`                      | `CLAUDE_CODE_OAUTH_TOKEN`                                     | subscription |
| `claude-api`          | Claude Code | `apiKey`                     | `ANTHROPIC_API_KEY`                                           | billed       |
| `claude-gateway`      | Claude Code | `token`, `baseUrl`           | `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`                  | billed       |
| `codex-api`           | Codex       | `apiKey`                     | `OPENAI_API_KEY`                                              | billed       |
| `codex-gateway`       | Codex       | `apiKey`, `baseUrl`          | `OPENAI_API_KEY`, `OPENAI_BASE_URL`                           | billed       |
| `opencode-anthropic`  | OpenCode    | `apiKey`                     | `ANTHROPIC_API_KEY`                                           | billed       |
| `opencode-openai`     | OpenCode    | `apiKey`                     | `OPENAI_API_KEY`                                              | billed       |
| `opencode-compatible` | OpenCode    | `apiKey`, `baseUrl`, `model` | `OPENCODE_COMPATIBLE_API_KEY`, `OPENCODE_CONFIG` and its file | billed       |

`claude-subscription` takes the token `claude setup-token` prints. A subscription is for one person's own use: a server
that several people use runs on an API key profile, such as `claude-api`.

A gateway profile sends the engine to an address that speaks the provider's API, such as an LLM gateway. Its `baseUrl`
is the address the CLI calls: without `/v1` for Claude Code, with it for Codex. `opencode-compatible` reaches any
endpoint that speaks the OpenAI chat completions API, such as a self-hosted model. At each run it writes OpenCode's
configuration, with the address and the model, to `profiles/opencode-compatible/opencode.json` under the data
directory. The configuration names the key's variable, never its value. A role on it names its model as
`compatible/<model>`.

The providers file maps each profile id to its fields. An unknown profile or an unknown field stops start, and the
message names it, never a value. A profile without an entry is not configured. Adding a provider is one entry:

```yaml
claude-api:
  apiKey: <key>
codex-api:
  apiKey: <key>
```

A profile is in one of three states:

| State          | Meaning                                                              |
|----------------|----------------------------------------------------------------------|
| available      | The providers file gives every required field                        |
| not configured | The providers file has no entry for the profile, or lacks a field    |
| stopped        | The provider refused the credential. The profile waits for a restart |

A role names a profile (`harness.models.<role>.profile`) or an engine, never both. A server with sign-in stops at start
when a role of its workspaces file has no available profile, or names only an engine with several. The server reads
the providers file once, at start. A server with sign-in stops while a profile's variable, such as `ANTHROPIC_API_KEY`, is in
its own environment. On a server without sign-in, a role with no profile runs on the CLI's own sign-in. The wiki's
[harness page](../wiki/platform/harness.md#where-it-runs) explains how a role resolves its profile, what a refused
credential stops and how the daily budget counts a profile.

## What A Child Process Can Reach

The server starts three kinds of child process: an engine CLI, a workspace's verification commands, and Git. The first
two run the repository's code, so a server with sign-in treats every child as untrusted.

| Protection            | Rule                                                                        |
|-----------------------|-----------------------------------------------------------------------------|
| Sealed environment    | At start the server empties its environment of all but a build's needs      |
| What a child inherits | A short list of names, given below. Never a `KS_*` setting                  |
| Hidden memory         | No process of the same user reads the server through `/proc`                |
| Provider profile      | An engine receives the variables of its run's profile and of no other       |
| Git token             | Only `git fetch` and `git push` receive it, and it goes to one host         |
| Git hooks             | The server's Git runs no hook and no monitor a checkout names               |
| Signed identity       | The API takes an identity only with OAuth2Proxy's signature                 |
| Protected paths       | `.git/`, `.claude/`, `.github/workflows/` and the like never reach a commit |
| Scope                 | What a verification command writes outside the scope is reverted            |

A child inherits `PATH`, `HOME`, the locale, the proxy and certificate variables, the Git identity, Git's `GIT_CONFIG_*`
variables and the toolchain homes such as `JAVA_HOME` and `GOPATH`. `KS_CHILD_ENV` adds names. The protected paths are `.git/`,
`.harness/`, `.claude/`, `.kode-stream/` and `.github/workflows/`.

These limits remain, because every child runs as the server's user in the server's container:

- An engine holds its profile's credential, and so does the code its tools run. Give the credential a spending limit.
- A child reads the workspaces file and the providers file, because both are mounted for the server's user. It reads
  every profile's credential there, so give each one a spending limit.
- A child reads and writes every file under the data directory and the home directory, so one workspace's agent can
  read another workspace's checkout.
- A child that rewrites a checkout's Git configuration can still make a later `git push` send the token elsewhere.
  Give the token rights on the workspaces' repositories only, and protect their default branches.
- A child has the server's network. Limit the pod's egress where the cluster allows a NetworkPolicy.

## Rotate A Profile's Credential

A credential the provider refuses stops its profile. The harness sends `engine.unavailable` with the engine, the
profile and the fields found, and starts no run on that profile until a restart. Queued agent runs wait.

1. Create the new credential at the provider.
2. Replace the field's value in the providers file in the deployment's secret store.
3. Restart the server. It clears the stop and starts the queued runs.
4. Revoke the old credential.

## Try It On One Machine

`make up STACK=oauth2_proxy` runs a server with sign-in, the harness sandbox and a fake engine. See
[the `oauth2_proxy` stack](docker/local/oauth2_proxy/README.md).
