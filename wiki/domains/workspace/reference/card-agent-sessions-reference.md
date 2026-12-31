---
slug: workspace-card-agent-sessions-reference
title: Card Agent Sessions Reference
pageType: REFERENCE
topics: sessions, claude, transcripts, api, canvas
summary: Reference for Claude conversation discovery, transcript tails, resume, board polling, ephemeral Canvas session nodes, and conversation and headless run nodes on the Canvas.
sourceRef: |
  PM-043 (plan retired) | Implementation Plan
  KS-012 (plan retired) | Kode Stream never writes to a Claude session
  KS-014 (plan retired) | A chat is the interactive session
lastVerified: 2026-12-26
---

## Conversation Discovery
<!-- chunkId: workspace-card-agent-sessions-reference-discovery -->
<!-- keywords: claude config dir, project directory, fourteen days, fifty files -->

[live] `GET /api/workspaces/{id}/claude-transcripts?branch=` reads `$CLAUDE_CONFIG_DIR` or `~/.claude`, then `projects/<workspace path with each non-alphanumeric character as ->`. It keeps UUID-named transcripts changed in the last 14 days, at most 50, whose recorded working directory is the workspace path. Evidence: `internal/ai/claude_transcripts.go:24`, `internal/ai/claude_transcripts.go:136`.

Each result carries the conversation ID, branch, first and last activity, the count of text turns, and the branch's items it mentions as a whole token: the item path, or its identifier when that contains a digit. Only prompts, replies and tool-call inputs count. Conversations named by a session record are left out. Scans are cached per file until its size or modification time changes. Evidence: `internal/ai/claude_transcript_scan.go:27`, `internal/ai/claude_transcript_scan.go:105`.

## Transcript Tail
<!-- chunkId: workspace-card-agent-sessions-reference-tail -->
<!-- keywords: last turns, uuid check, sign-in 404, not stored -->

[live] `GET /api/workspaces/{id}/claude-transcripts/{sessionId}/tail?limit=` returns at most 50 text turns, each cut at 4,000 characters. A non-UUID ID returns `invalid_claude_session`. A conversation outside the workspace's directory returns 404. Transcripts are read on request and never stored. Both routes return 404 on a server with sign-in. Evidence: `internal/ai/claude_transcripts.go:209`, `internal/server/api/ai_controller.go:163`.

## Resume
<!-- chunkId: workspace-card-agent-sessions-reference-resume -->
<!-- keywords: resumeClaudeSessionId, claude resume, intent, record id -->

[live] `POST /api/items/{id}/ai-sessions/embedded` with `resumeClaudeSessionId` runs `claude --resume <id>` through the same branch, revision and idempotency guards as a new launch. The record has intent `resume` and ID `embedded-<conversation>-<suffix>`. An unknown conversation returns `claude_session_not_found` (404). Evidence: `internal/ai/ai_embedded_service.go:156`.

[live] The resume passes no `--fork-session`, so the terminal goes on in the person's own conversation and writes to its transcript. The record names the conversation, so the conversation leaves the lists of the person's own. Evidence: `internal/ai/ai_embedded_service.go:198`, `internal/ai/claude_transcripts.go:286`.

[live] A new embedded Claude launch passes `--session-id <uuid>` and is recorded as `embedded-<uuid>`. Evidence: `internal/ai/ai_embedded_service.go:16`.

## Board Polling
<!-- chunkId: workspace-card-agent-sessions-reference-polling -->
<!-- keywords: ten seconds, visibility, session started event -->

[live] The board loads the branch's session records and the workspace's conversations every 10 seconds while visible, and again when a session starts or ends, when a card's chat starts or ends a turn, or when the page becomes visible. After a refusal it stops asking for conversations until the workspace or branch changes. Evidence: `web/src/features/workstream/useItemSessions.ts:7`.

## Chat Records
<!-- chunkId: workspace-card-agent-sessions-reference-chat-records -->
<!-- keywords: chat record, intent chat, running, exited, one record -->

[live] The record of a chat on a card has the ID `chat-<chat id>` and the intent `chat`. It has no terminal, so its state alone says whether it is live. Evidence: `internal/ai/ai_chat_sessions.go:14`, `internal/ai/session_record_service.go:98`.

| Chat                  | Record's state |
|-----------------------|----------------|
| `answering`, `asking` | `running`      |
| `idle`                | `exited`       |
| `failed`              | `failed`       |
| `interrupted`         | `interrupted`  |

Evidence: `internal/server/chat_sessions.go:11`.

- A turn that starts writes the record, with the branch and the commit of the checkout. A turn on another branch than the last starts the record again. The end of a turn changes the state alone. Evidence: `internal/ai/ai_chat_sessions.go:31`.
- The plan reference is the item on that branch whose identifier, or else whose folder name, is the chat's `itemKey`. Evidence: `internal/ai/ai_chat_sessions.go:108`.
- Deleting the chat removes the record, and so does a change of its workspace. Evidence: `internal/chat/sessions.go:64`.
- A record that cannot be written is logged and stops no turn. Evidence: `internal/chat/sessions.go:48`.

## Ephemeral Canvas Nodes
<!-- chunkId: workspace-card-agent-sessions-reference-ephemeral -->
<!-- keywords: unplaced, beside plan, pin, projection flag -->

[live] A live terminal session with a plan reference and no placement, whose plan is placed, is projected with `ephemeral: true` to the right of its plan, expanded. Moving, resizing, collapsing or **Pin to Canvas** places it. Evidence: `internal/canvas/projection_nodes.go:52`.

## Conversations And Headless Runs On The Canvas
<!-- chunkId: workspace-card-agent-sessions-reference-canvas-agents -->
<!-- keywords: terminal conversation node, headless run node, agent row, agent_works_on -->

[live] The Canvas draws the 12 latest terminal conversations of the branch and the 12 latest headless runs of the workspace in one row below every other node. Each node is `ephemeral: true` and is never placed, so it cannot be moved, collapsed or removed. It leaves the Canvas when its source drops it. Evidence: `internal/canvas/agent_nodes.go:72`.

[live] An `agent_works_on` connection joins a conversation to the first plan on the Canvas that it names, and a headless run to the plan whose identifier is the run's ticket key. Selecting a conversation shows its latest turns and **Continue here**. Selecting a headless run offers **Open run**. Evidence: `internal/canvas/agent_nodes.go:122`, `web/src/features/canvas/CanvasWorkbench.tsx:192`, `web/src/features/canvas/CanvasWorkbench.tsx:208`.

## Not supported
<!-- chunkId: workspace-card-agent-sessions-reference-not-supported -->
<!-- keywords: transcript storage, sign-in discovery, older transcripts -->

Transcripts older than 14 days, more than 50 transcripts, transcript storage and discovery on a server with sign-in.

## Known conflicts
<!-- chunkId: workspace-card-agent-sessions-reference-known-conflicts -->
<!-- keywords: tool output mention, item linking, injected context -->

- "A plan path in a tool's output links the conversation to the plan." It does not. Only prompts, replies and tool-call inputs count.
- "`resumeClaudeSessionId` forks the conversation." It does not. Only a chat's first turn forks. See [[workspace-chat-reference]]. Evidence: `internal/ai/ai_embedded_service.go:198`, `internal/chat/adapters/claudecode/claudecode.go:98`.

## Related pages

See [[workspace-card-agent-sessions]] and [[workspace-session-focus-reference]].
