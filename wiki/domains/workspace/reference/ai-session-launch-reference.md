---
slug: workspace-ai-launch-reference
title: AI Session Launch Reference
pageType: REFERENCE
topics: launch request, prompt resolution, capability discovery, PTY, terminal layout, launch guard
summary: Reference for composing, validating, launching, presenting, and recording embedded and external AI sessions.
sourceRef: |
  PM-018 (plan retired) | External launch contract
  PM-020 (plan retired) | Embedded PTY and presentation contracts
  PM-027 (plan retired) | Prompt, capability, and layout contracts
  KS-014 (plan retired) | A chat is the interactive session
lastVerified: 2026-12-26
---

# AI Session Launch Reference

## Prompt Resolution
<!-- chunkId: workspace-ai-launch-reference-prompt -->
<!-- keywords: preset, promptDraft, customPrompt, capability discovery -->

[live] The service accepts a preset, a `promptDraft` or the older `customPrompt`, and rejects an ambiguous mix. An edited draft can keep its preset identity. Evidence: `internal/ai/ai_launch_service.go:198`.

[live] `POST /api/items/{id}/ai-sessions/prompt` takes the input of an embedded launch and starts nothing. It answers `workspaceId`, `itemKey`, `title` and `prompt`: what a chat on the card starts with. `title` is the card's key and title, and the page names the chat with it before the first message. `prompt` is the text among the arguments that a terminal of the same input gets. The route needs the capability `ai`, and it refuses what the launch refuses. Evidence: `internal/server/api/gin_routes.go:357`, `internal/ai/ai_chat_sessions.go:181`, `internal/ai/ai_chat_sessions.go:209`, `internal/ai/ai_chat_sessions.go:214`, `web/src/features/chat/chatSessions.ts:29`.

Selected skills and agents are normalized against provider discovery. Discovery reads the provider's capability roots in the workspace and app configuration. It never treats arbitrary files as tools.

## Launch Guards
<!-- chunkId: workspace-ai-launch-reference-guards -->
<!-- keywords: expected branch, observed commit, idempotency, record write -->

[live] An embedded launch carries the expected workspace and branch, the observed commit and an idempotency key. Evidence: `internal/ai/ai_embedded_service.go:37`.

The service revalidates context before the process starts. A mismatch blocks the launch with recovery context and never switches branches. Session records are written around process state changes, so a failed write cannot leave an untracked process running.

## Embedded PTY Contract
<!-- chunkId: workspace-ai-launch-reference-pty -->
<!-- keywords: resize, channel, cancel, exit state -->

[live] The embedded adapter starts a bounded PTY, supports resize, streams through a session channel and tracks exit state. Evidence: `internal/ai/ai_terminal_repository.go:105`, `internal/ai/ai_terminal_repository.go:289`.

[live] The **X** of a running terminal asks "Cancel the running AI session and close the terminal?", and then calls `DELETE /api/ai/sessions/{id}`. The **X** of an ended terminal only takes its tab away. A Canvas node's terminal is hidden, never cancelled. A chat's tab calls no route when it closes. Evidence: `web/src/features/ai-session/EmbeddedTerminal.tsx:116`, `web/src/features/ai-session/SessionTerminal.tsx:83`, `web/src/features/ai-session/terminalSessions.ts:114`.

## Presentation Modes
<!-- chunkId: workspace-ai-launch-reference-presentation -->
<!-- keywords: window shape, docked width, clamping, local storage, session storage -->

[live] The session window has four modes. Evidence: `web/src/features/ai-session/sessionWindowShape.ts:3`.

| Mode         | How it is drawn                                                                        |
|--------------|----------------------------------------------------------------------------------------|
| `floating`   | At its own place and size, at least 520 by 340 px. It moves, and resizes from a corner |
| `side_panel` | Docked on the right, at least 420 px wide. It resizes from its left edge               |
| `maximized`  | Over the whole viewport                                                                |
| `minimized`  | As a corner chip, with every terminal connected. It restores to the last expanded mode |

- The browser stores the mode, place, size and docked width in `localStorage`, under `kodeStream.sessionWindow.shape`. The window keeps them inside the viewport when it loads and when the viewport changes. Evidence: `web/src/features/ai-session/sessionWindowShape.ts:34`, `web/src/features/ai-session/terminalSessions.ts:230`.
- A docked window leaves 484 px for the card's drawer. A viewport too narrow for both draws the window maximized. Evidence: `web/src/features/ai-session/sessionWindowShape.ts:21`, `web/src/features/ai-session/sessionWindowShape.ts:68`.
- The app's shell reads the docked window's width and leaves it as padding on the right, so the header and the page stand beside the window. A page wider than what is left scrolls sideways. The card's drawer and the drawer of a task without a plan take their right edge from the same width. Evidence: `web/src/App.tsx:155`, `web/src/features/ai-session/terminalSessions.ts:271`, `web/src/features/workstream/plan-drawer/PlanPreviewDrawer.tsx:52`, `web/src/features/harness/RunDrawer.tsx:65`.
- A browser tab keeps the records of the live sessions its window holds in `sessionStorage`, under `kodeStream.sessionWindow.sessions`. A reload connects each with a fresh grant and drops one that has ended. The ids of the chats that the window holds and the tab in front stand there too. Evidence: `web/src/features/ai-session/terminalSessions.ts:238`, `web/src/features/ai-session/terminalSessions.ts:288`.

## Not supported
<!-- chunkId: workspace-ai-launch-reference-not-supported -->
<!-- keywords: shell injection, request executable, branch mutation -->

[live] A request cannot name an executable. A branch mismatch never triggers a checkout. Evidence: `internal/ai/ai_external_launch.go:105`.

## Known conflicts
<!-- chunkId: workspace-ai-launch-reference-known-conflicts -->
<!-- keywords: custom prompt, compatibility field, current clients -->

- "Clients send `customPrompt`." Current clients send `promptDraft`. `customPrompt` is a compatibility field.

## Related pages

See [[workspace-ai-session-launch]] and [[workspace-terminal-canvas-reference]].
