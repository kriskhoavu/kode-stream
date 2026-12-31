---
slug: workspace-agent-sessions
title: Interactive, Harness And Chat Sessions
pageType: CONCEPT
topics: workspace, sessions, harness, chat, agent space, terminal
summary: Every agent conversation is a session of one of three kinds — interactive, which a person drives in a terminal, harness, which the harness drives headless, and chat, which a person drives with messages. Agent Space lists the first two and the chats of its cards, and the left nav lists every chat.
sourceRef: |
  PM-044 (plan retired) | Agent Space sessions
  KS-011 (plan retired) | A chat is a third kind of session
  KS-012 (plan retired) | Where a Claude session shows
  KS-012 (plan retired) | A Claude session is listed, not owned
  KS-014 (plan retired) | A chat is the interactive session
lastVerified: 2027-01-01
---

## One Word, Three Kinds
<!-- chunkId: workspace-agent-sessions-kinds -->
<!-- keywords: interactive session, harness session, chat, terminology, harness run -->

[live] A **session** is one agent conversation: Claude Code, Codex or OpenCode at work for a person or for the harness. The three kinds differ in who drives the agent and in what it may change. Evidence: `web/src/features/sessions/agentSessions.ts:6`, `internal/chat/chat.go:52`.

|                        | Interactive session                                                        | Harness session                                                                    | Chat                                                                                                     |
|------------------------|----------------------------------------------------------------------------|------------------------------------------------------------------------------------|----------------------------------------------------------------------------------------------------------|
| Who drives it          | A person, who types into it                                                | The harness, for one task                                                          | A person, who writes messages                                                                            |
| Who starts it          | A person, from a card, a plan, the Canvas or a chat's **Open in terminal** | The harness, for a Planner, Checker or Builder round                               | A person, from the left nav, a card or a plan                                                            |
| Where it works         | The workspace's checkout                                                   | The run's own worktree, on its `harness/` branch                                   | Its own directory, or the checkout above the level **Read only**                                         |
| How it runs            | In a PTY that Kode Stream keeps alive                                      | Headless: the engine streams its events                                            | Headless: one process per message                                                                        |
| What you watch         | Its live terminal, in the session window or a Canvas node                  | Its conversation: what it said, thought and called                                 | Its conversation, on the Chat page or in the session window                                              |
| How you steer it       | Type into the terminal, or stop it                                         | Answer its questions and approve its work on its card, or stop the run             | Send a message, answer its questions, or stop the reply                                                  |
| What it changed        | The checkout's changes since it launched                                   | Its run's changes: the worktree while it lives, the branch after                   | No Changes view. At **Ask before edits** and **Edit** it edits the checkout. Nothing at the other levels |
| What Kode Stream keeps | A safe record: workspace, plan, provider, branch, commit, state            | The run's ledger: step, round, engine, model, turns, time, cost, verdict, findings | Its title, link, state, usage and the requests it created                                                |

A harness agent is never a session record, and an interactive session is never part of a run. They meet only in the views that list them. A chat is neither: it has its own table, and it meets the harness only through the requests it creates. A chat on a card also has a session record, so the lists of sessions show it. A **harness run** is the pipeline for one task. It holds one harness session per agent round.

## Interactive Sessions
<!-- chunkId: workspace-agent-sessions-interactive -->
<!-- keywords: pty, embedded terminal, checkout, plan reference -->

[live] A person starts an interactive session from a Workstream card, a plan or the Canvas, or opens a chat's conversation in a terminal. It runs in an embedded terminal on the checkout. The session window shows it, or its Canvas node. Kode Stream keeps only a safe record, never the prompt, output or buffer. Several interactive sessions share the one checkout. See [[workspace-ai-session-launch]] and [[workspace-card-agent-sessions]].

## Harness Sessions
<!-- chunkId: workspace-agent-sessions-harness -->
<!-- keywords: planner, checker, builder, worktree, headless -->

[live] The harness starts one harness session per round: a Planner writes the plan, a Checker reviews it (a run from a ready plan starts there), a Builder writes the code, and a Checker reviews the change. Each runs headless in the run's worktree, so it never touches the person's checkout. A person steers the run by answering questions and deciding at its gates. Evidence: `internal/harness/adapters/engine/claudecode/claudecode.go:56`, `internal/harness/adapters/engine/codex/codex.go:61`, `internal/harness/adapters/engine/opencode/opencode.go:60`. See [[platform-harness]].

## Chats
<!-- chunkId: workspace-agent-sessions-chat -->
<!-- keywords: chat, no workspace, level, request, left nav -->

[live] A person starts a chat on the Chat page, with or without a workspace, or on a card. Each message runs one headless Claude Code process. The chat's level says whether the agent only reads, asks before each edit, edits at once or plans. A change can also go through a request, which the harness carries out. Evidence: `internal/chat/turn.go:24`, `internal/chat/level.go:15`, `internal/chat/adapters/claudecode/claudecode.go:67`. See [[workspace-chat]].

[live] A **chat on a card** has one session record, `chat-<chat id>`, for all its turns. The record names the card's plan and the branch of the checkout. It runs while the chat answers or asks, and it has ended between the turns. So the card, the Agents tab, Sessions and Crew list the chat beside the terminals. Evidence: `internal/ai/ai_chat_sessions.go:31`, `internal/chat/sessions.go:43`, `internal/ai/session_record_service.go:98`.

## Claude Sessions Beside The Three Kinds
<!-- chunkId: workspace-agent-sessions-claude-sessions -->
<!-- keywords: claude desktop, terminal conversation, continue here, left nav, fork -->

[live] A **Claude session** is a Claude Code conversation that Kode Stream did not start, in a terminal or in Claude Desktop. It is no fourth kind, because Kode Stream drives nothing in it and keeps no record of it. Evidence: `internal/chat/claude_sessions.go:26`.

| Where it shows                         | Which sessions                                                | What continues it                                                                                        |
|----------------------------------------|---------------------------------------------------------------|----------------------------------------------------------------------------------------------------------|
| The left nav and **All conversations** | Every folder's, whatever workspace is open                    | **Continue here** makes a chat, which is a fork. The session stays as it was                             |
| Agent Space, a card and the Canvas     | The workspace's own, as a terminal conversation of its branch | **Continue here** runs `claude --resume <id>` in an embedded terminal. The conversation goes on in place |

Evidence: `internal/ai/claude_sessions.go:114`, `internal/ai/claude_transcripts.go:136`, `internal/chat/adapters/claudecode/claudecode.go:98`, `internal/ai/ai_embedded_service.go:198`.

[live] A conversation that **Continue here** resumed has a session record. It then shows as an interactive session and leaves both lists of Claude sessions. Evidence: `internal/ai/ai_embedded_service.go:192`, `internal/ai/claude_sessions.go:152`.

[[workspace-chat]] owns the list and the fork, and [[workspace-card-agent-sessions]] owns **Continue here**.

## One List In Agent Space
<!-- chunkId: workspace-agent-sessions-agent-space -->
<!-- keywords: sessions view, group by mode, group by branch, live only, ticket group -->

[live] Agent Space's Sessions view lists interactive and harness sessions and the chats of cards, grouped by ticket or plan, in the panels of an item's Agents tab: **Plan**, **Explorer** and **Git** on the left, the chosen agent in the middle and the list on the right. **Plan** is rooted at the chosen agent's plan folder. Each card has the agent's face, a status badge and a kind icon. **Mode · Branch** sorts the list. By **Mode**, an **Interactive** section and a **Headless** section each hold their ticket or plan groups. By **Branch**, each branch is a section, the checked-out branch first. The browser keeps the choice. **Live only** keeps running sessions. Evidence: `web/src/features/sessions/SessionBrowser.tsx:36`, `web/src/features/sessions/agentSessions.ts:62`.

- A ticket's harness sessions share one card, however many rounds they took. Evidence: `web/src/features/sessions/SessionCard.tsx:140`.
- An interactive card opens its facts. A live session's detail also has the row that shows its window, which holds its terminal and Changes. An ended one shows its end state. Evidence: `web/src/features/sessions/SessionBrowser.tsx:301`.
- A detail's header is one line: the agent's face, its kind, its title and its facts.
- A conversation reads as messages. The person's turns are bubbles on the right. The agent's answers run the whole width beside its face, in Markdown. Under an answer, its thoughts and tool calls fold into one line, and the files it read or changed are chips that open in the Explorer. A code block has a **Copy** button. The list follows new turns while the person reads its end, and it stays at its end when the window or a pane beside it changes its size. Once they scroll up, a button counts the new turns and jumps back. A list in a minimized window asks for no older turns and keeps the person's place, also when older turns come in meanwhile: the last rows, marked at the person's last scroll, say how far the text moved. Evidence: `web/src/features/ai-session/TranscriptTurns.tsx:48`, `web/src/features/ai-session/TranscriptTurns.tsx:88`, `web/src/features/ai-session/TranscriptTurns.tsx:120`, `web/src/features/ai-session/TranscriptTurns.tsx:135`, `web/src/features/item-workspace/PlanWorkspace.tsx:90`.
- A Claude Code conversation in the person's own terminal is an interactive card too, Active or Idle, with a short note on what it is about. It opens its latest turns read only, and **Continue here** resumes it in place, as an embedded session of the plan it names. Evidence: `web/src/features/sessions/TerminalSessionDetail.tsx:17`.
- A harness card shows the gates waiting for a person, the run's Agent Stream, and the chosen step. A step opens its last round, and round chips pick an earlier one. Its tabs are what it made (the plan, a check's findings, or the run's changes) and its agent's **Conversation**. **Open on card** and **Stop**, which stops the whole run, sit in the header. **Open on card** opens the card's page on the Agents tab. Evidence: `web/src/features/sessions/HarnessSessionDetail.tsx:46`, `web/src/features/sessions/HarnessSessionDetail.tsx:139`, `web/src/App.tsx:86`.
- While a harness card is chosen, **Plan**, **Explorer** and **Git** read the run's own copy, read only: its worktree while the run has one, then its branch. **Git** lists the files the run changed and opens each on its diff. A line over the tree names the run's branch. Once the harness has removed the worktree and the branch, the panels show the checkout and that line says the branch is gone. An interactive card reads the checkout, where its session works. Evidence: `web/src/features/item-workspace/PlanWorkspace.tsx:57`, `web/src/features/harness/runExplorerSource.ts:8`.
- The list draws no terminal, so leaving it stops no session. The session window is the viewer that keeps an embedded process alive. Evidence: `web/src/features/ai-session/SessionWindow.tsx:38`. See [[workspace-card-agent-sessions]].
- An item page's **Agents** tab shows the same list kept to one key, under a **New agent** row. It leaves out group titles and the plan, branch and launch commit its header already names. See [[platform-harness]].
- Interactive sessions are listed for the checked-out branch. Harness sessions are listed for the workspace's newest runs, whatever is checked out. Evidence: `web/src/features/canvas/CanvasSessionsView.tsx:34`, `web/src/features/canvas/CanvasSessionsView.tsx:94`.
- A chat of a card is an interactive card with the fact **Claude · Chat** and the chat's title. It reads **Needs you** while it asks, and **Answered** between its turns. Its detail has the row that shows the chat's window, and **Stop** stops the turn. Evidence: `web/src/features/sessions/SessionCard.tsx:20`, `web/src/features/sessions/SessionCard.tsx:85`, `web/src/features/ai-session/SessionLifecycle.tsx:11`, `web/src/features/ai-session/stopSession.ts:9`.
- A chat without a card is not in this list or in Crew, also when it is linked to the workspace. The left nav lists it, and so does the item page of a request it created. The Canvas draws no chat, because a session there is a terminal. No chat's transcript is listed as a terminal conversation, also when the chat works on the checkout. Evidence: `internal/canvas/service.go:445`, `internal/ai/claude_transcripts.go:115`, `internal/ai/claude_transcripts.go:153`, `web/src/features/chat/conversations.ts:43`, `web/src/features/item-workspace/TaskChatRow.tsx:11`.

## Crew
<!-- chunkId: workspace-agent-sessions-crew -->
<!-- keywords: crew board, agent faces, needs you, recent, gate in place -->

[live] Agent Space has three views, **Crew**, **Sessions** and **Canvas**, and opens on Crew. The address names only the other two (`view=sessions`, `view=canvas`). Evidence: `web/src/pages/CanvasPage.tsx:74`, `web/src/app/router.ts:139`.

[live] Agent Space's **Crew** view is a board of agents in three columns: **Needs you**, **Working** and **Recent · 24 h**. One card is one agent: a headless run among the workspace's 12 newest, or an embedded session, a card's chat or a Claude Code conversation of the checked-out branch. Each column scrolls on its own and counts its cards, and a line above the board sums them with what headless runs spent.

- A headless run's card names its ticket and the step in play, and a strip of six steps from Plan to Hand-off shows how far it is. While it works, the card shows what its agent does now. A run that waits for a person sits under Needs you with its gate card, so Approve and Ask for changes are answered there. The review gate stays in Sessions, where the person tries the change.
- An embedded session is Working while it runs. A Claude Code conversation is Working while its last turn is under 10 minutes old.
- An agent that stopped in the last day sits under Recent. An older one leaves the board.
- A card's chat sits under Needs you while it asks, and its card says what it asks for. Evidence: `web/src/features/canvas/CrewView.tsx:72`, `web/src/features/canvas/CrewView.tsx:170`.
- A card's title or **Open** shows the agent in Sessions, and the title of a chat shows its window. **Open on card** opens a headless run on its card's page, on the Agents tab. Evidence: `web/src/features/canvas/CrewView.tsx:154`.

Evidence: `web/src/features/canvas/CrewView.tsx:46`.

[live] A face reads an agent's state: eyes that read while it works, a glance aside and a lean while it waits on a person, a frown when it failed or needs a fix, a smile when it is done and closed eyes while it is idle. Each role keeps one colour from the theme: the Planner purple, a Checker blue, and the Builder the accent on a build and green on a fix. Interactive agents take their provider's colour. Under reduced motion the faces stand still. Settings → Appearance → **Agent faces** turns them off, and the status badges remain. Evidence: `web/src/components/AgentFace.tsx:9`, `web/src/components/agent-face.css:119`.

## Not supported
<!-- chunkId: workspace-agent-sessions-not-supported -->
<!-- keywords: harness terminal, per-agent changes, canvas node, live count -->

[live] A harness session has no terminal and cannot be removed from the list. Reset or Remove on the task removes its sessions. Its Changes are the whole run's. The Canvas draws a harness run as one node, never its sessions, and the live count counts terminals only. Evidence: `web/src/features/canvas/CanvasBoard.tsx:13`, `internal/canvas/agent_nodes.go:44`, `web/src/pages/CanvasPage.tsx:160`, `internal/canvas/service.go:445`. While the harness is off, the view has no **Mode · Branch** choice, and neither the view nor Crew lists a headless run. Agent Space lists no chat without a card, and no Claude session of a folder outside the workspace.

## Known conflicts
<!-- chunkId: workspace-agent-sessions-known-conflicts -->
<!-- keywords: terminology, live agent session, task harness -->

- "A live agent session can be a harness agent." In this corpus a live agent session is an interactive session that still runs. "Task harness" and "harness agent session" mean a harness session.
- "Every way to continue a Claude session forks it." Only the Chat page's does. **Continue here** resumes the conversation in place.
- "The session window shows what a chat changed since its first turn." It does not. Only a terminal's tab has **Changes**, and a chat's edits are the checkout's own changes. Checked on 2027-01-01. Evidence: `web/src/features/ai-session/SessionWindow.tsx:112`.
- "Headless means harness." A chat's turn is headless too. In Agent Space, **Headless** names harness sessions only.

## Related pages

See [[workspace-agent-sessions-reference]], [[workspace-chat]], [[platform-harness]] and [[workspace-session-focus]].
