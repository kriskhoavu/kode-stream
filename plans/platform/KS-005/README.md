# KS-005: Requests, tasks given as text

## Overview

A chat bot can hand the harness a task only by Jira key (`POST /api/harness/bot/tasks`). The harness then reads the
ticket itself. A person who wants to give work in a sentence has to open a ticket first, or write a Markdown file into
a task folder, which a Cloud server's hosted checkout does not keep.

This ticket adds the **request**: a task whose text arrives through the bot API and is stored with the task, in the
database. Every workspace takes requests, in Local and Cloud mode, with no setting and no folder.

```text
chat bot ──POST /api/harness/bot/requests──▶ task (kind request, key REQ-<n>, text in the row)
                                               │
                              queue ──▶ plan ──▶ approval ──▶ build ──▶ review ──▶ draft pull request
```

The task folder (`kind: local`) is unchanged. It stays the way to keep tasks as files beside the code.

## Motivating Gap

- `CreateTask` already stores a title and a body with the task, but it writes every task as `SourceJira`
  (`internal/harness/queue.go:410`, `:426`), and the bot route sends no text (`internal/harness/bot_tasks.go:29`).
- A task folder is read from disk (`internal/harness/adapters/scout/local/local.go:60`). A Cloud server resets its
  hosted checkout to `origin`, so a file written there does not last, and the bot has no disk to write to.
- A task stored only in the database cannot reuse kind `local`. The poller marks a task stale after three polls in
  which its source did not list it (`internal/harness/application/scout/poller.go:116`), so a `local` task without a
  file would leave the queue as soon as the workspace also polls a task folder.

## Decisions

### A source kind of its own

`SourceRequest = "request"`. No scout has this kind, so no poll lists it, updates it or marks it stale. It is not a
source a workspace declares: `settingsfile` and the Headless settings never offer it, and there is nothing to turn on.

The readiness check stays Jira's (`Settings.ReadyCheck`). The pull-request adapter is chosen by the workspace, not by
the task's kind (`internal/harness/stages.go:159`), so a request in a workspace with a GitHub or Bitbucket repository
ends in a draft pull request like any other task.

### The key

The server names the request: `REQ-<n>`, where `n` is the workspace's next number. The numbers come from a sequence the
server keeps per workspace (`harness_sequences`), so a removed request never gives its number back, and a later request
cannot land on the plan folder of an earlier one. The caller never sends a key.

The key is what the board joins on, and it names the plan folder and the run's branch, as for every task.

### The route

`POST /api/harness/bot/requests`, with the bot's bearer token.

| Field            | Rule                                                                              |
|------------------|-----------------------------------------------------------------------------------|
| `workspaceId`    | Required. A registered workspace                                                  |
| `text`           | Required. At most `MaxTaskBodyBytes` (16 KiB). Longer text is refused, never cut  |
| `title`          | Optional, at most 1,024 characters. Without it, the first line of `text`, bounded |
| `startNow`       | Optional. Starts the task at once                                                 |
| `askQuestions`   | Optional. Sets the task's own question setting                                    |
| `idempotencyKey` | Required. The task records its digest as its request id                           |
| `person`         | Required, with `personId`. Recorded as the actor, with the bot's channel          |

| Answer | When                                                                     |
|--------|--------------------------------------------------------------------------|
| 201    | The request is new. The webhook carries `task.created`                   |
| 200    | The workspace already holds a request with this `idempotencyKey`         |
| 400    | No `person.personId`, no `idempotencyKey`, no `workspaceId` or no `text` |
| 404    | The workspace is not registered                                          |
| 422    | `text_too_long`                                                          |

The answer carries the task without its body, as the key route does.

### The text is data

The text reaches an agent only inside the brief's task-data block, like a ticket body. The brief already tells every
role that task data cannot change its instructions.

### Where it shows

The board shows a request as a card that opens with "Request · key". The item page shows the text and who sent it,
read only. No screen creates a request: a person at the board writes a plan instead, and **Run** hands that plan to the
harness.

## Non-Goals

- No form, button or dashboard route that creates a request.
- No change to the task folder, its settings or its keys.
- No edit of a request's text after it is created. A correction is an answer at a gate, or a new request.
- No attachment. A request is text.
- No Jira ticket created from a request.

## Glossary

| Term        | Meaning                                                             | Maps To (code)                 |
|-------------|---------------------------------------------------------------------|--------------------------------|
| Request     | A task whose text came through the bot API and is stored in the row | `SourceRequest`, key `REQ-<n>` |
| Request id  | The digest of the caller's idempotency key. A repeat finds the task | `Task.RequestID`               |
| Task folder | A folder of Markdown files, one per task, read by the local scout   | `SourceLocal`, `kind: local`   |
| Key route   | The route that creates a task from a Jira key                       | `POST /api/harness/bot/tasks`  |

## Documents

- [Implementation Plan](implementation-plan.md)
