# Shared Server Architecture

A shared server runs with `KODE_STREAM_AUTH_MODE=oauth2_proxy`. It authenticates people through OAuth2Proxy, clones
the workspaces that its workspaces file declares, runs the harness in them, and serves a board where people read and
decide. It stores shared app state in SQLite in its data directory, or in Postgres when `KODE_STREAM_DATABASE_URL` is
set. The capability model decides what runs: a shared server turns off terminal, AI, Git, write, host,
verification and workspace registration for every role. `KODE_STREAM_DISABLE` turns more off, and each person's role
limits the rest.

```mermaid
flowchart TB
  browser[Authenticated browser] --> gateway[OAuth2Proxy / identity provider]
  bot[Chat bot] -->|Bearer token| api
  gateway --> api[Kode Stream API]
  api --> store[(SQLite or Postgres\napp-owned state)]
  file[Workspaces file] --> hosted[Hosted workspaces\ncloned and owned by the server]
  api --> hosted
  api --> harness[Harness]
  harness --> engine[Coding CLI in a worktree]
  engine --> hosted
  hosted -->|Hand off pushes a branch| remote[Git host]
```

Sources: [cloud-mode.mmd](cloud-mode.mmd), [postgres-storage.mmd](postgres-storage.mmd).

Start requirements, roles and what a shared server can do are in the
[shared server reference](../../../wiki/platform/cloud-runtime-reference.md). Environment, authentication,
troubleshooting and upgrades are in [shared server deployment](../../../deploy/cloud-deployment.md). The harness setup
is in [Harness server](../../../deploy/headless-harness.md).
