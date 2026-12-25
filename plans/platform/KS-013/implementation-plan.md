# Implementation Plan: KS-013 - Remote access through Tailscale

## Overview

Five phases in Kode Stream, one commit each, prefix `KS-013:`. Every phase passes `make verify`. The order keeps the
API closed to a remote request until every gate exists: the remote listener answers no API route before P4, and P4
starts only after P3 limits what a remote request may do. The commit of a phase marks it in `plan.yaml`
(`in-progress` after the first, `done` after the last).

No automated test runs the real Tailscale CLI. The CLI is behind one function that tests replace.

## Execution Flow

```text
P1 origin checks ──▶ P2 remote listener, Tailscale, gates 1-3 ──▶ P3 remote capabilities ──▶ P4 pairing, gate 4 ──▶ P5 docs, device check
   (both useful            (remote API closed)                       (remote API closed)        (remote API opens)      (owner's yes)
    with no Tailscale)
```

## Phases Summary

| Phase | Name                              | Status | Verification                                       |
|-------|-----------------------------------|--------|----------------------------------------------------|
| P1    | Origin checks                     | Done   | `make verify`, the `none` stack starts and answers |
| P2    | The remote listener and Tailscale | Done   | `make verify`                                      |
| P3    | Remote capabilities               | Done   | `make verify`, the route manifest walk             |
| P4    | Pairing and remote sessions       | Done   | `make verify`                                      |
| P5    | Documents and the device check    | Done   | `make verify`, the check on a real phone           |

## Terminology Lock

- **Local listener**, **remote listener**, **remote request**, **pairing**, **remote session**, **local-only route**:
  as the README's glossary defines them. Never "tunnel", "public", "external" or "mobile mode".
- **Gate 1** to **gate 5**: the README's table. A test names the gate it proves.
- **Server nobody signs in to**: `KS_AUTH_MODE=none`. This ticket changes no other server.

## Where The Code Goes

| Part                                                           | Place                                                                        |
|----------------------------------------------------------------|------------------------------------------------------------------------------|
| Host, origin and response rules                                | `internal/server/api`, wrapped around the mux in `internal/server/server.go` |
| Pairings, remote sessions, gate decisions                      | `internal/remote` (no Gin, no `net/http` handler)                            |
| The Tailscale CLI: find, preflight, `serve`, `whois`, watchdog | `internal/remote/tailscale`, child under `internal/cliprocess`               |
| Remote sessions in the store                                   | A repository and one migration in `internal/storage`                         |
| Settings                                                       | `internal/system/runtime_config.go`                                          |
| Routes and the policy field                                    | `internal/server/api/gin_routes.go`, a `remote` route owner                  |
| Settings › Remote access, the pairing step                     | `web/src/features/settings`, the app's start                                 |

---

## Phase P1 — Origin checks

This phase needs no Tailscale and closes a gap the server has today.

### Deliverables

- [x] Host allowlist on a server nobody signs in to: the loopback names, every name under `.localhost` and
      `KS_ALLOWED_HOSTS`. Another Host gets 403 with a body that names the setting. `/api/health` is exempt. An unknown or malformed name in the setting fails
      start.
- [x] The local listener refuses a request with `Forwarded`, any `X-Forwarded-*`, `X-Real-IP` or any `Tailscale-*`
      header.
- [x] `http.CrossOriginProtection` around every route, no bypass pattern and no trusted origin.
- [x] The read rule on every `/api/` GET, event stream and WebSocket: `Sec-Fetch-Site`, when present, is
      `same-origin` or `none`. `Origin`, when present, is the listener's own origin. The terminal's `CheckOrigin`
      uses the same function and refuses a missing `Origin`.
- [x] The response headers of the README, on the app's pages and the API.
- [x] Tests: a rebinding Host, a cross-site POST, a cross-site GET, a cross-site WebSocket, a request with each proxy
      header, a call with no browser header (the chat tools process, `run.sh`'s health check) that still passes, and
      a server with sign-in that behaves as before.
- [x] Both local stacks start and their checks pass (`make up`, then `make up STACK=oauth2_proxy`).

## Phase P2 — The remote listener and Tailscale

### Deliverables

- [x] `-tailscale` and `KS_TAILSCALE`, `KS_TAILSCALE_USERS`. Start fails with a clear line when the server signs
      people in, `KS_BIND_ADDR` is not loopback, or the login list is empty.
- [x] `internal/remote/tailscale`: find the CLI, read the version, `status --json` and `serve status --json`, and
      apply the preflight of the README. Each refusal prints what to do next. One `Exec` function carries every call.
- [x] The remote listener on `127.0.0.1:0`, with its own `http.Server`, the same timeouts, and a context mark on
      every request.
- [x] `tailscale serve --https=443 http://127.0.0.1:<remote port>` as a guarded foreground child. It ends when the
      server ends, on a signal and on a kill.
- [x] The watchdog: every 30 seconds, and at once when the child exits. It closes the remote listener for good and
      records why.
- [x] Gates 1 to 3 as one function in `internal/remote` that returns the gate that refused. After them the static
      app is served, and every `/api/` route except `/api/health` answers 401.
- [x] The chat tools and the harness bot routes answer 403 to a remote request.
- [x] Start prints the remote address and the allowed logins.
- [x] Tests with a fake `Exec`: each preflight refusal, Funnel found at the top level and under `Foreground`, a
      handler already on 443, the watchdog closing the listener, each of gates 1 to 3 refusing, a tagged device (no
      login header), a shared-in login not listed, and a forged `Host: localhost` on the remote listener.

## Phase P3 — Remote capabilities

### Deliverables

- [x] A remote request holds the capabilities of a local request on this server. `KS_DISABLE` applies.
- [x] `routePolicy` gains the local-only field. `policyForRoute` sets it for the routes the README lists: the chat
      tools, the harness bot and the sign-in families, and the routes that manage remote access.
- [x] Every route family has a remote decision. Registration fails for a family without one.
- [x] `/api/state` reports that the request is remote.
- [x] Tests: the manifest walk proves that exactly the local-only routes answer 403 to a remote request, that every
      other route passes, and that a local request is unchanged. The walk fails when a new route owner has no remote
      decision.

## Phase P4 — Pairing and remote sessions

This phase opens the API to a remote request. It starts only when P3's walk passes.

### Deliverables

- [x] `internal/remote`: create a pairing (one open at a time), redeem it once in constant time, expire it, cancel it
      after five wrong codes, and limit a source address to five tries a minute.
- [x] Redeem checks `tailscale whois --json <source address>`: the same login, a device that is not tagged. It keeps
      the device's id and name.
- [x] The store keeps a remote session as a digest with its login, device and times. One migration. No row holds a
      code or a cookie value.
- [x] Gate 4: the cookie of the README, the login and device binding (`whois` per source address, cached five
      minutes), the idle and total limits. A failed gate clears the cookie.
- [x] Routes: `POST /api/remote/pairings` and the session list and end routes are local-only. `POST /api/remote/pair`
      and "end my session" are the only remote ones. Ending a session sends `Clear-Site-Data`.
- [x] Settings › Remote access on the local listener: state, the allowed logins, a pairing as a link and a QR code
      drawn in the browser with no network call, the sessions with their devices, end one, end all.
- [x] The app reads `#pair=`, sends it, clears the fragment, and shows the result. A remote page with no session
      shows how to pair and nothing else.
- [x] The audit events of the README. A test reads every log line and audit row of a pairing and finds no code, no
      cookie value and no full digest.
- [x] The unknown devices of the README: the attempts in memory, their audit and log limits, the list and its clear
      control in Settings › Remote access, and the notice at the machine.
- [x] Tests: an attempt of each reason is recorded once for a source address, the audit limit holds under a flood,
      the list holds 50 addresses, and a remote session gets 403 from the attempts routes.
- [x] Tests: a code used twice, a code after five minutes, the sixth wrong code, the rate limit, the cookie's
      attributes, a cookie from another login, a cookie from another device, both time limits, end one, end all, and
      the manifest walk again with a valid session.

## Phase P5 — Documents and the device check

### Deliverables

- [x] `README.md`: one section, how to turn remote access on and pair a phone.
- [x] A wiki reference page for remote access, and the transport reference gains the origin checks. Follow
      `wiki/conventions.md`.
- [x] `docs/architecture/runtime/README.md`: the two listeners in the diagram and one section.
- [x] An operator page under `deploy/`: Tailscale's prerequisites, the tailnet policy of the README with a grant
      example, the certificate ledger notice, how to end every session, and how to clear a leftover `serve` handler.
- [x] `AGENTS.md`: the security rules this ticket adds, in four lines or fewer.
- [x] The device check, with the owner, on the owner's tailnet. Each line is a pass or a fail in the README:
      1. Start with `-tailscale`. The phone pairs and opens a chat. A chat reply streams to the end.
      2. A second device of the tailnet that never paired gets the pairing page and no API answer.
      3. `curl` from a tailnet device with `Host: localhost` gets 403.
      4. Turning Funnel on by hand closes the remote listener within 30 seconds.
      5. `kill -9` of the server leaves no handler in `tailscale serve status`.
      6. Ending the session at the machine signs the phone out on its next request.

---

## Stop Points

- Never run `tailscale serve`, `tailscale funnel` or any command that changes the node or the tailnet without the
  owner's yes. Read-only commands (`version`, `status --json`, `serve status --json`) are allowed. P5's device check
  is the owner's.
- Never read, print or commit a Tailscale auth key, a node key, a cookie value or a pairing code.
- Never weaken a gate to make a test pass. Stop and ask.
- Never send a chat turn or start a harness run on a real provider without the owner's yes.
- Never push. Never commit `internal/server/frontend/index.html`.
- Stop and ask if a phase needs a decision the README does not settle.
