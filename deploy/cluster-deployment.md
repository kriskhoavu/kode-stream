# Cluster Deployment

A server with sign-in is Kode Stream with `KS_AUTH_MODE=oauth2_proxy`: people sign in through OAuth2Proxy.
OAuth2Proxy is the public endpoint. It sends users to Keycloak and forwards identity headers to Kode Stream. Kode
Stream listens on a private port, stores metadata in its store, one SQLite file in its data directory, and runs the
harness in the hosted workspaces. What a server with sign-in can do is in the
[sign-in reference](../wiki/platform/sign-in-reference.md). The image, the workspaces file and the harness
settings are in [Harness server](headless-harness.md). To try it on one machine, use the
[`oauth2_proxy` stack](docker/local/oauth2_proxy/README.md).

## Rules Of A Server With Sign-In

Every server with sign-in keeps these rules. No setting turns one off.

| Rule               | Detail                                                                                                      |
|--------------------|-------------------------------------------------------------------------------------------------------------|
| Identity           | Counts only from a trusted proxy range, with the proxy's signature. No header names a role                  |
| Roles              | A viewer reads. An editor also runs the harness. An admin also administers                                  |
| Fixed capabilities | Terminal, AI session, Git, write, host, verification, browser registration and chat are off for every role  |
| Workspaces         | Hosted only: declared in the workspaces file, or added by an admin from `KS_ALLOWED_REMOTES`                |
| Jira               | The browser names an integration and a project key. The file gives the host, account and token variable     |
| Engine credentials | From the providers file only. One in the server's environment stops start                                   |
| Child processes    | A sealed environment and hidden memory. One profile for an engine. The Git token for fetch and push only    |
| Start checks       | A missing sign-in setting, an unknown key, a remote it cannot parse or a role without a profile stops start |
| Engines            | A role on an engine the image does not hold stops start                                                     |

`KS_DISABLE` has one use there: `harness` turns the harness off. The settings a deployment chooses are in the
environment table below.

Every child process still runs as the server's user in the server's container.
[Harness server](headless-harness.md#what-a-child-process-can-reach) lists what a child reaches.

## Environment

| Variable                           | Purpose                                                                               |
|------------------------------------|---------------------------------------------------------------------------------------|
| `KS_AUTH_MODE=oauth2_proxy`        | A server with sign-in. The image sets it. `app_oidc` or another value fails start     |
| `KS_DISABLE`                       | Optional. Comma-separated capabilities to turn off. An unknown name fails start       |
| `KS_ENGINES`                       | The engines that count. The image sets it. See [Harness server](headless-harness.md)  |
| `KS_TRUSTED_PROXY_CIDRS`           | Required. CIDRs of the header-injecting proxy. Catch-all ranges fail startup          |
| `KS_PROXY_SIGNATURE_KEY`           | Required. `sha256:<key>`, the value of OAuth2Proxy's `signature_key`                  |
| `KS_BIND_ADDR=0.0.0.0`             | Bind inside the VM or container. The image sets it. The default is `127.0.0.1`        |
| `KS_DATA_DIR=/var/lib/kode-stream` | The store `kode-stream.db`, the knowledge index and the hosted workspaces' clones     |
| `KS_SQLITE_PATH`                   | Optional. Moves the store file. The default is `kode-stream.db` in the data directory |
| `KS_PUBLIC_URL`                    | Required. Public HTTPS URL for browser links                                          |
| `KS_COOKIE_SECRET`                 | Required. Signs fallback session cookies                                              |
| `KS_ADMIN_USERS`                   | Required. Comma-separated admins, by email or subject                                 |
| `KS_EDITOR_USERS`                  | Optional. Comma-separated editors, by email or subject. Everyone else reads           |
| `KS_WORKSPACES_FILE`               | Required. The workspaces file. See [Harness server](headless-harness.md)              |
| `KS_ALLOWED_REMOTES`               | Optional. Remotes an admin may add. See [Harness server](headless-harness.md)         |
| `KS_PROVIDERS_FILE`                | The providers file: every engine credential, by provider profile                      |

Every engine credential comes from the providers file. [Harness server](headless-harness.md#provider-profiles) lists
the profiles, their fields and the start checks.

The store applies its migrations at start.

Give the data directory encrypted storage and backups. SQLite's locks need a local disk or block storage, not a
network file system.

## OAuth2Proxy

Expose OAuth2Proxy and keep the app port private. Point OAuth2Proxy at Keycloak as the OIDC provider and proxy to
`http://kode-stream:4317/` or the private VM address. OAuth2Proxy must:

1. Set `X-Forwarded-User` and `X-Forwarded-Email` (`pass_user_headers`). `X-Forwarded-Preferred-Username` is
   optional and only names the person on screen.
2. Preserve `Host` and `X-Forwarded-Proto`.
3. Skip login for `GET /api/health` and for `GET` and `POST` under `/api/harness/bot/`. The chat bot authenticates
   those with `KS_HARNESS_BOT_TOKEN`.
4. Leave the `Authorization` header alone. `--pass-authorization-header` replaces the bot's token, and the app then
   answers 401.
5. Sign what it forwards: `signature_key` holds the value of `KS_PROXY_SIGNATURE_KEY`.

Kode Stream never validates access tokens. It reads a person's identity from `X-Forwarded-User` and
`X-Forwarded-Email` alone, and only on a request that comes from a trusted proxy CIDR and carries the proxy's
signature. The proxy sets those two headers itself, and its signature covers them, the path and the body. An agent
runs beside the server and shares its network address, so the address alone proves no proxy. A request without a valid
signature is nobody, whatever headers it sends.

No header names a role. The environment table above maps people to roles.

## On Kubernetes

The FEN platform's `kode-stream` Helm chart installs a server with sign-in as one pod with one claim:

| Part                | Shape                                                                                                      |
|---------------------|------------------------------------------------------------------------------------------------------------|
| Pod `kode-stream`   | The server on port 4317 and OAuth2Proxy on port 4180. One replica, replaced, never rolled                  |
| Service and Ingress | Port 4180 only. Nothing outside the pod reaches port 4317 but the kubelet's probes                         |
| Trusted range       | `KS_TRUSTED_PROXY_CIDRS=127.0.0.1/32`, because the proxy shares the pod's network                          |
| Proxy signature     | The chart generates the key once, keeps it and gives it to both containers                                 |
| Data                | One claim on block storage: the data directory with the store, and the home directory with the CLIs' state |
| Capabilities        | The chart's `disable` list renders `KS_DISABLE`. Empty by default                                          |
| Workspaces file     | A Secret, rendered from the environment's workspace preset and mounted read only                           |
| Providers file      | The Secret `kode-stream-providers`, from the environment's encrypted secrets, read only                    |

The server clones every workspace before it listens, so the chart's startup probe waits 20 minutes on
`GET /api/health`. A changed preset restarts the pod, and a restart stops the runs in progress.

Check the rendered workspaces file with `kode-stream workspaces check` before the install, in the image the install
runs. The image's own `KS_ENGINES` then refuses a role on a CLI that the image does not hold. See
[Harness server](headless-harness.md#environment).

The image is the one place that says which coding CLIs a server has, so the chart has no value for them. To add a CLI,
see [Harness server](headless-harness.md#the-coding-clis).

## Upgrade And Rollback

1. Back up `KS_DATA_DIR`, which holds the store. The
   [storage reference](../wiki/platform/storage-reference.md#backup-and-restore) says how.
2. Build and deploy the new image:

   ```bash
   npm run build
   docker build -f deploy/docker/image/kode-stream/Dockerfile -t kode-stream:<version> .
   ```

   Pass the `ENGINES` of the running image when it is not the default.

3. Check that `/api/health` reports the store ready and the expected `migrationVersion`.
4. Check that the board lists the hosted workspaces and that the harness reports each engine ready.

To roll back, restore the previous image and the data directory backup.

## Troubleshooting

| Symptom                               | Check                                                                                  |
|---------------------------------------|----------------------------------------------------------------------------------------|
| Nobody signs in, everyone is admin    | The app has `KS_AUTH_MODE=oauth2_proxy`, and requests go through OAuth2Proxy           |
| "the image does not hold engine …"    | The role's engine, and the `ENGINES` the image was built with                          |
| API exits at startup                  | The startup error names the missing or invalid variable. Then check the store's access |
| `/api/health` shows a store failure   | The data directory's disk and the migration version                                    |
| No login page                         | The browser uses the OAuth2Proxy URL, not the app port                                 |
| OIDC login fails                      | Keycloak issuer, OAuth2Proxy client ID and secret, redirect URL, `X-Forwarded-Proto`   |
| Unauthorized after login              | OAuth2Proxy forwards the user or email header, from a trusted CIDR                     |
| 403 "… is off for you on this server" | The role lists and the user's email or subject, and `KS_DISABLE`. Viewers only read    |
| Private deployment unreachable        | Use an operator VPN for browser access                                                 |
| Bot routes answer 401                 | `KS_HARNESS_BOT_TOKEN`, and OAuth2Proxy leaves the `Authorization` header alone        |
