# Cloud Deployment

Cloud mode runs Kode Stream as the headless server behind OAuth2Proxy. OAuth2Proxy is the public endpoint. It sends
users to Keycloak and forwards identity headers to Kode Stream. Kode Stream listens on a private port, stores metadata
in Postgres and runs the harness in the hosted workspaces. What Cloud can do is in the
[Cloud runtime reference](../wiki/platform/cloud-runtime-reference.md). The image, the workspaces file and the harness
settings are in [Headless harness](headless-harness.md). To try it on one machine, use the
[local Cloud stack](docker/local/cloud-mode/README.md).

## Environment

| Variable                                    | Purpose                                                                      |
|---------------------------------------------|------------------------------------------------------------------------------|
| `KODE_STREAM_MODE=cloud`                    | The headless server: hosted workspaces, the harness and the board            |
| `KODE_STREAM_AUTH_MODE=oauth2_proxy`        | The only Cloud auth mode. `app_oidc` fails startup                           |
| `KODE_STREAM_TRUSTED_PROXY_CIDRS`           | Required. CIDRs of the header-injecting proxy. Catch-all ranges fail startup |
| `KODE_STREAM_PROXY_SIGNATURE_KEY`           | Required. `sha256:<key>`, the value of OAuth2Proxy's `signature_key`         |
| `KODE_STREAM_BIND_ADDR=0.0.0.0`             | Bind inside the VM or container                                              |
| `KODE_STREAM_DATA_DIR=/var/lib/kode-stream` | Diagnostics and rollback volume                                              |
| `KODE_STREAM_STORAGE_OPTION=database`       | The only Cloud storage option. `datadir` fails startup                       |
| `KODE_STREAM_STORAGE_DRIVER=postgres`       | Postgres                                                                     |
| `KODE_STREAM_DATABASE_URL`                  | Secret-managed Postgres URL                                                  |
| `KODE_STREAM_MIGRATIONS=auto`               | Run embedded migrations at startup. Use `manual` for operator-run ones       |
| `KODE_STREAM_PUBLIC_URL`                    | Required. Public HTTPS URL for browser links                                 |
| `KODE_STREAM_COOKIE_SECRET`                 | Required. Signs fallback session cookies                                     |
| `KODE_STREAM_ADMIN_USERS`                   | Required. Comma-separated admins, by email or subject                        |
| `KODE_STREAM_EDITOR_USERS`                  | Optional. Comma-separated editors, by email or subject. Everyone else reads  |
| `KODE_STREAM_WORKSPACES_FILE`               | Required. The workspaces file. See [Headless harness](headless-harness.md)   |
| `KODE_STREAM_PROVIDERS_FILE`                | The providers file: every engine credential, by provider profile             |

A Cloud server takes every engine credential from the providers file. It refuses to start while a variable a provider
profile hands an engine, such as `ANTHROPIC_API_KEY`, is in its own environment, and while a role of a hosted workspace
has no available profile. [Headless harness](headless-harness.md#provider-profiles) lists the profiles and their fields.

Give Postgres encrypted storage and backups. Only the Kode Stream API and operator tooling may reach it.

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

A person listed in `KODE_STREAM_ADMIN_USERS` is an admin, one listed in `KODE_STREAM_EDITOR_USERS` is an editor, and
everyone else who signs in is a viewer. No header names a role.

## On Kubernetes

The FEN platform's `kode-stream` Helm chart installs Cloud mode as one pod and a database:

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

Check a workspaces file before a deployment mounts it. The command applies the server's own rules and prints what each
workspace declares. With `--providers` it also resolves each role's provider profile, and refuses a role whose profile
has no entry:

```bash
kode-stream workspaces check /etc/kode-stream/workspaces.yaml --providers /etc/kode-stream-providers/providers.yaml
```

## Upgrade And Rollback

1. Back up Postgres (managed snapshot or `pg_dump`) and `KODE_STREAM_DATA_DIR`.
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

| Symptom                              | Check                                                                                     |
|--------------------------------------|-------------------------------------------------------------------------------------------|
| Browser shows Local mode             | Requests go through OAuth2Proxy, and the app has `KODE_STREAM_MODE=cloud`                 |
| API exits at startup                 | The startup error names the missing or invalid variable. Then check Postgres access       |
| `/api/health` shows database failure | Postgres readiness, credentials and migration version                                     |
| No login page                        | The browser uses the OAuth2Proxy URL, not the app port                                    |
| OIDC login fails                     | Keycloak issuer, OAuth2Proxy client ID and secret, redirect URL, `X-Forwarded-Proto`      |
| Unauthorized after login             | OAuth2Proxy forwards the user or email header, from a trusted CIDR                        |
| Role denied                          | `KODE_STREAM_ADMIN_USERS` and the user's email or subject. Viewers cannot run the harness |
| Private deployment unreachable       | Use an operator VPN for browser access                                                    |
| Bot routes answer 401                | `KODE_STREAM_HARNESS_BOT_TOKEN`, and OAuth2Proxy leaves the `Authorization` header alone  |
