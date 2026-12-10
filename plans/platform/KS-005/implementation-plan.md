# Implementation Plan: KS-005 - Requests, tasks given as text

## Overview

Four phases, one commit each, prefix `KS-005:`. Each passes `make verify`, plus `make test-postgres` for phases that
touch storage. The commit of a phase marks it in `plan.yaml` (`in_progress` after the first, `done` after the last).

## Execution Flow

```text
R1 source kind and creation ──▶ R2 bot route ──▶ R4 docs and wiki
                            ──▶ R3 board and item page ─┘
```

## Phases Summary

| Phase | Name                     | Track    | Status  | Verification                        |
|-------|--------------------------|----------|---------|-------------------------------------|
| R1    | Source kind and creation | Backend  | Done    | `make verify`, `make test-postgres` |
| R2    | Bot route                | Backend  | Done    | `make verify`                       |
| R3    | Board and item page      | Frontend | Done    | `make verify`                       |
| R4    | Docs and wiki            | Docs     | Pending | `make verify`, a Cloud stack run    |

## Terminology Lock

- **Request**: the task. Source kind `request`. Key `REQ-<n>`. Card label "Request".
- **Request id**: the digest of the caller's `idempotencyKey`, stored with the task.
- **Task folder**: the `local` source. Never "local task" for a request.
- Route `POST /api/harness/bot/requests`. Error code `text_too_long`.

---

## Phase R1 — Source kind and creation

### Deliverables

- [x] `domain.SourceRequest = "request"` in `internal/harness/domain/entities.go`. It is not added to
      `settingsfile.sourceKinds`, so a settings file that declares it fails as an unknown kind.
- [x] `Service.CreateRequest(ctx, input, actor, channel)` beside `CreateTask`. It checks `mutable`, the workspace, the
      text and its size, then inserts a task in state `ranked` with kind `request`, the text as `Body` and the request
      id in the task's data.
- [x] Key allocation: migration 17 adds `harness_sequences`, and `Repository.NextSequence` gives `REQ-<n>` its number
      in one statement on SQLite and Postgres. A number is never given twice.
- [x] `Repository.FindTaskByRequestID` looks a workspace's request up by request id. A found task returns as it is, and
      nothing is inserted. The lookup and the insert are one step in the server, so a repeat that races the first post
      finds it.
- [x] `startNow` and `askQuestions` behave as in `CreateTask` and `SetTaskQuestions`.
- [x] The task emits `task.discovered` and `task.created`, with the channel and the actor.
- [x] Tests: a new request; a repeat with the same request id; requests that race; a removed request's number is not
      reused; text over the limit; an unregistered workspace; a workspace that polls a source leaves a queued request
      untouched after four polls; `Settings.ReadyCheck` is false for a request.

## Phase R2 — Bot route

### Deliverables

- [x] `POST /harness/bot/requests` in `gin_routes.go`, on the `harness-bot` family, behind the bot token like its
      neighbours.
- [x] The controller decodes `workspaceId`, `text`, `title`, `startNow`, `askQuestions`, `idempotencyKey` and `person`.
      It refuses unknown fields, as the key route does.
- [x] The route's body limit admits 16 KiB of text. A larger text answers 422 `text_too_long`.
- [x] Answers: 201, 200, 400, 404 and 422 as in the README. The task returns without its body.
- [x] Tests: each answer; no token and a wrong token; the route inventory lists the route under every runtime mode the
      other bot routes serve.

## Phase R3 — Board and item page

### Deliverables

- [x] `HarnessSourceKind` gains `request`. `taskCardLabels` reads "Request". Every `Record<HarnessSourceKind, …>`
      compiles without a fallback cast.
- [x] The card of a request opens with "Request · key" and behaves like a task card in every column.
- [x] The item page's ticket panel shows the request's text and its sender, read only, where a tracker ticket shows
      the Jira panel. The text is read from `GET /api/harness/tasks/{id}` and shown as plain text. A request records its
      sender as the task's reporter.
- [x] The Headless settings do not list `request` among the sources a person can add.
- [x] No control creates a request.
- [x] Tests: the card and its label; the ticket panel of a request; the task read; the source picker's kinds.

## Phase R4 — Docs and wiki

### Deliverables

- [ ] `wiki/platform/harness-bot-contract.md`: the request route, its fields and its answers.
- [ ] `wiki/platform/harness.md` and `wiki/platform/harness-reference.md`: what a request is, its key, its card, and
      that **Remove** deletes it for good because no source lists it again.
- [ ] `deploy/docker/local/cloud-mode/README.md`: one `curl` that sends a request to the local Cloud stack.
- [ ] `AGENTS.md`: one line, if the harness summary there names the task sources.
- [ ] A local Cloud stack run: send a request, approve its plan through the bot route, and reach Review.
