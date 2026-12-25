# KS-013: Remote access through Tailscale

## Overview

The owner of a Kode Stream server nobody signs in to wants to use it from a phone. This ticket adds that path through
Tailscale `serve`, for the owner's own machine only. The server keeps its loopback bind. A second loopback listener
takes what Tailscale forwards, and five gates stand between a tailnet device and one API call.

```text
phone ── WireGuard ──▶ tailscaled ── tailscale serve :443 (HTTPS) ──▶ 127.0.0.1:<remote port>   remote listener
                                                                        Host ─▶ serve marks ─▶ login ─▶ paired browser
                                                                        ─▶ machine-only routes ─▶ route policy
browser on the machine ─────────────────────────────────────────────▶ 127.0.0.1:4317            local listener
                                                                        Host ─▶ no proxy header ─▶ route policy
```

No guarantee is absolute. The plan names each attacker, the control that stops it, and the risks that stay
([Threat Model](#threat-model), [Residual Risks](#residual-risks)).

## Motivating Gap

- `KS_AUTH_MODE=none` makes whoever reaches the server an admin, with a terminal. The only control is the loopback
  bind (`internal/system/runtime_config.go:173`).
- No request is checked for its `Host`, and only the terminal's WebSocket checks its `Origin`
  (`internal/server/api/ai_controller.go:259`). A page in the owner's browser can reach the API by DNS rebinding, and
  can send it a cross-site request. This gap exists with no remote access at all.
- `tailscale serve --bg 4317` works against the server as it is, and then every device of the tailnet is an admin.
  Tailscale's default policy lets every device reach a served port.
- Behind `serve` every request comes from `127.0.0.1`, and `serve` passes the `Host` the client sent. The chat tools
  trust a loopback peer (`internal/server/api/chat_controller.go:172`). On one shared port that check, and any later
  one like it, stops telling a remote request from a local one.

## Decisions

### Remote access is a second listener

`kode-stream serve -tailscale` (or `KS_TAILSCALE=1`) opens the **remote listener** on `127.0.0.1`, on a port the
operating system picks, and starts `tailscale serve --https=443 http://127.0.0.1:<remote port>`. The **local
listener** keeps its port and its behavior.

A request is remote because of the listener it arrived on. No header decides it, so no client can claim to be local.
The remote listener marks the request's context, and every later decision reads that mark.

- `-tailscale` needs `KS_AUTH_MODE=none` and a loopback `KS_BIND_ADDR`. Any other server refuses to start with it.
- The local listener refuses a request that carries `Forwarded`, `X-Forwarded-*`, `X-Real-IP` or `Tailscale-*`: a
  proxy pointed at the local port by hand gets 403, not an admin.
- The chat tools and the harness bot routes answer the local listener only.

### Five gates on the remote listener

Each gate fails closed, in this order. A refused request gets 403 (401 for gate 4) and one audit count.

| Gate | Check                                                                                                          | Stops                                                                                        |
|------|----------------------------------------------------------------------------------------------------------------|----------------------------------------------------------------------------------------------|
| 1    | `Host` is the machine's exact MagicDNS name                                                                    | DNS rebinding, a forged local name                                                           |
| 2    | `serve` marks: `X-Forwarded-Proto: https`, `X-Forwarded-For` in a tailnet range, no `Tailscale-Funnel-Request` | A caller that is not `serve`, Funnel traffic                                                 |
| 3    | `Tailscale-User-Login` is in `KS_TAILSCALE_USERS`                                                              | Other tailnet users, shared-in users, tagged devices (they carry no login)                   |
| 4    | A valid remote session cookie, bound to the login and to the Tailscale device                                  | A tailnet device of the owner that never paired, a bug in `serve`'s headers                  |
| 5    | The route policy, with the routes only the machine gets                                                        | A paired browser that manages remote access, or calls a route of the machine's own processes |

`KS_TAILSCALE_USERS` has no default. `-tailscale` without it fails start. Gates 1 to 3 pass the static app and the
pairing route only. Every other `/api/` route needs gate 4.

### Tailscale is checked before and while it serves

Start runs a preflight through the Tailscale CLI (`PATH`, then the macOS app's path) and refuses to go on when:

- the client is older than 1.104.4 (the last release that fixes a `serve` security bulletin of 2026),
- the backend is not `Running`, or MagicDNS or HTTPS certificates are off,
- Funnel is on for any port of the node, at the top level or under `Foreground` of `serve status --json`,
- port 443 of the node's name already has a handler. Kode Stream never reuses or replaces a `serve` configuration it
  did not start.

`serve` runs in the foreground as a guarded child (`internal/cliprocess`), so its configuration ends with the server,
even a killed one. A watchdog reads `serve status --json` every 30 seconds. When Funnel appears, the handler is not
the one Kode Stream started, or the child exits, the remote listener closes at once and stays closed until a restart.
The local listener keeps running.

Kode Stream never calls Funnel, never binds a LAN address and never writes the tailnet policy.

### A browser pairs once

Pairing is the factor Tailscale cannot grant. It is started only at the machine.

1. Settings › Remote access on the local listener creates a pairing: 32 random bytes, kept only as a SHA-256 digest
   in memory, single use, five minutes, one open pairing at a time. The page shows it as a link and a QR code:
   `https://<machine>.<tailnet>.ts.net/#pair=<code>`. The code is in the fragment, which no server and no log
   receives.
2. The phone opens the link. The app sends the code in the body of `POST /api/remote/pair` and clears the fragment.
3. The server compares digests in constant time. It then asks `tailscale whois --json` about the source address:
   the login must equal the header's login and the device must not be tagged. A mismatch refuses the pairing.
4. The server sets `__Host-ks_remote`: `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`. The value is 32 random
   bytes. The store keeps its SHA-256 digest, the login, the device's id and name, and the times.

A remote session is valid only for its login and its device (the source address resolves to the device's id through
`whois`, cached for five minutes). It ends after 7 days idle or 30 days in all. Five wrong codes cancel the open
pairing, and a source address gets five tries a minute. Settings › Remote access lists the sessions, and ends one or
all. A remote browser can end only its own.

### A paired browser is the owner

Pairing is the trust decision. A browser that passed gates 1 to 4 belongs to the owner, so a remote request holds the
capabilities of a local request on this server. `KS_DISABLE` applies as on every server. A paired browser can do what
the owner does at the machine: register a workspace, change its commands and paths, change the AI and harness
settings, open a terminal, and run chat, AI sessions and the harness.

The route policy stays the only gate (`policyForRoute`). It marks routes **local-only**, and a remote request gets
403 from them. These are the only ones:

| Route                                                                                        | Reason                                               |
|----------------------------------------------------------------------------------------------|------------------------------------------------------|
| `/api/chat/tools/call`                                                                       | A turn's own process calls it                        |
| `/api/harness/bot/*`                                                                         | Whoever holds the bot's token calls them             |
| `/api/auth/*`                                                                                | They serve a server with sign-in                     |
| `GET /api/remote/access`, `POST /api/remote/pairings`                                        | A pairing starts only at the machine                 |
| `GET /api/remote/sessions`, `DELETE /api/remote/sessions/:id`, `DELETE /api/remote/sessions` | Only the machine sees and ends other sessions        |
| `DELETE /api/remote/attempts`                                                                | Only the machine sees and clears the unknown devices |

Every route family has a remote decision in `remoteFamilies` (`internal/server/api/gin_routes.go`). A family with no
decision fails registration, so a new family opens to a remote request only when someone decides it. `/api/state`
reports that the request is remote.

The controls on a paired browser are the ones around the pairing: it starts only at the machine, the session is
bound to one login and one Tailscale device, it ends after 7 days idle or 30 days in all, the owner ends it at the
machine, and the machine lists every unknown device that tried ([unknown devices](#the-machine-shows-unknown-devices)).

### Every request is checked for its origin

On a server nobody signs in to, on both listeners:

- **Host.** The local listener takes `localhost`, every name under `.localhost`, `127.0.0.1`, `[::1]` and the names in
  `KS_ALLOWED_HOSTS`. The remote listener takes the MagicDNS name alone. `/api/health` is exempt on the local
  listener.
- **Writes.** `http.CrossOriginProtection` guards every route, with no bypass pattern.
- **Reads and streams.** It does not check a GET, so one rule covers every `/api/` GET, each event stream and each
  WebSocket: `Sec-Fetch-Site`, when present, is `same-origin` or `none`, and `Origin`, when present, is the
  listener's own origin. A WebSocket must carry `Origin`.
- **Responses.** `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`,
  `Content-Security-Policy: frame-ancestors 'none'; base-uri 'self'; object-src 'none'`,
  `Cross-Origin-Opener-Policy: same-origin`, `Cache-Control: no-store` on `/api/`, and
  `Strict-Transport-Security` on the remote listener. No response carries a CORS header.

### The machine shows unknown devices

Trusting a paired browser makes the pairing and the tailnet the places to watch. The machine shows every device that
tried to connect and holds no paired browser of an allowed login.

- An **attempt** is a request that passed gates 1 and 2 and then failed gate 3 (the login is not allowed) or gate 4
  (no valid session). A request that fails gate 1 or gate 2 did not come through `serve`, so it is only counted.
- A device that holds a live remote session of the login is the owner's. A request of another browser on it is
  refused and is no attempt. A device leaves the list when a browser on it pairs, and its next request lists it
  again once its sessions ended.
- The server keeps one entry for each source address, in memory, for the newest 50 addresses: the login from the
  header, the device's name and id from `whois`, the reason, first seen, last seen and a count. The device is empty
  when `whois` does not answer.
- A flood changes a count and nothing else. The server asks `whois` at most once in five minutes for an address, and
  writes one audit row (`remote.device.unknown`) and one log line when it first sees an address, then at most one an
  hour for that address. It tracks 1,024 addresses for these limits. Past them, addresses share one row an hour.
- Settings › Remote access lists the attempts above the sessions, and clears them. `GET /api/remote/access` returns
  them, and `DELETE /api/remote/attempts` clears them. Both are local-only.
- The app at the machine shows a notice when an unknown device tried, or a new browser paired, since the owner last
  opened Settings › Remote access. `/api/state` gives the local listener the time of the last such event, and the
  browser keeps the time of the owner's last look. A remote browser gets neither the attempts nor the notice.

### Remote access is visible

- Start prints the remote address and the allowed logins. It prints no code and no cookie.
- The audit records: remote access on and off, a pairing created, redeemed, failed and expired, a session ended, an
  unknown device, the watchdog closing the listener, and refused requests counted by gate.
- A redeemed pairing and an unknown device also print one line each, with the device and the login.
- The app shows that remote access is on, on both listeners.
- No log line holds a pairing code, a cookie value or a full digest.

### The tailnet policy is the owner's part

Kode Stream cannot read the tailnet policy, so its own gates assume the policy allows everything. The operator page
still tells the owner to narrow it:

- a grant from the owner's login (or devices) to this machine on `tcp:443` only,
- no `funnel` node attribute for this machine,
- device approval, key expiry and client auto-update on,
- Tailnet Lock where the owner wants a factor against the coordination server.

Turning HTTPS certificates on publishes the machine's name in the public certificate ledger. The page says so before
the step.

## Threat Model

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
| `serve` left on after the server stops            | Foreground child under the guard. Start refuses a handler it finds                                                |

## Residual Risks

- **A paired device, unlocked, in another person's hands.** It can do what the owner does at the machine: run code,
  open a terminal, change commands and settings, and register a workspace. The owner ends the session at the
  machine. Until then only the session limits end it.
- **A process or another account on the machine.** It reaches both loopback ports and can forge any header. It was
  an admin before this ticket, and it stays one. A server nobody signs in to trusts its machine.
- **Tailscale's client and `serve`.** The transport and the login header rest on them. The minimum version and gate 4
  limit a fault, and do not remove it.
- **The loopback hop is plain HTTP.** Only the machine's own processes can read it.

## Non-Goals

- No change to a server with sign-in or to the chart. `-tailscale` is refused there.
- No Funnel, no LAN bind, no other tunnel or VPN.
- No embedded Tailscale node (`tsnet`): it adds a second device, a node key on disk and a large dependency.
- No Tailscale app capabilities. The login list and pairing decide. A grant can narrow reach at the tailnet.
- No installed app, no push notification and no phone layout work. Those follow this ticket.
- No remote access for the Docker `none` stack: the Tailscale CLI is on the host, not in the container.

## Risks

- A wrong Host allowlist locks the owner out of the local stack. `KS_ALLOWED_HOSTS` and the exempt health route keep
  the Docker stack and its probes working, and `make verify` runs both.
- A strict `Content-Security-Policy` can break a screen. This ticket sets only the three directives above.
- `serve` cut some streamed responses in older clients. P5 checks chat streaming on the installed client.
- Whether a foreground `serve` configuration always ends with its process is not confirmed from Tailscale's docs. P5
  tests it on the installed client, and the preflight refuses a leftover handler and prints the command that clears
  it.

## Settings

| Setting                        | Meaning                                                             |
|--------------------------------|---------------------------------------------------------------------|
| `-tailscale`, `KS_TAILSCALE=1` | Remote access on. Off by default                                    |
| `KS_TAILSCALE_USERS`           | The Tailscale logins that may pair and use a session. Required      |
| `KS_ALLOWED_HOSTS`             | More Host names the local listener takes, beside the loopback names |

Fixed in code: pairing five minutes, session 7 days idle and 30 days in all, watchdog 30 seconds, minimum Tailscale
client 1.104.4.

## Glossary

| Term             | Meaning                                                     | Maps To                         |
|------------------|-------------------------------------------------------------|---------------------------------|
| Local listener   | The loopback port a browser on the machine uses             | `KS_PORT`, default 4317         |
| Remote listener  | The loopback port only `tailscale serve` forwards to        | Picked by the operating system  |
| Remote request   | A request that arrived on the remote listener               | A mark in the request's context |
| Pairing          | One single-use code that lets one browser open a session    | `#pair=<code>`                  |
| Remote session   | One paired browser, bound to a login and a Tailscale device | Cookie `__Host-ks_remote`       |
| Local-only route | A route a remote request never gets                         | A field of `routePolicy`        |

## Sources

- Tailscale: [Serve](https://tailscale.com/kb/1242/tailscale-serve),
  [identity headers](https://tailscale.com/kb/1312/serve), [HTTPS](https://tailscale.com/kb/1153/enabling-https),
  [Funnel](https://tailscale.com/kb/1223/funnel), [grants](https://tailscale.com/kb/1324/grants),
  [hardening](https://tailscale.com/kb/1196/security-hardening),
  [security bulletins](https://tailscale.com/security-bulletins).
- Go: [`CrossOriginProtection`](https://pkg.go.dev/net/http#CrossOriginProtection),
  [Filippo Valsorda on CSRF](https://words.filippo.io/csrf/).
- OWASP: [Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html),
  [HTTP Headers](https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html),
  [WebSocket Security](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html).
- The MCP specification's [transport security](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports):
  validate `Origin`, bind to loopback.
- Comparable tools: Jupyter Server and Syncthing (Host check), Vite and webpack-dev-server (`allowedHosts`),
  Open WebUI and Grafana (trusted header with a loopback bind), opencode (single-use pairing link, then a cookie),
  code-server (limits on failed tries), `cuonghuunguyen/claude-code-ui` (foreground `serve`, Funnel refused).
- Advisories caused by a missing Host or Origin check on a local tool: CVE-2024-28224 (Ollama), CVE-2025-24010
  (Vite), CVE-2025-49596 (MCP Inspector).

## Device Check

The device check runs on the owner's tailnet, with the owner. Every test reads Tailscale's JSON through a fake CLI,
so line 1 is also the run against a real client.

Line 4 has no run on the owner's tailnet: its policy gives no device the `funnel` attribute, so `tailscale funnel`
refuses to start. The watchdog's answer to Funnel is covered by the tests with the fake CLI.

| #   | Check                                                                                      | Result                                     |
|-----|--------------------------------------------------------------------------------------------|--------------------------------------------|
| 1   | Start with `-tailscale`. The phone pairs and opens a chat. A chat reply streams to the end | Pass                                       |
| 2   | A second device of the tailnet that never paired gets the pairing page and no API answer   | Pass                                       |
| 3   | `curl` from a tailnet device with `Host: localhost` gets 403                               | Pass                                       |
| 4   | Turning Funnel on by hand closes the remote listener within 30 seconds                     | Not run: the tailnet does not allow Funnel |
| 5   | `kill -9` of the server leaves no handler in `tailscale serve status`                      | Pass                                       |
| 6   | Ending the session at the machine signs the phone out on its next request                  | Pass                                       |

P1's stack check passes. `make up STACK=oauth2_proxy` starts and passes its health check. The image of the `none`
stack, run with that stack's settings, answers the health check, the state and the page, takes a name under
`.localhost`, and refuses a forged Host, a forwarding header and a cross-site write.

## Documents

- [Implementation Plan](implementation-plan.md)
- [Operator page](../../../deploy/remote-access.md)
- [Remote access reference](../../../wiki/platform/remote-access-reference.md)
