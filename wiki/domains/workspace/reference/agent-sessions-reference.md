---
slug: workspace-agent-sessions-reference
title: Interactive And Headless Sessions Reference
pageType: REFERENCE
topics: sessions, harness, agent space, api, session browser
summary: Reference for how Agent Space's Sessions view reads, groups, filters and shows interactive and harness sessions and the chats of cards, and which routes each kind uses.
sourceRef: |
  PM-044 (plan retired) | Agent Space sessions
  KS-011 (plan retired) | A chat is a third kind of session
  KS-014 (plan retired) | A chat is the interactive session
lastVerified: 2026-12-26
---

## Sources
<!-- chunkId: workspace-agent-sessions-reference-sources -->
<!-- keywords: session records, harness runs, event feed, run limit -->

[live] The Sessions view reads interactive and harness sessions from their owners and stores neither. Evidence: `web/src/features/canvas/CanvasSessionsView.tsx:34`.

| Kind        | Read from                                                                                              | Kept fresh by                                                                                   |
|-------------|--------------------------------------------------------------------------------------------------------|-------------------------------------------------------------------------------------------------|
| Interactive | `GET /api/ai/session-records?workspaceId=&branch=` for the checked-out branch                          | A reload after Stop or Remove, when a card's chat starts or ends a turn, and the Canvas refresh |
| Terminal    | `GET /api/workspaces/{id}/claude-transcripts?branch=` for the checked-out branch; a failure lists none | A reload after Continue here and the Canvas refresh                                             |
| Harness     | `GET /api/harness/runs`, then `GET /api/harness/runs/{id}` for the 12 newest runs, working first       | The harness event feed: a run whose revision moves is reread                                    |

A harness row is one ticket: its runs among those 12, newest first, with their agent runs. A run without a task is a row of its own. A queued agent run is not shown. While the harness is off or its storage is unsupported, the list shows interactive sessions only. Evidence: `web/src/features/canvas/CanvasSessionsView.tsx:114`, `web/src/features/sessions/agentSessions.ts:8`.

## Grouping And Filters
<!-- chunkId: workspace-agent-sessions-reference-grouping -->
<!-- keywords: ticket key, group by mode, group by branch, live only, text search -->

[live] Rows group by key. A harness row's key is its ticket key (`APP-664`). An interactive row's key is its plan identifier, else its plan title, intent or provider. A group is titled `key · title`. A harness card's badge reads Working, Waiting on you, Done, Failed or Stopped. Evidence: `web/src/features/sessions/agentSessions.ts:62`.

- **Mode** makes two sections, **Interactive** and **Headless**, each holding its own groups. A ticket with interactive and harness sessions has a group in each.
- **Branch** makes one section per branch, without groups: an interactive session's requested branch, a terminal conversation's branch, and a run's branch, its remote branch once a pull request exists. The checked-out branch comes first and reads **checked out**, then branches with a live row, then by name. Evidence: `web/src/features/sessions/SessionBrowser.tsx:36`.
- The choice is stored in the browser under `sessionBrowser.groupBy`. A section opens and closes from its title and starts open.
- Groups with a live row come first, then by title. Inside a group, live rows come first, then newest.
- **Live only** keeps an interactive session that is starting or running, and a harness session whose run is running, also while it waits at a gate. Evidence: `web/src/features/sessions/agentSessions.ts:53`.
- The text filter matches titles, ticket keys, providers, agent roles, engines and models, and the branch of a harness or terminal row. Evidence: `web/src/features/sessions/SessionBrowser.tsx:77`.
- Agent Space and an item's Agents tab open on the latest session, live first, and show it in the middle. Until the person picks a session, the choice follows the latest as sessions arrive. Elsewhere the selection is remembered per workspace. Evidence: `web/src/features/sessions/useSessionBrowserSelection.ts:9`.

## Cards
<!-- chunkId: workspace-agent-sessions-reference-cards -->
<!-- keywords: kind tag, harness run title, remove action -->

[live] A card is the agent's face beside one line: its state, a kind icon (terminal or bot), one fact and its age. It carries no title, because its group title or the page names the plan. An interactive card's fact is its provider, with the exit code when it is not 0, and the card offers Remove once ended. A card's chat has a message icon, the fact **Claude · Chat** and the chat's title under it. Remove takes away the chat's record and not the chat, and the next turn writes the record again. A harness card stands for a ticket. Its fact is the agent in play (`Builder · round 2`), with **N runs** after a Reset. It offers no Remove. Evidence: `web/src/features/sessions/SessionCard.tsx:45`.

[live] Each group title opens and closes its group and shows its card count. Only the top group, the chosen session's group and, while a filter text is set, every group start open. A page about one plan shows no group titles and keeps its cards open. Evidence: `web/src/features/sessions/SessionBrowser.tsx:143`.

A terminal card is a Claude Code conversation in the person's own terminal. It reads Active within 10 minutes of its last turn and Idle after. Under its line it shows what the conversation is about, in at most two lines: the title Claude Code gave it, else the first line the person wrote that is not a command. A conversation mentions many plans in passing, so it joins a plan only on a clear match: the one plan whose key its title or branch names, else the one plan it mentions. It then groups with that plan and takes its title. Any other conversation groups under **Claude Code**. Evidence: `web/src/features/sessions/agentSessions.ts:92`. It sits under **Interactive**, and Live only keeps it while Active. Its detail shows the latest 20 turns (`GET /api/workspaces/{id}/claude-transcripts/{sessionId}/tail`). **Continue here** resumes it as an embedded session of that item, with a warning while it may still be open. Without an item it says to continue in the terminal. Evidence: `web/src/features/sessions/TerminalSessionDetail.tsx:17`.

## Detail
<!-- chunkId: workspace-agent-sessions-reference-detail -->
<!-- keywords: session row, conversation tab, changes source, run link -->

[live] Interactive and harness sessions share the Changes panel. A harness session shows it in its detail, and an interactive session in a tab of the session window. Evidence: `web/src/features/ai-session/SessionWindow.tsx:120`, `web/src/features/sessions/HarnessSessionDetail.tsx:187`, `web/src/features/sessions/SessionChangesPanel.tsx:8`.

|            | Interactive                                                                                                                    | Harness                                                                                                              |
|------------|--------------------------------------------------------------------------------------------------------------------------------|----------------------------------------------------------------------------------------------------------------------|
| Navigation | None                                                                                                                           | Gates waiting for a person, the Agent Stream, round chips, a run picker after a Reset                                |
| First tab  | None. A live session has the row that shows its window, an ended one its state                                                 | What the step made, or **Conversation** (`GET /api/harness/agent-runs/{id}/transcript?limit=50`) while it works      |
| Changes    | `GET /api/sessions/{id}/changes` and `/diff?path=`: the checkout since launch                                                  | `GET /api/harness/runs/{id}/changes` and `/diff?path=`: the run's worktree, then its branch                          |
| Actions    | **Open on board**, **Open on card**, **Stop** (`DELETE /api/ai/sessions/{id}`, for a chat `POST /api/chat/sessions/{id}/stop`) | **Open on card** (`/harness/runs/{id}`, which opens the card's page on the Agents tab), **Stop** while the run works |
| Header     | Plan, branch, launch commit, started, duration                                                                                 | Ticket, run, branch, started, rounds, time, cost, then the chosen agent's role, round, state, engine, model          |

Evidence: `web/src/features/ai-session/stopSession.ts:6`, `web/src/features/sessions/SessionBrowser.tsx:301`.

A step's first tab is what it made: **Plan** for Plan and Your approval (`GET /api/harness/runs/{id}/plan`), **Findings** for a check, **Changes** for Build and Fix. A step without an output shows its agent's conversation only. A second click on the chosen step closes it. A gate other than the review gate waits above the steps, and the plan gate's **See the plan** opens Your approval. Evidence: `web/src/features/sessions/HarnessSessionDetail.tsx:46`, `web/src/features/sessions/HarnessSessionDetail.tsx:108`.

The harness detail opens on the working agent, else the last to start, or on **Your review** when the run waits there. It follows the run until a person picks a step or round, or closes one. That choice lasts until the run comes to a gate or a person answers one. The detail then follows the run again: a run that reaches **Your review** opens it, and an approved plan leads to the Builder. An answered plan gate's **See progress** returns to the step the run is on. Evidence: `web/src/features/sessions/HarnessSessionDetail.tsx:76`, `web/src/features/sessions/HarnessSessionDetail.tsx:68`, `web/src/features/sessions/HarnessSessionDetail.tsx:121`.

- Planner belongs to Plan, plan Checker to Plan check, Builder to Build, code Checker to Code check, fixer to Fix.
- A step without an agent (Start, plan approval, Test, hand-off) points to the card's Agents tab.
- **Your review** shows the Review decision (Hand off, Back to Build, Back to Plan) and the person's own session in the run's worktree. That session runs on the run's branch, so the interactive list does not hold it.
- The conversation folds the harness's brief to one line. A tool call names a worktree file from the worktree root (`./plans/…`).

## Not supported
<!-- chunkId: workspace-agent-sessions-reference-not-supported -->
<!-- keywords: older runs, per-agent diff, harness on canvas, live count -->

[live] Runs beyond the 12 newest are not listed. Their agents stay on each run's card, under Agents. A harness card's Changes are its run's, because the harness keeps one worktree per run. The live count and the Canvas hold terminals only, no chat. The session records hold a chat only when it has a card. [[workspace-chat-reference]] has the chat's routes. Evidence: `web/src/features/canvas/CanvasSessionsView.tsx:34`, `web/src/pages/CanvasPage.tsx:160`, `internal/canvas/service.go:445`.

## Known conflicts
<!-- chunkId: workspace-agent-sessions-reference-known-conflicts -->
<!-- keywords: review session, branch filter, missing session -->

- "The person's review session appears in the interactive list." It does not, because it runs on the run's branch.

## Related pages

See [[workspace-agent-sessions]], [[workspace-chat-reference]], [[platform-harness-reference]] and [[workspace-session-focus-reference]].
