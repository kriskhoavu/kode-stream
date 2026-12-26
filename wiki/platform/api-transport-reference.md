---
slug: platform-api-transport-reference
title: API Transport Reference
pageType: REFERENCE
topics: api, gin, middleware, authorization, origin checks, performance
summary: Reference for the single Gin API transport, route ownership, middleware, origin checks, and migration measurements.
sourceRef: |
  PM-030 (plan retired) | Gin migration
  PM-030 (plan retired) | Transport proposal
  PM-030 (plan retired) | Migration inventory
  PM-030 (plan retired) | Baseline measurements
  PM-031 (plan retired) | Gin-only transport
  PM-031 (plan retired) | Final route inventory
  PM-031 (plan retired) | Final measurements
  KS-013 (plan retired) | Every request is checked for its origin
lastVerified: 2026-12-24
---

## Single Transport
<!-- chunkId: platform-api-transport-reference-single-transport -->
<!-- keywords: gin engine, route manifest, handlers, spa handler -->

[live] One Gin engine registers the API route manifest. Registration and policy tests share that manifest. Evidence: `internal/server/api/gin_transport.go:16`, `internal/server/api/gin_routes.go:239`.

Gin parameters are adapted to the existing HTTP handlers. A separate SPA handler serves the frontend assets.

## Middleware And Policy
<!-- chunkId: platform-api-transport-reference-middleware-policy -->
<!-- keywords: recovery, request id, timeout, cors, capability -->

[live] The API stack applies recovery, request-ID propagation and a 30-second request context. Every protected route owner must declare an authorization policy. Evidence: `internal/server/api/gin_transport.go:22`, `internal/server/api/gin_routes.go:57`.

- The request-ID middleware passes on a supplied ID. It does not generate one.
- The timeout cancels the request context. It does not guarantee that a handler stops within 30 seconds.

## Origin Checks
<!-- chunkId: platform-api-transport-reference-origin-checks -->
<!-- keywords: host allowlist, cross-origin, sec-fetch-site, websocket origin, security headers -->

On a server nobody signs in to, a handler around the whole mux checks every request on both listeners. A server with sign-in is served as before.

[live] The local listener takes the Hosts `localhost`, every name under `.localhost` (such as `kode-stream.localhost`), `127.0.0.1`, `[::1]` and the names in `KS_ALLOWED_HOSTS`. Another Host gets 403. `/api/health` is exempt. A malformed name in the setting fails start. Evidence: `internal/server/api/origin.go:36`, `internal/server/api/origin.go:123`, `internal/system/runtime_config.go:185`.

[live] The local listener refuses a request that carries `Forwarded`, an `X-Forwarded-*` header, `X-Real-IP` or a `Tailscale-*` header. Evidence: `internal/server/api/origin.go:147`.

[live] `http.CrossOriginProtection` guards every write, with no bypass pattern and no trusted origin. Evidence: `internal/server/api/origin.go:56`.

[live] One read rule covers every `/api/` GET, event stream and WebSocket: `Sec-Fetch-Site`, when present, is `same-origin` or `none`, and `Origin`, when present, is the listener's own origin. A WebSocket must carry `Origin`. Evidence: `internal/server/api/origin.go:159`, `internal/server/api/origin.go:195`.

[live] Every response carries `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, a `Content-Security-Policy` with `frame-ancestors 'none'`, and `Cross-Origin-Opener-Policy: same-origin`. An `/api/` response carries `Cache-Control: no-store`. The remote listener adds `Strict-Transport-Security`. No response carries a CORS header. Evidence: `internal/server/api/origin.go:91`.

A call with no browser header, such as the chat tools process or a health probe, passes. The remote listener's rules are on [[platform-remote-access-reference]].

## Error Envelope
<!-- chunkId: platform-api-transport-reference-error-envelope -->
<!-- keywords: domain error code, http status, recovery hint -->

Domain errors carry stable codes that the API maps to HTTP statuses: `validation` 400, `unauthorized` 401, `forbidden` 403, `not_found` 404, `conflict` 409, `infra` 500, `unavailable` 503. The JSON body holds `error` and optional `code` and `recoveryHint`.

## Not supported
<!-- chunkId: platform-api-transport-reference-not-supported -->
<!-- keywords: second router, implicit policy, unprotected owner -->

[live] A second API router, and a new protected owner without an explicit policy. Evidence: `internal/server/api/gin_routes.go:165`.

## Known conflicts
<!-- chunkId: platform-api-transport-reference-known-conflicts -->
<!-- keywords: warm cache, percentile measurement, benchmark -->

[open] What are the warm-cache p50 and p95 values for typical routes? Old benchmark scorecards are not current performance.

## Related pages

See [[platform-application-reference]], [[platform-sign-in-reference]] and [[platform-remote-access-reference]].
