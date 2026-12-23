# Implementation Plan: KS-012 - Claude sessions in Chat, read and continued from Kode Stream

## Overview

Six phases, prefix `KS-012:`. Each phase is one Kode Stream commit that passes `make verify`. A phase that changes a
file the console vendors is followed by one `frontend` commit that re-runs `scripts/sync-ui.sh` and passes
`make verify` and `sync-ui.sh --check`. The Kode Stream commit of a phase marks it in `plan.yaml` (`in-progress` after
the first, `done` after the last).

P1 adds no product behavior. A person sees Claude sessions after P3 and continues one after P4. P5 changes the
image only, and no local server.

## Execution Flow

```text
P1 engine facts ──▶ P2 list and read ──▶ P3 the section and the page ──▶ P4 continue
   (no behavior)     (API only)           (a person reads a session)      (a fork chat)
        │                                        │                            │
        └── gates P2 and P4                      └── frontend sync            └── frontend sync

P5 the image's engines ──▶ P6 docs
   (no local server changes)
        │
        └── deployment's README
```

## Phases Summary

| Phase | Name                     | Repository            | Status | Verification                          |
|-------|--------------------------|-----------------------|--------|---------------------------------------|
| P1    | Engine facts             | Kode Stream           | Done   | `make verify`, the script's new facts |
| P2    | List and read            | Kode Stream           | Done   | `make verify`, the list over the API  |
| P3    | The section and the page | Kode Stream, frontend | Done   | `make verify`, the page by hand       |
| P4    | Continue                 | Kode Stream, frontend | Done   | `make verify`, a fork chat by hand    |
| P5    | The image's engines      | Kode Stream           | Done   | `make verify`, `make image-check`     |
| P6    | Docs and wiki            | Kode Stream           | Done   | `make verify`                         |

## Terminology Lock

- **Claude session**: a Claude Code conversation that Kode Stream did not start. Never "external session", "managed
  session" or "imported chat" in the interface, code or docs.
- **Source**: **Desktop** or **CLI**. Never "origin" in the interface. `origin` is the code's word for what a chat
  was continued from.
- **Continue**: the action. Its result is a chat. Never "import", "attach" or "resume" in the interface.
- **Fork**: the engine's word, used in code and docs. The interface says "Continue".
- **Registry**: Claude Code's files of its live processes.
- **Working**, **Open**: the two states of a Claude session that runs. A session that does not run has no state.
- **Engine**: the code's word for a coding CLI and its id (`claudecode`, `codex`, `opencode`). **Manifest**: the
  image's list of the CLIs it can install. Never "provider" for a CLI: a provider profile holds a credential.

## Checks By Hand

A phase with a page is checked from `make up` at 1280 px and at 375 px, in light and dark, and its commit body states
what was checked. A check that starts a turn uses the person's own Claude Code sign-in, so each one needs the owner's
go-ahead. No check sends a turn to a Claude session of the owner: the checks make their own sessions in a temporary
directory and remove them with `claude purge`.

---

## Phase P1 — Engine facts

No product behavior. This phase turns the facts of the README's table into checks, and answers the open points.

### Deliverables

- [x] `scripts/chat-engine-facts.sh` checks the facts of the README's table that need a turn: a fork from another
      directory, the fork's file and id, the unchanged session, a later resume of the fork, a fork in the middle of a
      turn, the lost turn of a second process, and the refused resume beside a copy.
- [x] The script checks the registry: the entry of a live process, `busy` and `idle`, the entry gone after an end, the
      entry left after `kill -9`, and how `procStart` compares with the process's start time.
- [x] The script checks that a fork's transcript holds the earlier turns as lines.
- [x] The script removes what it made: its transcripts with `claude purge`, and a registry entry it left behind.
- [x] The README records the `entrypoint` of a terminal session, when the owner has one open. No agent answers the
      CLI's trust question. The plan does not wait for this value.
- [x] One fork of a long session that the script makes itself, of about 200,000 tokens on Haiku: the README records
      whether the first turn fits and what it costs.
- [x] The README's table and its open points state the results. A fact that fails stops the plan before P2.

---

## Phase P2 — List and read

The API only. No page yet.

### Deliverables

- [x] `internal/ai`: a scan of every project folder under the configuration directory, with the existing cache and
      the existing bounds (14 days, 50 sessions). It gives each session's id, title, directory, `entrypoint`, last
      change and number of messages.
- [x] The scan leaves out a transcript of the chats' directory, a conversation of a session record, a harness session
      and an `sdk-cli` transcript.
- [x] `internal/ai`: the registry reader. An entry counts only when its process is alive and started at `procStart`.
      It gives `status` and `name`. It opens no `.key` file and no socket.
- [x] A session's workspace is the local workspace whose path is the session's directory, else none.
- [x] `GET /api/chat/claude-sessions`: the list, with `id`, `title`, `source`, `directory`, `workspace`, `state`
      (`working`, `open` or none), `messages` and `updatedAt`.
- [x] `GET /api/chat/claude-sessions/:id/turns?before=&limit=`: a page of the conversation, in the shape of a chat's
      turns.
- [x] Both routes belong to the capability `chat` in the route policy.
- [x] An id that is no listed session answers 404. The id never becomes a path by itself: the server looks it up in
      its own scan.
- [x] Tests: the scan's exclusions, a stale registry entry, a session in no workspace, the two routes and their
      capability.

---

## Phase P3 — The section and the page

### Deliverables

- [x] The left nav's section **Claude sessions** under **Chats**: collapsed at first, with its count, grouped by
      workspace, with **Other folders** last.
- [x] A row: the title, the source mark and the state. No green dot.
- [x] The search of the chat history also filters Claude sessions.
- [x] The route `chat/claude/<id>`: the read-only page with the chat timeline, the line with source and directory,
      and no composer. It loads older turns as the chat page does.
- [x] While the session runs, the page reads the newest turns again every few seconds, and stops when it is hidden.
- [x] A session that is gone, for example purged, shows "This session is no longer on this machine."
- [x] The section is absent without the capability `chat`.
- [x] The drawer below 1020 px shows the section as the wide nav does.
- [x] `frontend`: the sync of the vendored files.
- [x] Tests: the section, the grouping, the search, the read-only page and its missing session.

---

## Phase P4 — Continue

### Deliverables

- [x] One migration: `origin_conversation` and `origin_source` on `chats`.
- [x] `POST /api/chat/sessions` accepts `fromClaudeSession`. It creates a chat with the origin, the session's title
      and, when the session's directory is a local workspace, the link, with `linkedBy` `person`.
- [x] `internal/chat`: the first turn of a chat with an origin forks. The invocation carries the origin, and the
      engine adds `--resume <origin> --fork-session` to `--session-id <new>`. Later turns resume `<new>`.
- [x] A first turn that the engine refuses, for example because the session is gone, fails the turn with the engine's
      words. The next message tries the fork again.
- [x] The first turn of a fork chat books the turn's cost and not the session's. The facts script shows which figure
      of the engine's result gives it, and a test holds the sum.
- [x] The chat page loads the history of a fork chat before its first turn from the Claude session, and from the
      chat's own transcript after it.
- [x] The read-only page's button **Continue in Kode Stream**, with the session's size beside it. It opens the new
      chat with the composer in focus.
- [x] The chat header's line **Continued from a Claude session**, with the source and a link to the session's page.
- [x] A chat never resumes a Claude session without `--fork-session`, never copies its transcript, and never sends a
      message to its process, and no part of Kode Stream reads a registry key or socket. A test of the chat engine's
      arguments holds the first part. **Continue here** on a card is a person's own interactive terminal and resumes in
      place, so it is outside this rule.
- [x] `frontend`: the sync of the vendored files.
- [x] Tests: the arguments of a first and a later turn, the origin in the store, the refused fork, the header and
      the button.
- [x] By hand, with the owner's go-ahead: continue a session of the check's own making, once while it waits and once in
      the middle of its turn. What the session's transcript held before has the same checksum after. Every step passed
      in both cases, but the second message after a reload was not run for the session in the middle of its turn.

---

## Phase P5 — The image's engines

The image only. A local server reads no `KS_ENGINES` and behaves as before.

### Deliverables

- [x] `deploy/docker/image/kode-stream/engines`: the manifest, with a line for Claude Code and a line for Codex. Each
      line holds the engine id, the command, the package and the version.
- [x] The Dockerfile's `ENGINES` argument, by default `claudecode`. A script beside the manifest installs the lines
      it names in one `npm install`, and fails on an id outside the manifest.
- [x] The Dockerfile sets `KS_ENGINES` to the same list. `CLAUDE_CODE_VERSION` and `CODEX_VERSION` go: the manifest
      holds the versions.
- [x] Claude Code in the manifest is the version that the Engine Facts ran on.
- [x] `internal/workspace/settingsfile`: the engines that count. Unset `KS_ENGINES` gives every engine. A value that
      names an unknown id stops the server at start.
- [x] `kode-stream workspaces check` refuses a role whose engine does not count, and names the workspace, the role
      and the engine.
- [x] The server refuses to move a role to such an engine where it validates a workspace's settings. Settings → AI
      tools says of a provider outside the list that the image does not hold it.
- [x] `scripts/image-check.sh` reads the manifest: a probe of each installed CLI, and a failure when a CLI that
      `ENGINES` does not name is on the path. It builds the default image and one with every line of the manifest.
      The Codex sandbox line stays for an image that holds Codex.
- [x] A test holds that every id of the manifest is an engine of the code.
- [x] The local stacks under `deploy/docker/local` state what their image holds.
- [x] `deploy/README.md`, `deploy/headless-harness.md` and `deploy/cluster-deployment.md`: the manifest, `ENGINES`,
      `KS_ENGINES` and how to add a CLI.
- [x] `deployment`: its README says what the image holds and how the build job adds a CLI. One commit there.
- [x] Tests: the engines that count, the check's refusal, the settings' refusal.

---

## Phase P6 — Docs and wiki

### Deliverables

- [x] `wiki/domains/workspace/concepts/chat.md` and `reference/chat-reference.md`: Claude sessions, the section, the
      read-only page, Continue, the origin, the three routes and the engine's flags.
- [x] `wiki/domains/workspace/concepts/agent-sessions.md`: where a Claude session shows.
- [x] `wiki/platform/storage-reference.md`: the two columns.
- [x] `docs/architecture/overview.md` and `README.md`: Claude sessions, one paragraph each.
- [x] `docs/development.md`: what the facts script checks.
- [x] `wiki/platform/harness-reference.md` and the page that owns the image: the manifest, `ENGINES` and
      `KS_ENGINES`.
- [x] `AGENTS.md`: the rule for Chat that P4 states.
- [x] `plan.yaml`: `status: done`.

## Stop Points

- After P1, when a fact fails or the registry does not tell a live process from a dead one.
- After P1, when a fork of a long session does not fit or costs more than the owner accepts.
- Before each check by hand that starts a turn.
- Before any push. The image reaches a cluster only after a push to GitHub and a run of the build job.
