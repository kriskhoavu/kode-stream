---
slug: platform-harness-bot-contract
title: Harness Bot Contract
pageType: REFERENCE
topics: harness, chat-bot, webhook, idempotency, task creation, request
summary: The API chat-bot calls to read and decide harness work, and the signed webhook the harness sends it.
sourceRef: |
  PM-044 (plan retired) | Solution 03 bot contract
  KS-001 (plan retired) | Bot creates tasks
  KS-005 (plan retired) | The route
  KS-006 (plan retired) | Choices at the gates
  KS-011 (plan retired) | A chat reads. Changes go through tasks
lastVerified: 2026-12-22
---

## Authentication
<!-- chunkId: platform-harness-bot-contract-authentication -->
<!-- keywords: bearer token, constant time, 503, 401 -->

[live] Routes under `/api/harness/bot` carry no signed-in session. Each request sends `KS_HARNESS_BOT_TOKEN` as a bearer token, compared in constant time. An unset token returns 503. A wrong token returns 401. Evidence: `internal/server/api/harness_bot_controller.go:19`.

## Decisions
<!-- chunkId: platform-harness-bot-contract-decisions -->
<!-- keywords: idempotency key, already decided, stale revision, webex channel -->

[live] `POST /runs/{id}/decision` and `POST /approvals/{id}/decide` take a decision, a reason, a request ID, an idempotency key and the person. Evidence: `internal/server/api/harness_bot_controller.go:77`.

- The same key returns the recorded approval.
- Another key on a decided approval returns 409 `already_decided`.
- A stale revision returns 409 `conflict`.
- A `question` gate is an agent's own stop. The webhook's `approval` carries its `questions` and the asking `role`. Approving with a reason sends the reason to the agent as the answer. Rejecting cancels the run.
- A `plan` or `review` gate of a task with `askQuestions` off carries `choices` on the webhook's `approval`: what the agent decided alone, each with its reason. A bot shows them and asks for no answer. `questions` always means someone is asked.
- The decision is recorded with channel `webex` and actor `webex:<personId>`. The board shows that actor.

## Creating A Task
<!-- chunkId: platform-harness-bot-contract-creating-a-task -->
<!-- keywords: bot tasks, jira key, 404, 422, task.created -->

[live] `POST /tasks` takes `workspaceId`, a Jira `key`, `startNow`, `idempotencyKey` and the `person`. The harness reads the ticket itself through the workspace's Jira source, so the bot sends no ticket text. Evidence: `internal/server/api/harness_bot_controller.go:138`, `internal/harness/bot_tasks.go:29`.

| Answer | When                                                                                           |
|--------|------------------------------------------------------------------------------------------------|
| 201    | The task is new. The webhook carries `task.created`                                            |
| 200    | The key already has a task in that workspace. The same task returns, and nothing is read again |
| 400    | No `person.personId` or no `idempotencyKey`                                                    |
| 404    | The workspace is not registered                                                                |
| 422    | `unreadable_key`: the workspace has no Jira source, or Jira returns no such issue to it        |

The task records channel `webex` and actor `webex:<personId>`. With `startNow`, the request asks for the start. The run begins when the workspace has a free place, so the task waits while the workspace is full. Evidence: `internal/harness/requests.go:68`, `internal/harness/work.go:93`.

## Sending A Request
<!-- chunkId: platform-harness-bot-contract-sending-a-request -->
<!-- keywords: bot requests, text, REQ key, text_too_long, request id -->

[live] `POST /requests` takes a task as text. The harness keeps the text in the task, so the workspace needs no source. Evidence: `internal/server/api/harness_bot_controller.go:190`, `internal/harness/requests.go:42`.

| Field            | Rule                                                                              |
|------------------|-----------------------------------------------------------------------------------|
| `workspaceId`    | Required. A registered workspace                                                  |
| `text`           | Required. At most 16 KiB. Longer text is refused, never cut                       |
| `title`          | Optional, at most 1,024 characters. Without it, the first line of `text`, bounded |
| `startNow`       | Optional. Asks for the start. The run begins when the workspace has a free place  |
| `askQuestions`   | Optional. Sets the task's own question setting                                    |
| `idempotencyKey` | Required. The task records its digest as its request id                           |
| `person`         | Required, with `personId`                                                         |

| Answer | When                                                                     |
|--------|--------------------------------------------------------------------------|
| 201    | The request is new. The webhook carries `task.created`                   |
| 200    | The workspace already holds a request with this `idempotencyKey`         |
| 400    | No `person.personId`, no `idempotencyKey`, no `workspaceId` or no `text` |
| 404    | The workspace is not registered                                          |
| 422    | `text_too_long`                                                          |

The answer carries the task without its text. Its key is `REQ-<n>`, the workspace's next number. The task records channel `webex`, actor `webex:<personId>` and the person as its reporter. The text reaches an agent only inside the brief's task-data block.

[live] With `autoStart` on, a request from the bot starts on its own. A request from a [[workspace-chat]] has channel `chat` and never does: a person starts it. Its `task.created` goes to the webhook too, and the post does not name the channel. Evidence: `internal/harness/work.go:111`, `internal/harness/requests.go:102`, `internal/harness/application/notify/outbox.go:68`.

## Webhook
<!-- chunkId: platform-harness-bot-contract-webhook -->
<!-- keywords: outbox, at least once, hmac sha256, back-off, event id -->

[live] Approval requests, finished stages, blocked or finished runs, `task.created` and `engine.unavailable` go to an outbox in the same transaction as the event. The harness posts them to `KS_HARNESS_BOT_WEBHOOK_URL`. Evidence: `internal/harness/notify.go:16`.

[live] Each post carries `X-Harness-Event-Id`, `X-Harness-Attempt` and `X-Harness-Signature: sha256=<HMAC of the body>`. A failure retries after 5 seconds, doubling up to 10 minutes. After five attempts the harness records `notification.failed`. The bot deduplicates on the event ID. Evidence: `internal/harness/adapters/notifier/webhook/webhook.go:28`, `internal/harness/application/notify/outbox.go:12`, `internal/harness/notify.go:44`.

[live] With `KS_HARNESS_DASHBOARD_URL` set, each post's `links.dashboard` is the run's link, which opens the card's page on the Agents tab, or the board when the event names no run. Evidence: `internal/harness/notify.go:87`.

[live] Only a server with sign-in sends `engine.unavailable`. It names the engine and the provider profile whose credential was refused, and the fields the providers file gives it, never a value. Its reason asks for new values in the providers file and a restart. Evidence: `internal/harness/credentials.go:159`.

The harness these routes serve is [[platform-harness]].
