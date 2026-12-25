---
slug: platform-remote-access-reference
title: Remote Access Reference
pageType: REFERENCE
topics: remote access, tailscale, pairing, session, security, capabilities
summary: Reference for remote access through Tailscale serve, its five gates, pairing, remote sessions, local-only routes and the list of unknown devices.
sourceRef: |
  KS-013 (plan retired) | Remote access is a second listener
  KS-013 (plan retired) | Five gates on the remote listener
  KS-013 (plan retired) | Tailscale is checked before and while it serves
  KS-013 (plan retired) | A browser pairs once
  KS-013 (plan retired) | A paired browser is the owner
  KS-013 (plan retired) | The machine shows unknown devices
  KS-013 (plan retired) | Remote access is visible
lastVerified: 2026-12-25
---

## Two Listeners
<!-- chunkId: platform-remote-access-reference-two-listeners -->
<!-- keywords: local listener, remote listener, loopback, tailscale serve, remote request -->

Remote access lets the owner's devices reach a server nobody signs in to through Tailscale `serve`. It is off by default.

[live] The login list is the only switch. A server with a login in `KS_TAILSCALE_USERS` opens remote access at each start, and a server with an empty list has none. Evidence: `internal/system/runtime_config.go:108`, `internal/server/remote.go:224`.

[live] Start fails when the list is set and the server signs people in, when `KS_BIND_ADDR` is not a loopback address, or when a name in the list is not a whole login. Evidence: `internal/system/runtime_config.go:236`.

[live] The remote listener binds `127.0.0.1` on a port the operating system picks, with its own HTTP server. Every request on it carries a mark in its context. A request is remote because of this mark, never because of a header. Evidence: `internal/server/remote.go:71`, `internal/server/remote.go:82`, `internal/remote/mark.go:27`.

| Setting              | Meaning                                                                              |
|----------------------|--------------------------------------------------------------------------------------|
| `KS_TAILSCALE_USERS` | The Tailscale logins that may pair and use a session. A login turns remote access on |
| `KS_ALLOWED_HOSTS`   | More Host names the local listener takes, beside the loopback names                  |

## Five Gates
<!-- chunkId: platform-remote-access-reference-five-gates -->
<!-- keywords: gate, magicdns host, serve marks, allowed login, fail closed -->

Each gate fails closed, in this order. A refused request gets 403. At gate 4 it gets 401, or 503 when the session cannot be checked.

| Gate | Check                                                                                                          |
|------|----------------------------------------------------------------------------------------------------------------|
| 1    | `Host` is the machine's exact MagicDNS name                                                                    |
| 2    | `serve` marks: `X-Forwarded-Proto: https`, `X-Forwarded-For` in a tailnet range, no `Tailscale-Funnel-Request` |
| 3    | `Tailscale-User-Login` is in `KS_TAILSCALE_USERS`                                                              |
| 4    | A valid remote session cookie, bound to the login and to the Tailscale device                                  |
| 5    | The route policy, with the local-only routes                                                                   |

[live] Gates 1 to 3 are one function that returns the gate that refused. Evidence: `internal/remote/gates.go:53`.

[live] After gates 1 to 3 the remote listener serves the app's pages, `/api/health` and `POST /api/remote/pair`. Every other `/api/` route needs gate 4, and a failed gate 4 clears the cookie and answers 401 with the code `remote_pairing_required`. When the store or `whois` gives no answer, gate 4 answers 503 and the browser keeps its cookie. Evidence: `internal/server/api/remote_access.go:34`, `internal/server/api/remote_access.go:82`.

[live] Gate 5 is in the route policy: a remote request never gets a local-only route. Evidence: `internal/server/api/auth.go:54`.

[live] Refusals are counted by gate in memory and written to the audit as one `remote.requests.refused` event a minute. A refusal's body does not name its gate. Evidence: `internal/server/remote.go:29`.

## Tailscale Preflight And Watchdog
<!-- chunkId: platform-remote-access-reference-preflight-watchdog -->
<!-- keywords: preflight, minimum version, funnel, watchdog, foreground child -->

[live] Start runs a preflight through the Tailscale CLI, and remote access stays off when the client is older than 1.104.4, when the backend is not running, when MagicDNS or HTTPS certificates are off, when Funnel is on for any port, or when port 443 of the machine's name already has a handler. Evidence: `internal/remote/tailscale/tailscale.go:19`, `internal/remote/tailscale/tailscale.go:252`.

[live] When remote access does not start, the local listener still serves. The reason reaches the server's output, the audit event `remote.listener.closed` and Settings › Remote access, and a restart opens remote access again. A machine without the Tailscale CLI starts the same way. Evidence: `internal/server/server.go:394`, `internal/server/server.go:408`.

[live] The server runs `tailscale serve --https=443 http://127.0.0.1:<remote port>` in the foreground as a guarded child, so the handler ends with the server. Evidence: `internal/remote/tailscale/tailscale.go:303`, `internal/remote/tailscale/serve.go:35`.

[live] On a real client (1.106.7, macOS and iOS) the preflight, `serve`, `whois` and a pairing run from the JSON the code reads. A chat reply streams to its end through `serve`, and `kill -9` of the server leaves no handler in `serve status --json`. Evidence: `internal/remote/tailscale/tailscale.go:19`, `internal/remote/tailscale/serve.go:35`.

[live] A watchdog reads `serve status --json` every 30 seconds. When Funnel appears, when the handler is not the one the server started, or when the child exits, the remote listener closes and stays closed until a restart. The local listener keeps running. Evidence: `internal/remote/tailscale/watchdog.go:11`, `internal/server/remote.go:146`.

## Pairing
<!-- chunkId: platform-remote-access-reference-pairing -->
<!-- keywords: pairing code, fragment, qr code, single use, whois -->

A pairing starts only at the machine, in Settings › Remote access on the local listener.

[live] A pairing is 32 random bytes, kept only as a SHA-256 digest in memory. It works once, for five minutes, and one pairing is open at a time. Evidence: `internal/remote/pairing.go:16`, `internal/remote/pairing.go:68`.

[live] The link is `https://<machine>.<tailnet>.ts.net/#pair=<code>`. The app takes the code from the fragment, clears the fragment and sends the code in the body of `POST /api/remote/pair`. Evidence: `web/src/features/remote/RemoteGate.tsx:10`.

[live] The server compares digests in constant time. Five wrong codes cancel the open pairing, and a source address gets five tries a minute. Evidence: `internal/remote/pairing.go:111`, `internal/remote/pairing.go:124`.

[live] Redeeming asks `tailscale whois --json` about the source address. The device's login must equal the header's login, and the device must not be tagged. Evidence: `internal/remote/session.go:105`, `internal/remote/session.go:114`, `internal/remote/tailscale/tailscale.go:329`.

[live] The Settings screen draws the QR code in the page, with no network call. Evidence: `web/src/features/remote/qr.ts:33`.

## Remote Sessions
<!-- chunkId: platform-remote-access-reference-remote-sessions -->
<!-- keywords: remote session, cookie, idle limit, device binding, end session -->

[live] A redeemed pairing sets the cookie `__Host-ks_remote` with `Secure`, `HttpOnly`, `SameSite=Strict` and `Path=/`. Evidence: `internal/remote/session.go:18`, `internal/server/api/remote_controller.go:200`.

[live] The store keeps a remote session in the `remote_sessions` table as the SHA-256 digest of the cookie's value, with the login, the device's id and name, and two times. No row holds a code or a cookie value. Evidence: `internal/storage/storage_migrations.go:267`.

[live] A session is valid only for its login and its device. The source address resolves to the device through `whois`, cached for five minutes. A session ends after 7 days without a request or 30 days in all. Evidence: `internal/remote/session.go:20`, `internal/remote/session.go:22`, `internal/remote/session.go:139`.

| Route                              | Listener | Does                                                  |
|------------------------------------|----------|-------------------------------------------------------|
| `GET /api/remote/access`           | Local    | The state, the address, the allowed logins            |
| `POST /api/remote/pairings`        | Local    | Creates a pairing and returns its link                |
| `GET /api/remote/sessions`         | Local    | Lists the remote sessions                             |
| `DELETE /api/remote/sessions/{id}` | Local    | Ends one session                                      |
| `DELETE /api/remote/sessions`      | Local    | Ends every session                                    |
| `DELETE /api/remote/attempts`      | Local    | Clears the list of unknown devices                    |
| `POST /api/remote/pair`            | Remote   | Redeems a code and sets the cookie                    |
| `POST /api/remote/session/end`     | Remote   | Ends the caller's own session, with `Clear-Site-Data` |

[live] A server with sign-in refuses the routes that create a pairing or end a session. Evidence: `internal/server/api/remote_controller.go:64`.

## Remote Capabilities And Local-Only Routes
<!-- chunkId: platform-remote-access-reference-remote-capabilities -->
<!-- keywords: remote capabilities, paired browser, owner, local-only route, route manifest -->

A paired browser is the owner. It can do what the owner does at the machine.

[live] A remote request holds the capabilities of a local request on the server, so `KS_DISABLE` decides for both. Evidence: `internal/server/api/auth.go:52`.

[live] Every route family declares a remote decision, and registration stops the server on a route without one. Evidence: `internal/server/api/gin_routes.go:43`, `internal/server/api/gin_routes.go:67`.

[live] A local-only route answers 403 to a remote request. The sign-in, harness bot and chat tools families are local-only as a whole, and so are the six routes that manage remote access. No other route is. Evidence: `internal/server/api/gin_routes.go:104`, `internal/server/api/gin_routes.go:115`.

| Local-only                                                                                    | Reason                                               |
|-----------------------------------------------------------------------------------------------|------------------------------------------------------|
| `/api/chat/tools/call`                                                                        | A turn's own process calls it                        |
| `/api/harness/bot/*`                                                                          | Whoever holds the bot's token calls them             |
| `/api/auth/*`                                                                                 | They serve a server with sign-in                     |
| `GET /api/remote/access`, `POST /api/remote/pairings`                                         | A pairing starts only at the machine                 |
| `GET /api/remote/sessions`, `DELETE /api/remote/sessions/{id}`, `DELETE /api/remote/sessions` | Only the machine sees and ends other sessions        |
| `DELETE /api/remote/attempts`                                                                 | Only the machine sees and clears the unknown devices |

## Unknown Devices
<!-- chunkId: platform-remote-access-reference-unknown-devices -->
<!-- keywords: unknown device, attempt, whois, audit rate, notice -->

The machine shows every device that tried to connect and holds no paired browser of an allowed login.

[live] An attempt is a request that passed gates 1 and 2 and then failed gate 3 or gate 4. The reasons are `login not allowed` and `not paired`. Evidence: `internal/server/api/remote_access.go:45`, `internal/server/api/remote_access.go:65`.

[live] A device that holds a live remote session of the login is no attempt: a request of another browser on it is refused and not listed, audited or noticed. A device leaves the list when a browser on it pairs, and is listed again once its sessions ended. Evidence: `internal/remote/attempts.go:107`, `internal/remote/session.go:175`, `internal/server/api/remote_controller.go:176`.

[live] The server keeps one entry for each source address, in memory, for the newest 50 addresses: the header's login, the device's name and id, the reason, first seen, last seen and a count. Evidence: `internal/remote/attempts.go:23`, `internal/remote/attempts.go:81`.

[live] The server asks `whois` at most once in five minutes for an address, through the cache gate 4 uses. The device is empty when `whois` does not answer. Evidence: `internal/remote/attempts.go:81`, `internal/remote/session.go:198`.

[live] The server writes one `remote.device.unknown` audit event when it first sees an address, then at most one an hour for that address. It tracks 1,024 addresses for these limits, and addresses past them share one event an hour. Evidence: `internal/remote/attempts.go:25`, `internal/remote/attempts.go:28`.

[live] `GET /api/remote/access` returns the attempts, and `DELETE /api/remote/attempts` clears them. Both are local-only. Evidence: `internal/server/api/remote_controller.go:57`, `internal/server/api/remote_controller.go:140`.

[live] `GET /api/state` gives the local listener `remoteAccess.activityAt`, the time of the last audited attempt or redeemed pairing. A remote request never gets it. Evidence: `internal/server/api/transport_controller.go:67`.

[live] The app at the machine shows a notice while `activityAt` is later than the time the owner last opened Settings › Remote access. The browser keeps that time. Evidence: `web/src/features/remote/remoteNotice.ts:26`.

## Audit
<!-- chunkId: platform-remote-access-reference-audit -->
<!-- keywords: audit, remote access on, pairing created, session ended, refused requests -->

[live] The audit records `remote.access.on`, `remote.access.off`, `remote.listener.closed`, `remote.requests.refused`, `remote.pairing.created`, `remote.pairing.redeemed`, `remote.pairing.failed`, `remote.pairing.expired`, `remote.session.ended` and `remote.device.unknown`. Evidence: `internal/server/remote.go:26`, `internal/remote/session.go:31`, `internal/remote/attempts.go:15`.

[live] A redeemed pairing and an unknown device also print one line each on the server's output, with the device and the login. Evidence: `internal/server/remote.go:241`.

Start prints the remote address and the allowed logins. No log line and no audit event holds a pairing code, a cookie value or a full digest.

[live] `GET /api/state` reports `remoteAccess` on both listeners and `remote` for a remote request, and the app shows both. Evidence: `internal/server/api/transport_controller.go:64`.

## Threat Model
<!-- chunkId: platform-remote-access-reference-threat-model -->
<!-- keywords: attacker, control, stolen cookie, leaked link, tagged device -->

Each attacker meets the control named beside it. The sections above hold the evidence for each control.

| Attacker                                          | Control                                                                                                           |
|---------------------------------------------------|-------------------------------------------------------------------------------------------------------------------|
| Anyone on the internet                            | No public listener. Funnel refused at start and by the watchdog                                                   |
| Anyone on the local network                       | Both listeners bind `127.0.0.1`                                                                                   |
| A web page in the owner's browser                 | Host allowlist, `CrossOriginProtection`, the read rule, `SameSite=Strict`, no CORS, `frame-ancestors`             |
| Another user of the tailnet, a shared-in user     | Gate 3. Their login is not listed. The machine lists the attempt                                                  |
| A tagged device, a CI node                        | Gate 3. `serve` sends no login for it                                                                             |
| A device of the owner that is compromised         | Gate 4. It never paired. The machine lists the attempt. The tailnet grant narrows it further                      |
| A client that sends `Host: localhost`             | The remote listener decides, not the header                                                                       |
| A stolen session cookie                           | `HttpOnly`, bound to login and device, two timeouts, ended from the machine                                       |
| A paired device in another person's hands         | It holds what the owner holds. The owner ends the session at the machine, and the session limits end it otherwise |
| A leaked pairing link                             | Single use, five minutes, 256 bits, and gates 1 to 3 first                                                        |
| A bug in `serve`'s identity headers               | Minimum client version, `whois` at pairing and per device, gate 4                                                 |
| The Tailscale coordination server adding a device | Gate 4. Tailnet Lock is the owner's option                                                                        |
| `serve` left on after the server stops            | Foreground child under the guard. Start opens nothing over a handler                                              |

## Residual Risks
<!-- chunkId: platform-remote-access-reference-residual-risks -->
<!-- keywords: unlocked phone, local process, loopback plain http, tailscale trust -->

- **A paired device, unlocked, in another person's hands.** It can do what the owner does at the machine: run code, open a terminal, change commands and settings, and register a workspace. The owner ends the session at the machine. Until then only the session limits end it.
- **A process or another account on the machine.** It reaches both loopback ports and can forge any header. A server nobody signs in to trusts its machine.
- **Tailscale's client and `serve`.** The transport and the login header rest on them. The minimum version and gate 4 limit a fault, and do not remove it.
- **The loopback hop is plain HTTP.** Only the machine's own processes can read it.
- **The local-only routes guard the screens, not a paired session.** A terminal that a paired browser opens is a process on the machine. It reaches the local listener, so it can call the routes that manage remote access. The audit also shows a remote session the `remote.*` events.
- **A full-tunnel VPN or an endpoint network filter on the machine.** Either can drop traffic to the Tailscale interface while Tailscale reports a healthy connection. See `deploy/remote-access.md`.

## Not supported
<!-- chunkId: platform-remote-access-reference-not-supported -->
<!-- keywords: funnel, tsnet, lan bind, proxy, sign-in server -->

- Funnel, a LAN bind, `tsnet` and a reverse proxy in front of the remote listener.
- Remote access on a server with sign-in.
- Reading or writing the tailnet policy. The owner narrows it. See `deploy/remote-access.md`.
- Reuse of a `serve` handler the server did not start.
- Remote access for the Docker `none` stack: the Tailscale CLI is on the host, not in the container.
- Tailscale app capabilities. The login list and pairing decide who gets in.
- An installed app, push notifications and a phone layout.

## Known conflicts
<!-- chunkId: platform-remote-access-reference-known-conflicts -->
<!-- keywords: device check, funnel attribute, fake cli -->

[open] Does the watchdog close the remote listener within 30 seconds when Funnel turns on at a real client? The tests use a fake CLI, and a tailnet whose policy gives no device the `funnel` attribute refuses `tailscale funnel`, so no device ran it.

## Related pages

See [[platform-api-transport-reference]], [[platform-sign-in-reference]] and [[platform-storage-reference]].
