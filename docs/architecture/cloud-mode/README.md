# Cloud Mode Architecture

Cloud mode is the headless server. It clones the workspaces that its workspaces file declares, runs the harness in
them, and serves a board where people read and decide. It authenticates people through OAuth2Proxy and stores shared
app state in SQLite in its data directory, or in Postgres when `KODE_STREAM_DATABASE_URL` is set.

```mermaid
flowchart TB
  browser[Authenticated browser] --> gateway[OAuth2Proxy / identity provider]
  bot[Chat bot] -->|Bearer token| api
  gateway --> api[Kode Stream Cloud API]
  api --> store[(SQLite or Postgres\napp-owned state)]
  file[Workspaces file] --> hosted[Hosted workspaces\ncloned and owned by the server]
  api --> hosted
  api --> harness[Harness]
  harness --> engine[Coding CLI in a worktree]
  engine --> hosted
  hosted -->|Hand off pushes a branch| remote[Git host]
```

Sources: [cloud-mode.mmd](cloud-mode.mmd), [postgres-storage.mmd](postgres-storage.mmd).

Start requirements, roles and what Cloud can do are in the
[Cloud runtime reference](../../../wiki/platform/cloud-runtime-reference.md). Environment,
authentication, troubleshooting and upgrades are in [Cloud deployment](../../../deploy/cloud-deployment.md). The harness
setup is in [Headless harness](../../../deploy/headless-harness.md).
