# Runtime Architecture

One binary serves every server. Three settings describe it: `KODE_STREAM_AUTH_MODE` says whether people sign in,
`KODE_STREAM_DISABLE` turns capabilities off, and `KODE_STREAM_WORKSPACES_FILE` declares hosted workspaces. Every
server keeps its own state in one store.

```mermaid
flowchart TB
  person[Browser] -->|no sign-in| api[Kode Stream server]
  person -->|sign-in| gateway[OAuth2Proxy / identity provider]
  gateway -->|signed identity| api
  bot[Chat bot] -->|Bearer token| api
  api --> store[(Store\nkode-stream.db)]
  api --> registered[Registered workspaces\nno sign-in only]
  file[Workspaces file] --> hosted[Hosted workspaces\ncloned and owned by the server]
  api --> hosted
  api --> harness[Harness]
  harness --> engine[Coding CLI in a worktree]
  engine --> hosted
  hosted -->|Hand off pushes a branch| remote[Git host]
```

Sources: [runtime.mmd](runtime.mmd), [store.mmd](store.mmd).

## Without Sign-In

`KODE_STREAM_AUTH_MODE=none` is the default. Whoever reaches the server acts as an admin. The server binds to
`127.0.0.1` by default and reads and writes registered repositories on the same machine. Every capability is on, minus
what `KODE_STREAM_DISABLE` turns off. Use it for direct work with files, Git, terminals, AI, runtime commands and
verification. A workspaces file adds hosted workspaces beside the registered ones.

```bash
kode-stream serve -port 4317
```

The Docker variant runs the server and tools in a container and mounts the host repository at `/workspace`. See the
[stack without sign-in](../../../deploy/docker/local/no-sign-in/README.md).

## Shared Server

`KODE_STREAM_AUTH_MODE=oauth2_proxy` makes a shared server. People sign in through OAuth2Proxy, and the server takes an
identity only with the proxy's signature. It clones the workspaces its workspaces file declares, runs the harness in
them, and serves a board where people read and decide. It turns off terminal, AI, Git, write, host, verification and
workspace registration for every role. `KODE_STREAM_DISABLE` turns more off, and each person's role limits the rest.

A hosted workspace takes what a shared server takes, on every server.

Start requirements, roles and capabilities are in the
[shared server reference](../../../wiki/platform/cloud-runtime-reference.md). Environment, authentication, the
Kubernetes shape and upgrades are in [shared server deployment](../../../deploy/cloud-deployment.md). The harness setup
is in [Harness server](../../../deploy/headless-harness.md).

## The Store

The store is one SQLite file, `kode-stream.db` in the data directory. It holds the workspace registry, derived indexes,
audit events, navigation, settings, Canvas layouts and harness runs. It never holds repository files or Git history.
The store opens four connections with write-ahead logging, so it needs a local disk or block storage, not a network
file system.

On its first start over a data directory written by an earlier release, the server imports that directory's files
into the store and leaves them in place. Files, import and backup are in the
[storage reference](../../../wiki/platform/storage-reference.md).
