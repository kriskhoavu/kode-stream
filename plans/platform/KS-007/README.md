# KS-007: Kode Stream in the platform release

## Overview

The platform's release builds Kode Stream as `fen-kode-stream`, and nothing installs it. This ticket adds a chart that
runs Kode Stream in Cloud mode, and a workspace preset: the workspaces an environment hosts, declared in that
environment's values and rendered into the workspaces file at install.

Kode Stream keeps the platform's three jobs. It gets no pipeline and no registry of its own.

```text
fen-build    image fen-kode-stream:nightly-<v> (exists) + chart kode-stream at <v> (new)
fen-promote  the same digests, test-<v>, then <v> (no change)
fen-deploy   the tenant's values: kode-stream.workspaces ──▶ Secret kode-stream-workspaces
                                                              └▶ /etc/kode-stream/workspaces.yaml in the pod
```

## Motivating Gap

- `scripts/ci/images.sh` in the deployment repository builds `fen-kode-stream`, and `FEN_CHARTS` names no chart for
  it. The tenant's umbrella chart has no dependency that would install it.
- Cloud mode needs a proxy that signs people in, Postgres, a workspaces file and a volume for the checkouts
  (`deploy/cloud-deployment.md`). Only the local Compose stack wires these together.
- A workspaces file names repository URLs and a Jira site. Those are facts of one site. The image is built from a
  public repository and holds no workspace, so the file must come from the environment.
- A file with an unknown key stops the server at start (`internal/workspace/hosted/file.go`). With one replica that is
  an outage, and nothing checks the file before the install.

## Decisions

### One chart, in the one release

- The chart is `helm/kode-stream` in the deployment repository. `fen-build` publishes it with every other chart, at the
  same version.
- A tenant adds it to its umbrella chart with `condition: kode-stream.enabled`. An environment that does not set
  `kode-stream.enabled: true` installs nothing of it.
- `fen-deploy` needs no new parameter. The FEN image follows `global.imageTag`.

### The pod

One Deployment, `kode-stream`, with one replica and the `Recreate` strategy. The harness keeps its runs in one
process, and the data claim is read-write-once.

| Container      | Image                                  | Listens on        | Reached by                          |
|----------------|----------------------------------------|-------------------|-------------------------------------|
| `kode-stream`  | `fen-kode-stream` at `global.imageTag` | 4317, in the pod  | The proxy, and the kubelet's probes |
| `oauth2-proxy` | Third-party, pinned by digest          | 4180, the Service | The Ingress, and the chat bot       |

- The Service exposes only the proxy's port. The app trusts identity headers from `127.0.0.1/32` only, so a pod that
  calls port 4317 directly gets no identity.
- The proxy skips sign-in for `GET /api/health` and for the bot routes, and leaves `Authorization` alone, as
  `deploy/cloud-deployment.md` requires.
- The server clones every workspace before it listens. The startup probe allows 20 minutes. `fen-deploy` waits 15
  minutes, so a first install with a large repository may report a timeout while the clone still runs.
- The agents and each workspace's tests run in the `kode-stream` container. Its limits must hold one test run of the
  largest workspace.

### Storage

| Store    | Object                                        | Holds                                                   |
|----------|-----------------------------------------------|---------------------------------------------------------|
| Postgres | StatefulSet `kode-stream-postgres`, one claim | Workspace records, runs, approvals, settings, audit     |
| Data     | Claim `kode-stream-data`, read-write-once     | `/var/lib/kode-stream`: the hosted checkouts, worktrees |
| Home     | The data claim, sub-path `home`               | `/home/kode-stream`: CLI state and build caches         |

- Postgres is the chart's own, a third-party image pinned by digest, as in the context-cellar chart. The chart
  composes `KODE_STREAM_DATABASE_URL` from `secrets.postgres`.
- Nothing backs these up. A lost Postgres claim loses the run history. A lost data claim is cloned again at start.

### The workspace preset

An environment declares its workspaces under `kode-stream.workspaces`, a map keyed by workspace id. A map merges
across values files, and a list does not, so the encrypted file can add one field to one workspace.

```yaml
kode-stream:
  enabled: true
  workspaces:
    shop:
      name: Shop
      remoteUrl: https://git.example.com/scm/team/shop.git
      defaultBranch: master
      folders:
        - {path: plans, shownIn: [workstream]}
        - {path: wiki, shownIn: [knowledge]}
      knowledge: {enabled: true}
      jira: {deploymentType: cloud, projectKey: SHOP, tokenEnvVar: JIRA_API_TOKEN}
      harness:
        autoStart: false
        askQuestions: true
        sources:
          - {kind: jira, enabled: true, query: project = SHOP AND status = Ready}
  site:                     # from the encrypted file
    jira:
      shop: {baseUrl: https://team.atlassian.net, accountEmail: bot@team.example}
```

- The chart renders the map as the workspaces file, sorted by id, into the Secret `kode-stream-workspaces`, mounted
  read-only at `/etc/kode-stream/workspaces.yaml`. It is a Secret because it holds site hosts.
- Each entry has the shape of one workspace of the workspaces file (`deploy/headless-harness.md`). The chart adds
  nothing to it but `site.jira.<id>` and, when set, `site.remoteUrl.<id>`.
- The Deployment carries the file's checksum. A changed preset restarts the pod, which reads the file at start.
- The render fails when: no workspace is declared; a workspace has no `remoteUrl`; a `remoteUrl` holds a user and a
  password; a `jira` source has no `jira` connection; a `tokenEnvVar` names a variable that `secrets.runtime` lacks.
- The local Cloud stack reads the same file shape (`.run/cloud-workspaces.yaml`), so a preset can be tried on one
  machine first.

### Checking a preset before the install

`kode-stream workspaces check <file>` loads a workspaces file with the server's own loader and prints each workspace
with its declared parts. It exits non-zero on the error the server would stop with. The tenant's deploy script runs
it in the `fen-kode-stream` image of the tag it installs, on the rendered file, before `helm upgrade`. This follows
the tenant packs, which the gateway image of the same tag renders.

### Settings and secrets

The chart sets every setting it can derive: the mode, the auth mode, the bind address, the data directory, the
storage option and driver, the migrations mode, the workspaces file and the trusted proxy range. It refuses the same
keys in `secrets.runtime`.

| Values key         | Holds                                                                                   | Encrypted |
|--------------------|-----------------------------------------------------------------------------------------|-----------|
| `publicUrl`        | The browser URL. The proxy's redirect URL derives from it                               | No        |
| `ingress`          | `enabled`, `host`, `className`, `tlsSecretName`, `annotations`, `from`                  | No        |
| `dailyBudgetUsd`   | `KODE_STREAM_HARNESS_DAILY_BUDGET_USD`                                                  | No        |
| `site.oidcIssuer`  | The realm's issuer URL                                                                  | Yes       |
| `site.adminUsers`  | `KODE_STREAM_ADMIN_USERS`                                                               | Yes       |
| `site.jira`        | Each workspace's Jira `baseUrl` and `accountEmail`                                      | Yes       |
| `secrets.runtime`  | Cookie secret, bot token, webhook secret, Git token, Jira token, the engine credentials | Yes       |
| `secrets.proxy`    | The proxy's client secret and cookie secret                                             | Yes       |
| `secrets.postgres` | The database password                                                                   | Yes       |

- `site` and `secrets` are keys the tenant's SOPS rule already encrypts. The rule does not change.
- Each engine a preset names needs exactly one credential in `secrets.runtime`
  (`deploy/headless-harness.md`, **Engine Credentials**).

### Identity

- The proxy signs people in with a confidential client, `kode-stream`, in the platform's realm. The tenant's Keycloak
  chart creates it beside the console's client, with the redirect URL `<publicUrl>/oauth2/callback`.
- `site.adminUsers` names the admins. Every other person of the realm is a viewer, who reads the board and cannot run
  the harness.

### Network

- With `networkPolicies.enabled`, the pod accepts the Ingress controller (`ingress.from`) and the chat bot on the
  proxy's port, and nothing on 4317.
- Egress is DNS, Postgres, and the ports the values name: the Git host, Jira, the identity provider, the model
  provider and the package registries the tests fetch from.

### Resources

| Part                    | Requests   | Limits      | Claim |
|-------------------------|------------|-------------|-------|
| `kode-stream` container | 250m, 1Gi  | 2, 4Gi      | 10Gi  |
| `oauth2-proxy`          | 20m, 64Mi  | 200m, 128Mi | None  |
| `kode-stream-postgres`  | 50m, 128Mi | 500m, 512Mi | 1Gi   |

These are the chart's defaults. An environment sizes them, and its namespace quota must cover them. The deployment
repository's quota check and the tenant's verify script both count the new workloads and claims.

## Non-Goals

- No pipeline, registry or version of Kode Stream's own.
- No chat bot commands and no webhook receiver. The chart only passes `KODE_STREAM_HARNESS_BOT_WEBHOOK_URL` when the
  values set it.
- No pod per run. Agents and tests stay in the server's pod.
- No second replica and no backup.
- No change to Local mode or to the local Cloud stack.

## Risks

- **Quota.** The defaults add about 4.6 Gi of memory limits and 11 Gi of storage. An environment whose quota cannot
  grow cannot turn the chart on.
- **The Git token.** A hosted clone signs in to a Bitbucket host as `x-token-auth` with `BITBUCKET_TOKEN`
  (`internal/workspace/hosted/sync.go`). The first install proves that the site's server accepts it.
- **The proxy image.** The chart pins one that the pull registry serves. The digest is recorded when the chart is
  written.
- **The engine credential.** Which engine an environment can pay for is the environment owner's decision, taken
  before the first install.

## Glossary

| Term             | Meaning                                                              | Maps To                              |
|------------------|----------------------------------------------------------------------|--------------------------------------|
| Workspace preset | The workspaces an environment hosts, as values                       | `kode-stream.workspaces`             |
| Workspaces file  | The file the server reads at start                                   | `KODE_STREAM_WORKSPACES_FILE`        |
| Site fact        | A value that names one site: a host, a project, a person             | `kode-stream.site`                   |
| Umbrella chart   | The tenant's chart that installs every platform chart as one release | The tenant repository's `Chart.yaml` |
| Proxy            | OAuth2Proxy, the only entry to the pod                               | Container `oauth2-proxy`             |

## Documents

- [Implementation Plan](implementation-plan.md)
