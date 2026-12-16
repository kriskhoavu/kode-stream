# Shared Server Deployment

A shared server is Kode Stream with `KODE_STREAM_AUTH_MODE=oauth2_proxy`: people sign in through OAuth2Proxy.
OAuth2Proxy is the public endpoint. It sends users to Keycloak and forwards identity headers to Kode Stream. Kode
Stream listens on a private port, stores metadata in SQLite in its data directory, or in Postgres when
`KODE_STREAM_DATABASE_URL` is set, and runs the harness in the hosted workspaces. What a shared server can do is in the
[shared server reference](../wiki/platform/cloud-runtime-reference.md). The image, the workspaces file and the harness
settings are in [Harness server](headless-harness.md). To try it on one machine, use the
[shared server stack](docker/local/shared-server/README.md).

## Environment

| Variable                                    | Purpose                                                                             |
|---------------------------------------------|-------------------------------------------------------------------------------------|
| `KODE_STREAM_AUTH_MODE=oauth2_proxy`        | A shared server. The image sets it. `app_oidc` or another value fails start         |
| `KODE_STREAM_DISABLE`                       | Optional. Comma-separated capabilities to turn off. An unknown name fails start     |
| `KODE_STREAM_TRUSTED_PROXY_CIDRS`           | Required. CIDRs of the header-injecting proxy. Catch-all ranges fail startup        |
| `KODE_STREAM_PROXY_SIGNATURE_KEY`           | Required. `sha256:<key>`, the value of OAuth2Proxy's `signature_key`                |
| `KODE_STREAM_BIND_ADDR=0.0.0.0`             | Bind inside the VM or container. The image sets it. The default is `127.0.0.1`      |
| `KODE_STREAM_DATA_DIR=/var/lib/kode-stream` | The SQLite store `kode-stream.db`, diagnostics and rollback files                   |
| `KODE_STREAM_STORAGE_OPTION=database`       | The only storage option of a shared server and its default. `datadir` fails startup |
| `KODE_STREAM_STORAGE_DRIVER`                | `sqlite` (the default) or `postgres`                                                |
| `KODE_STREAM_DATABASE_URL`                  | Optional. Secret-managed Postgres URL. When set, the store is Postgres              |
| `KODE_STREAM_MIGRATIONS=auto`               | Run embedded migrations at startup. Use `manual` for operator-run ones              |
| `KODE_STREAM_PUBLIC_URL`                    | Required. Public HTTPS URL for browser links                                        |
| `KODE_STREAM_COOKIE_SECRET`                 | Required. Signs fallback session cookies                                            |
| `KODE_STREAM_ADMIN_USERS`                   | Required. Comma-separated admins, by email or subject                               |
| `KODE_STREAM_EDITOR_USERS`                  | Optional. Comma-separated editors, by email or subject. Everyone else reads         |
| `KODE_STREAM_WORKSPACES_FILE`               | Required. The workspaces file. See [Harness server](headless-harness.md)            |
| `KODE_STREAM_PROVIDERS_FILE`                | The providers file: every engine credential, by provider profile                    |

Every engine credential comes from the providers file. [Harness server](headless-harness.md#provider-profiles) lists
the profiles, their fields and the start checks.

Give the data directory, or Postgres, encrypted storage and backups. SQLite's locks need a local disk or block
storage, not a network file system. Only the Kode Stream API and operator tooling may reach Postgres.

## OAuth2Proxy

Expose OAuth2Proxy and keep the app port private. Point OAuth2Proxy at Keycloak as the OIDC provider and proxy to
`http://kode-stream:4317/` or the private VM address. OAuth2Proxy must:

1. Set `X-Forwarded-User` and `X-Forwarded-Email` (`pass_user_headers`). `X-Forwarded-Preferred-Username` is
   optional and only names the person on screen.
2. Preserve `Host` and `X-Forwarded-Proto`.
3. Skip login for `GET /api/health` and for `GET` and `POST` under `/api/harness/bot/`. The chat bot authenticates
   those with `KODE_STREAM_HARNESS_BOT_TOKEN`.
4. Leave the `Authorization` header alone. `--pass-authorization-header` replaces the bot's token, and the app then
   answers 401.
5. Sign what it forwards: `signature_key` holds the value of `KODE_STREAM_PROXY_SIGNATURE_KEY`.

Kode Stream never validates access tokens. It reads a person's identity from `X-Forwarded-User` and
`X-Forwarded-Email` alone, and only on a request that comes from a trusted proxy CIDR and carries the proxy's
signature. The proxy sets those two headers itself, and its signature covers them, the path and the body. An agent
runs beside the server and shares its network address, so the address alone proves no proxy. A request without a valid
signature is nobody, whatever headers it sends.

No header names a role. The environment table above maps people to roles.

## On Kubernetes

The FEN platform's `kode-stream` Helm chart installs a shared server as one pod and a database:

| Part                | Shape                                                                                      |
|---------------------|--------------------------------------------------------------------------------------------|
| Pod `kode-stream`   | The server on port 4317 and OAuth2Proxy on port 4180. One replica, replaced, never rolled  |
| Service and Ingress | Port 4180 only. Nothing outside the pod reaches port 4317 but the kubelet's probes         |
| Trusted range       | `KODE_STREAM_TRUSTED_PROXY_CIDRS=127.0.0.1/32`, because the proxy shares the pod's network |
| Proxy signature     | The chart generates the key once, keeps it and gives it to both containers                 |
| Postgres            | A StatefulSet of the chart. The chart writes `KODE_STREAM_DATABASE_URL`                    |
| Data                | One claim: the data directory, and the home directory with the CLIs' state                 |
| Workspaces file     | A Secret, rendered from the environment's workspace preset and mounted read only           |
| Providers file      | The Secret `kode-stream-providers`, from the environment's encrypted secrets, read only    |

The server clones every workspace before it listens, so the chart's startup probe waits 20 minutes on
`GET /api/health`. A changed preset restarts the pod, and a restart stops the runs in progress.

Check the rendered workspaces file with `kode-stream workspaces check` before the install. See
[Harness server](headless-harness.md#environment).

## Upgrade And Rollback

1. Back up `KODE_STREAM_DATA_DIR`, which holds the SQLite store, and Postgres if the store is there (managed
   snapshot or `pg_dump`).
2. If migrations are `manual`, run the new binary once with `KODE_STREAM_MIGRATIONS=auto` from an operator job.
3. Build and deploy the new image:

   ```bash
   npm run build
   docker build -f deploy/docker/image/kode-stream/Dockerfile -t kode-stream:<version> .
   ```

4. Check that `/api/health` reports the database ready and the expected `migrationVersion`.
5. Check that the board lists the hosted workspaces and that the harness reports each engine ready.

To roll back, restore the previous image, the database backup and the data dir backup.

## Troubleshooting

| Symptom                               | Check                                                                                        |
|---------------------------------------|----------------------------------------------------------------------------------------------|
| Nobody signs in, everyone is admin    | The app has `KODE_STREAM_AUTH_MODE=oauth2_proxy`, and requests go through OAuth2Proxy        |
| API exits at startup                  | The startup error names the missing or invalid variable. Then check the store's access       |
| `/api/health` shows database failure  | The data directory's disk, or Postgres readiness and credentials, and the migration version  |
| No login page                         | The browser uses the OAuth2Proxy URL, not the app port                                       |
| OIDC login fails                      | Keycloak issuer, OAuth2Proxy client ID and secret, redirect URL, `X-Forwarded-Proto`         |
| Unauthorized after login              | OAuth2Proxy forwards the user or email header, from a trusted CIDR                           |
| 403 "… is off for you on this server" | The role lists and the user's email or subject, and `KODE_STREAM_DISABLE`. Viewers only read |
| Private deployment unreachable        | Use an operator VPN for browser access                                                       |
| Bot routes answer 401                 | `KODE_STREAM_HARNESS_BOT_TOKEN`, and OAuth2Proxy leaves the `Authorization` header alone     |
