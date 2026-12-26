---
slug: workspace-card-agent-sessions
title: Card Agent Sessions
pageType: CONCEPT
topics: workspace, workstream, sessions, claude, terminal
summary: A Workstream card shows its live agent sessions and chats, points to the window that holds them, and resumes the user's Claude Code conversations.
sourceRef: |
  PM-043 (plan retired) | Overview
  PM-043 (plan retired) | Components
  PM-043 (plan retired) | Boundaries
  KS-011 (plan retired) | The page
  KS-012 (plan retired) | Kode Stream never writes to a Claude session
  KS-014 plan | A chat is the interactive session
lastVerified: 2026-12-26
---

## Agents On The Card
<!-- chunkId: workspace-card-agent-sessions-card -->
<!-- keywords: agent chip, plus count, hollow chip, launcher -->

[live] A card shows one green robot chip per live session launched from it, at most three, then `+N`. A chat on the card is such a session while it answers or asks. Each chip's tooltip names the provider. A Claude Code conversation from the user's own terminal, active in the last ten minutes, gets a dashed terminal chip. A card with neither offers a launcher on hover or focus. Evidence: `web/src/features/workstream/AgentsPanel.tsx:47`, `web/src/features/workstream/useItemSessions.ts:8`.

Each chip is its own button, and never previews or drags the card. A live session's chip shows its window. A terminal conversation's chip opens it in the drawer. The launcher and `+N` open the drawer on the Agents tab. Documentation cards have no chips. Evidence: `web/src/features/workstream/AgentsPanel.tsx:60`, `web/src/features/workstream/PlanCard.tsx:105`.

[live] A card whose request came from one of the person's chats has a chat mark. It opens that chat. That chat made the request and does not work on the card, so it has no chip there. Evidence: `web/src/features/workstream/PlanCard.tsx:106`, `web/src/pages/WorkstreamPage.tsx:103`. See [[workspace-chat]].

## Agents Tab And Agent Pane
<!-- chunkId: workspace-card-agent-sessions-drawer -->
<!-- keywords: drawer, session row, agent pane, docked window -->

[live] The drawer's Agents tab holds the card's live sessions, the Claude conversations that mention it, and ended sessions under **Earlier**. Its launcher has two tiles: **New session**, and **Run headless** while the card has no run. A card with a headless run opens the tab on a **Headless run** | **Sessions** switch, on **Headless run**. Evidence: `web/src/features/workstream/AgentsPanel.tsx:70`.

[live] A live session shows as a row: its agent's face, its name, its state, what it does now and where its window is. The row reads **In its window**, **Docked on the right**, **Minimized**, **In its Canvas node** or **No window open**. What it does now is the title the agent gives its terminal. A click shows the window, and the document stays in the drawer. A session started from the tab opens in the window. A chat's row has the chat's title, and says **Needs you** with what it asks for. Evidence: `web/src/features/ai-session/SessionRow.tsx:29`, `web/src/features/ai-session/SessionRow.tsx:16`, `web/src/features/ai-session/AISessionLaunchControl.tsx:24`. See [[workspace-ai-session-launch]] for the window.

[live] A chat between its turns is under **Earlier** as **Answered**, and a click shows its window. Any other ended session, a terminal conversation or a headless agent has no window. Picking one puts it in the agent pane, in the document's place, and the pane's close button brings the document back. Evidence: `web/src/features/workstream/AgentsPanel.tsx:123`.

[live] The drawer stands beside a window docked on the right, and is as narrow as the room the window leaves. Escape typed into a session's terminal goes to the agent and does not close the drawer. Evidence: `web/src/features/workstream/plan-drawer/PlanPreviewDrawer.tsx:52`, `web/src/features/workstream/plan-drawer/PlanPreviewDrawer.tsx:106`.

## A Chat On The Card
<!-- chunkId: workspace-card-agent-sessions-chat -->
<!-- keywords: new session, chat, first message, ask before edits, needs you -->

[live] **New session** offers **Chat** for Claude Code and a terminal for every provider, in the card's drawer and on the item page. A chat starts at **Ask before edits**, takes the card's context as its first message, and opens in the session window. That message is the text a terminal of the same choice gets as its prompt. A server without the capability `chat` offers no chat. Evidence: `web/src/features/ai-session/AISessionLaunchDialog.tsx:55`, `web/src/features/chat/chatSessions.ts:34`, `internal/ai/ai_chat_sessions.go:179`, `web/src/features/ai-session/AISessionLaunchControl.tsx:76`.

[live] The chat's session record ties it to the card. The chat leaves the card when a person deletes it or gives it another workspace. On a branch without the card's plan, the record names no plan, and the chat does not show on a card. Evidence: `internal/chat/sessions.go:52`, `internal/ai/ai_chat_sessions.go:91`. See [[workspace-chat]].

## Keeping A Session Alive
<!-- chunkId: workspace-card-agent-sessions-keep-alive -->
<!-- keywords: session window, last viewer, fresh grant, reload, reconnect -->

[live] Kode Stream cancels an embedded process 15 seconds after its last viewer leaves. The session window is that viewer. It stays on every page, so closing the drawer, opening another card or leaving the page stops nothing. A Canvas node draws its own terminal and is its viewer, and the window lets that session go once the node's terminal is connected. When the node leaves the page, the window takes over its session, so leaving the Canvas stops nothing. After a reload, the window reconnects the live sessions its browser tab held, each with a fresh grant. Evidence: `internal/ai/ai_terminal_repository.go:99`, `web/src/App.tsx:291`, `web/src/features/ai-session/terminalSessions.ts:234`, `web/src/features/ai-session/SessionTerminal.tsx:32`, `web/src/features/ai-session/SessionTerminal.tsx:35`.

[live] Closing a session's terminal in the window stops its process, after a confirmation. A closed or cancelled session leaves the card at once. Evidence: `web/src/features/ai-session/EmbeddedTerminal.tsx:116`, `web/src/features/workstream/useItemSessions.ts:56`.

[live] A dropped terminal reconnects for fifteen seconds, with a fresh grant each try. A terminal size outside the PTY limits gets an error, not a closed channel. Evidence: `web/src/features/ai-session/EmbeddedTerminal.tsx:82`, `internal/server/api/terminal_channel.go:139`.

## Claude Code Conversations
<!-- chunkId: workspace-card-agent-sessions-claude -->
<!-- keywords: transcript, continue here, resume in place, lost turn -->

[live] Kode Stream reads the user's Claude Code conversations in the workspace root from Claude Code's project directory. It ties each one to the items that the prompts, replies, or file reads and edits name. A plan named only in tool output, or in the context Claude Code attaches to a prompt such as its git status, does not count. The items come most named first. Agent Space groups a conversation under a plan only on a clear match: the one plan whose key its topic or branch names, or its only item. Otherwise it groups under **Claude Code**. The card drawer lists it under every item it names. Evidence: `web/src/features/sessions/agentSessions.ts:92`, `web/src/features/workstream/useItemSessions.ts:109`. A conversation shows its last turns read-only, with **Continue here**, which resumes it in the session window. Evidence: `internal/ai/claude_transcripts.go:136`, `internal/ai/claude_transcript_scan.go:128`, `internal/ai/ai_embedded_service.go:156`.

An embedded Claude session is named after its conversation, so Kode Stream's own conversations never show as the user's.

[live] **Continue here** runs `claude --resume <id>`, as a person would in a terminal of their own. It makes no fork: the conversation goes on under its own id, in its own transcript. Evidence: `internal/ai/ai_embedded_service.go:198`. A conversation written in the last two minutes may still be open elsewhere, so the pane asks the person to close it there first. When another process holds the conversation, a turn can be lost, because neither process sees the other's turns. Evidence: `web/src/features/workstream/AgentsPanel.tsx:189`, `web/src/features/workstream/AgentsPanel.tsx:207`, `scripts/chat-engine-facts.sh:649`. To leave the conversation as it is, continue it from the left nav's **Claude sessions**, which makes a chat. See [[workspace-chat]].

## Across The Workbench
<!-- chunkId: workspace-card-agent-sessions-workbench -->
<!-- keywords: ephemeral node, pin to canvas, open on card -->

[live] A session from a card is an ordinary embedded session with a plan reference. The Sessions list shows it while live and after. The Canvas draws it beside its plan only while live, unless it is pinned, moved or resized. Evidence: `internal/canvas/projection_nodes.go:52`.

Agent Space opens an interactive session on its card with **Open on card**. Once the harness works on a card, its Agents tab also shows the run, and a harness agent opens there as its conversation. See [[workspace-agent-sessions]]. Evidence: `web/src/features/sessions/SessionBrowser.tsx:297`, `web/src/features/workstream/AgentsPanel.tsx:213`.

## Plan Progress
<!-- chunkId: workspace-card-agent-sessions-plan-progress -->
<!-- keywords: plan progress, agent stream, phase checkboxes, polling -->

[live] An interactive session or a terminal conversation shows the plan's **Progress** above its detail, as an Agent Stream of four steps taken from what the board knows. Plan is done once `implementation-plan.md` has phases. Build counts the ticked checkboxes, works while an agent is live, and is done when every phase is ticked. Check shows the latest verify started on the plan page. Done follows `plan.yaml`, and waits on the person while the plan is in review. Build opens the agent, and Check opens Quality. The person can fold Progress away, and the fold holds. Evidence: `web/src/features/plan-flow/itemPipeline.ts:14`, `web/src/features/item-workspace/ItemAgentsView.tsx:163`.

[live] The phases come from `implementation-plan.md`: each `### Phase <ID>: <title>` heading, its checkboxes up to the next heading of the same or a higher level, and its wave from the Delegation table. A phase is done when every checkbox is ticked. Evidence: `web/src/features/plan-flow/planPhases.ts:2`.

[live] Progress reads the checkout's `implementation-plan.md` again every 4 seconds while an agent is live and every 15 seconds otherwise, so ticks show before a commit. Evidence: `web/src/features/plan-flow/usePhases.ts:46`, `web/src/features/item-workspace/ItemAgentsView.tsx:158`.

[live] A headless run in a plan's Agents tab shows its own Agent Stream, as [[platform-harness]] describes. Evidence: `web/src/features/sessions/HarnessSessionDetail.tsx:138`.

## Not supported
<!-- chunkId: workspace-card-agent-sessions-not-supported -->
<!-- keywords: sign-in, other agents, external terminal, worktree -->

[live] Conversation discovery runs only on a server nobody signs in to, because the transcripts live in the home of whoever runs it. Conversations of agents other than Claude Code, and sessions in Terminal.app, iTerm2 or WezTerm, do not show on the card. Every session shares the checkout. Evidence: `internal/ai/claude_transcripts.go:116`.

## Known conflicts
<!-- chunkId: workspace-card-agent-sessions-known-conflicts -->
<!-- keywords: session window, drawer close, process cancel, interactive resume -->

- "Closing the drawer stops the agent." It does not. The terminal is in the session window, which stays. Evidence: `web/src/App.tsx:291`.
- "**Continue here** forks the conversation, as **Continue in Kode Stream** does." It does not. It is a person's own interactive terminal, so the conversation goes on in place. The process gets `--resume` without `--fork-session`. Evidence: `internal/ai/ai_embedded_service.go:198`.

## Related pages

See [[workspace-card-agent-sessions-reference]], [[workspace-agent-sessions]] and [[workspace-ai-session-launch]].
