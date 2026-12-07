---
slug: workspace-card-agent-sessions
title: Card Agent Sessions
pageType: CONCEPT
topics: workspace, workstream, sessions, claude, terminal
summary: A Workstream card shows its live agent sessions, opens their terminal in its drawer, and resumes the user's Claude Code conversations.
sourceRef: |
  PM-043 | Overview
  PM-043 | Components
  PM-043 | Boundaries
lastVerified: 2026-10-03
---

## Agents On The Card
<!-- chunkId: workspace-card-agent-sessions-card -->
<!-- keywords: agent chip, plus count, hollow chip, launcher -->

[live] A card shows one green robot chip per live session launched from it, at most three, then `+N`. Each chip's tooltip names the provider. A Claude Code conversation from the user's own terminal, active in the last ten minutes, gets a dashed terminal chip. A card with neither offers a launcher on hover or focus. Evidence: `web/src/features/workstream/AgentsPanel.tsx:42`, `web/src/features/workstream/useItemSessions.ts:8`.

Each chip is its own button. Clicking it opens that agent and never previews or drags the card. Documentation cards have no chips. Evidence: `web/src/features/workstream/PlanCard.tsx:85`.

## Agents Tab And Agent Pane
<!-- chunkId: workspace-card-agent-sessions-drawer -->
<!-- keywords: drawer, main pane, back to document, pop out -->

[live] The drawer's Agents tab holds a launcher, the card's live sessions, the Claude conversations that mention it, and ended sessions under **Earlier**. Picking one replaces the document in the main pane with that agent. Evidence: `web/src/features/workstream/AgentsPanel.tsx:64`.

The pane shows the live terminal beside a Changes view, **Pop out to dock** and **Back to document**. Escape typed into the terminal goes to the agent and does not close the drawer. Evidence: `web/src/features/workstream/plan-drawer/PlanPreviewDrawer.tsx:99`.

## Keeping A Session Alive
<!-- chunkId: workspace-card-agent-sessions-dock-hand-off -->
<!-- keywords: dock hand-off, last viewer, fresh grant, reconnect -->

[live] Kode Stream cancels an embedded process shortly after its last viewer leaves. So the drawer keeps every opened live session's terminal mounted, hidden. Closing the drawer, opening another card or leaving the page hands each one to the terminal dock with a fresh grant. A closed or cancelled session leaves the card at once. Evidence: `web/src/features/workstream/AgentsPanel.tsx:142`, `web/src/features/workstream/AgentsPanel.tsx:113`.

[live] A dropped terminal reconnects for fifteen seconds, with a fresh grant each try. A terminal size outside the PTY limits gets an error, not a closed channel. Evidence: `web/src/features/ai-session/EmbeddedTerminal.tsx:65`, `internal/server/api/terminal_channel.go:139`.

## Claude Code Conversations
<!-- chunkId: workspace-card-agent-sessions-claude -->
<!-- keywords: transcript, continue here, resume, fork -->

[live] Kode Stream reads the user's Claude Code conversations in the workspace root from Claude Code's project directory. It ties each one to the items that the prompts, replies, or file reads and edits name. A plan named only in tool output, or in the context Claude Code attaches to a prompt such as its git status, does not count. The items come most named first, and the first one titles and groups the conversation. A conversation shows its last turns read-only, with **Continue here**, which resumes it in an embedded terminal. Evidence: `internal/ai/claude_transcripts.go:122`, `internal/ai/claude_transcript_scan.go:120`, `internal/ai/ai_embedded_service.go:153`.

An embedded Claude session is named after its conversation, so Kode Stream's own conversations never show as the user's. A conversation written in the last two minutes may still be open elsewhere. Continuing it forks it, and the pane says so. Evidence: `web/src/features/workstream/AgentsPanel.tsx:234`.

## Across The Workbench
<!-- chunkId: workspace-card-agent-sessions-workbench -->
<!-- keywords: ephemeral node, pin to canvas, open on card -->

[live] A session from a card is an ordinary embedded session with a plan reference. The Sessions list shows it while live and after. The Canvas draws it beside its plan only while live, unless it is pinned, moved or resized. Evidence: `internal/canvas/projection_nodes.go:52`.

Agent Space opens an interactive session on its card with **Open on card**. Once the harness works on a card, its Agents tab also shows the run, and a harness agent opens there as its conversation. See [[workspace-agent-sessions]]. Evidence: `web/src/features/sessions/SessionBrowser.tsx:199`, `web/src/features/workstream/AgentsPanel.tsx:24`.

## Plan Flow

[live] The Flow draws the Agent Planner that wrote a plan, its phases, the Agent Implementer that works through them and the Agent Checker, in the order the work moves. A phase opens to its checkboxes. An agent's name opens that agent. The phases sit under the planner, and the implementer and checker stand beside the phases. On a headless run each box opens its step: the planner the plan, the implementer the build, the checker the code check. When the run's copy is gone, the phases say so. The working agent's box pulses and its arrow's dashes run, and the box it leaves glows once. While an agent builds or checks, the first open phase breathes and fills a line by its checkboxes. A phase that closes draws its check, slides into the done group and runs step 6. Motion stops when the system asks for reduced motion. On an interactive or terminal plan the Flow reads the checkout's implementation-plan.md again every 4 seconds while an agent is live and every 15 seconds otherwise, so ticks show before a commit. Evidence: `web/src/features/plan-flow/PlanFlow.tsx:66`.

[live] The phases come from `implementation-plan.md`: each `### Phase <ID>: <title>` heading, its checkboxes up to the next heading of the same or a higher level, and its wave from the Delegation table. A phase is done when every checkbox is ticked. A phase with no checkboxes shows **no checklist**. Open phases are outlined in the accent colour. Evidence: `web/src/features/plan-flow/planPhases.ts:2`.

[live] A headless run in a plan's Agents tab has a **Pipeline | Flow** switch where its steps are. Flow reads the plan from the run's own branch. The choice holds for every run, and Pipeline comes first. Evidence: `web/src/features/sessions/HarnessSessionDetail.tsx:145`.

[live] An interactive session or a terminal conversation shows the plan's Progress above its detail, with the same **Pipeline | Flow** switch, and the choice is shared with headless runs. The person can fold it away, and the fold holds. Its pipeline has four steps taken from what the board knows: Plan is done once `implementation-plan.md` has phases. Build counts the ticked checkboxes, works while an agent is live, and is done when every phase is ticked. Check shows the latest verify started on the plan page. Done follows `plan.yaml`, and waits on the person while the plan is in review. Plan opens the Flow, Build opens the agent, and Check opens Quality. Evidence: `web/src/features/plan-flow/itemPipeline.ts:14`, `web/src/features/item-workspace/ItemAgentsView.tsx:164`.

## Not supported
<!-- chunkId: workspace-card-agent-sessions-not-supported -->
<!-- keywords: cloud, other agents, external terminal, worktree -->

[live] Conversation discovery runs in Local mode only. Agents other than Claude Code, and sessions in Terminal.app, iTerm2 or WezTerm, do not show on the card. Every session shares the checkout. Evidence: `internal/ai/claude_transcripts.go:102`.

## Known conflicts
<!-- chunkId: workspace-card-agent-sessions-known-conflicts -->
<!-- keywords: hidden terminal, drawer close, process cancel -->

- "Closing the drawer stops the agent." It does not. The terminal moves to the dock.

## Related pages

See [[workspace-card-agent-sessions-reference]], [[workspace-agent-sessions]] and [[workspace-ai-session-launch]].
