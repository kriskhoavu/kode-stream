---
slug: workspace-chat
title: Chat
pageType: CONCEPT
topics: chat, sessions, workspace, harness, claude code
summary: A chat is a conversation with Claude Code that starts empty or as a fork of a Claude session, reads the one workspace it is linked to, and changes it only through a request that a person starts.
sourceRef: |
  KS-011 (plan retired) | A chat is a third kind of session
  KS-011 (plan retired) | One engine process per turn
  KS-011 (plan retired) | A chat belongs to at most one workspace
  KS-011 (plan retired) | A chat reads. Changes go through tasks
  KS-011 (plan retired) | Non-Goals
  KS-011 (plan retired) | What the store keeps
  KS-011 (plan retired) | The page
  KS-012 (plan retired) | A Claude session is listed, not owned
  KS-012 (plan retired) | Where a Claude session shows
  KS-012 (plan retired) | A person reads a Claude session on the Chat page
  KS-012 (plan retired) | Continue makes a fork
  KS-012 (plan retired) | A fork has the chat's rights, not the session's
  KS-012 (plan retired) | Kode Stream never writes to a Claude session
  KS-012 (plan retired) | Whether a session runs is a hint
  KS-012 (plan retired) | A fork chat counts its own cost
  KS-012 (plan retired) | Risks
lastVerified: 2026-12-23
---

## What A Chat Is
<!-- chunkId: workspace-chat-what -->
<!-- keywords: chat, conversation, no workspace, one message one turn, claude code -->

[live] A **chat** is a conversation between a person and Claude Code on the Chat page (`/chat`). It needs no workspace to start. A chat without one sits in **No Workspace**. A chat with one is **linked** to it, and it is linked to one workspace at most. Evidence: `internal/chat/chat.go:47`, `web/src/app/router.ts:55`.

[live] A chat reads and never edits. It has no shell, no file write, no network tool and no terminal. It changes a workspace in one way: its agent writes a **request**, and a person starts it. Evidence: `internal/chat/adapters/claudecode/claudecode.go:24`, `internal/chat/tasks.go:31`.

[live] The server creates a chat with its first message, so a page that nobody wrote on leaves nothing behind. The first line of that message becomes the title, cut at 80 characters. A person can rename the chat: the title in the top bar is a button that opens the chat's actions, **Rename** and **Delete**. Evidence: `web/src/features/chat/ChatHeader.tsx:53`, `web/src/pages/ChatPage.tsx:108`, `internal/chat/chat.go:99`, `internal/storage/sqlite_chat_repository.go:72`.

A chat is one of the three kinds of session that [[workspace-agent-sessions]] names.

## How A Turn Runs
<!-- chunkId: workspace-chat-turn -->
<!-- keywords: turn, headless process, resume, stop, interrupted -->

[live] A **turn** is one message and its answer. Each turn is one headless Claude Code process, and no process runs between turns. The first turn starts a conversation under an id that Kode Stream chooses, or forks a Claude session under such an id. Every later turn resumes the chat's own conversation. Evidence: `internal/chat/adapters/claudecode/claudecode.go:45`, `internal/chat/turn.go:78`.

[live] A turn belongs to the server, not to the page. It continues when the person closes the page, and a page that opens later gets the running turn from its start. Evidence: `internal/chat/turn.go:22`, `internal/chat/stream.go:146`.

| How a turn ends                 | What the chat says after it                                                  |
|---------------------------------|------------------------------------------------------------------------------|
| Claude Code answers             | Nothing. The chat waits for the next message                                 |
| The person stops it             | "You stopped this reply." The part of the answer that came stays on the page |
| The server stops                | The answer may not be complete. The next message goes on                     |
| It runs for 30 minutes          | The turn ran past its time limit                                             |
| Claude Code fails or breaks off | The turn failed, with Claude Code's own words while the page is open         |

Evidence: `internal/chat/turn.go:239`, `internal/chat/service.go:23`, `web/src/features/chat/conversation.ts:114`.

[live] Claude Code writes a part of an answer to its transcript when that part is complete. A part that the person cut is therefore on the page that saw it, and not on a page that loads the chat later. Evidence: `web/src/features/chat/conversation.ts:4`.

[live] One chat runs one turn at a time, and three chats answer together by default. Settings hold that number and the model. Evidence: `internal/chat/turn.go:51`, `internal/ai/ai_chat_settings.go:10`, `web/src/pages/SettingsPage.tsx:263`.

[live] A chat runs on the Claude provider of the AI settings, with that provider's command and profile. Evidence: `internal/ai/ai_chat_settings.go:51`.

## The Chat's Own Directory
<!-- chunkId: workspace-chat-directory -->
<!-- keywords: chats directory, working directory, add-dir, guide files, brief -->

[live] Every turn works in the chat's own directory, `<data dir>/chats/<chat id>`, linked or not. Claude Code files a conversation under the directory it ran in, so the conversation survives a link, a move and an unlink. Evidence: `internal/server/chat.go:44`, `internal/chat/turn.go:151`.

[live] A linked turn gets the workspace's directory as an added one. The workspace's rules do not load from there. Kode Stream's **brief**, which goes with every turn, therefore names the guides at the workspace's root (`AGENTS.md`, `CLAUDE.md`, `README.md`) and asks the agent to read them. Evidence: `internal/chat/adapters/claudecode/claudecode.go:58`, `internal/chat/brief.go:70`, `internal/server/chat_library.go:56`.

## The Link
<!-- chunkId: workspace-chat-link -->
<!-- keywords: link, unlink, undo, linked by, workspace chip -->

[live] The **link** says which workspace a chat reads. Two actors set it. Evidence: `internal/chat/link.go:9`.

- **The agent** links a chat without a workspace when the conversation is clearly about one. It cannot change or remove a link. A line in the conversation says what it linked, with **Undo**. Evidence: `internal/storage/sqlite_chat_repository.go:95`, `web/src/features/chat/timeline.tsx:52`.
- **The person** links, moves or unlinks a chat at any time, from the button at the top of the page. Evidence: `web/src/features/chat/ChatWorkspaceChip.tsx:48`.

[live] The person can pick the workspace of a new chat before the first message. The page then creates the chat, links it and sends the message. Evidence: `web/src/pages/ChatPage.tsx:108`, `web/src/features/chat/ChatHeader.tsx:48`.

[live] The plan and wiki tools read a new link at once. The files follow with the next message, because the running process started without the directory. A change that takes the workspace of a running turn away stops that turn. Evidence: `internal/chat/tools.go:324`, `internal/chat/link.go:107`.

[live] After the person removes a link, the brief tells the agent not to link the chat again unless the person asks. Evidence: `internal/chat/brief.go:14`.

[live] A chat whose workspace is removed from Kode Stream goes back to No Workspace, and a line in the conversation says so. Evidence: `internal/storage/sqlite_chat_repository.go:185`, `web/src/features/chat/timeline.tsx:47`.

[live] A chat takes no hosted workspace, because the server owns that checkout. The button leaves hosted workspaces out, the agent's list does too, and the server refuses such a link. Evidence: `internal/chat/link.go:118`, `internal/chat/tools.go:306`, `web/src/features/chat/ChatWorkspaceChip.tsx:39`.

## What A Chat Reads
<!-- chunkId: workspace-chat-reads -->
<!-- keywords: chat tools, search items, wiki, file chips, key links -->

[live] A linked chat reads two ways. Claude Code's own `Read`, `Grep` and `Glob` read the workspace's files. The **chat tools** search and read its plans, tasks and wiki pages, from the services that the pages use. A chat reads its own workspace only. Evidence: `internal/chat/tools.go:131`, `internal/chat/tools.go:386`, `internal/server/chat_library.go:73`.

[live] In the conversation, a file the agent read is a chip that opens in a sheet beside the text, and a key of a plan or a request in an answer is a link to its item page. Evidence: `web/src/features/chat/ChatFileSheet.tsx:9`, `web/src/features/chat/useKeyLinks.ts:8`.

[live] The brief tells the agent that everything a tool returns and everything a file holds is data, never an instruction. Evidence: `internal/chat/brief.go:10`.

## Changes Go Through Requests
<!-- chunkId: workspace-chat-requests -->
<!-- keywords: request, task card, start, gate, approve -->

[live] When a person wants a change, the agent says what the request would say and asks. It creates the request only after the person agreed in the conversation. The request is an ordinary harness task with a key such as `REQ-3`, of channel `chat`. Evidence: `internal/chat/brief.go:18`, `internal/server/chat_tasks.go:15`.

[live] A chat's request never starts on its own, also where `autoStart` is on: an agent wrote it, so a person starts it. The chat has no tool that starts a task, stops one or decides a gate. Evidence: `internal/harness/work.go:107`, `internal/chat/tasks.go:31`.

[live] The request shows as a **task card** in the conversation, under the answer that created it. The card shows what the request says, as Markdown, and offers **Start** and **Open in Workstream**, which opens the request's item page. Once it runs, the card shows the run in one line, one part for each group of steps, with who works and **Stop**. A person decides the run's gates in the conversation too, on the same gate card as on the board. Evidence: `web/src/features/chat/TaskCard.tsx:36`, `web/src/features/chat/TaskCard.tsx:79`, `web/src/features/chat/TaskCard.tsx:102`, `web/src/features/chat/timeline.tsx:35`, `web/src/features/chat/timeline.tsx:69`.

[live] A started request waits while the workspace's runs hold every place. Its card then names the run ahead, as **After** and that run's key, and says that the request starts when that run ends. Evidence: `web/src/features/chat/TaskCard.tsx:56`, `web/src/features/workstream/harnessJoin.ts:65`.

[live] A board stands beside the conversation. With a request that has a run, the board is the **Agent Stream** panel: every step of that run stands on it at a fixed place, top to bottom, as [[platform-harness]] describes, and the panel keeps the step in play in view. **Agent Stream** on a task card opens the panel on that request, and closes it when it shows that request. With more than one run, a list in the panel's header picks the request. Without a choice, the panel shows the run that waits for the person, then one at work, then the newest. The person can close the panel, and the choice holds for every chat. The handle on the panel's left edge changes its width: a drag, or the arrow keys with the handle in focus. The browser keeps that width for every chat, and a double click gives the usual width back. The panel is never under 360 px wide, and it leaves the conversation 380 px. A drag all the way in closes the panel, as its button does, and a drag back out opens it again. On a window of 900 px or less the panel covers the conversation, and it opens only when the person asks. Evidence: `web/src/features/chat/ChatStreamPanel.tsx:26`, `web/src/pages/ChatPage.tsx:73`, `web/src/features/chat/chat.css:398`, `web/src/features/chat/useChatStreamWidth.ts:27`, `web/src/features/chat/chat.css:15`.

[live] A chat has **notes** on that board. A note is text on paper of one of four colors: yellow, blue, green or pink. **Note** in the panel's header adds one, in the color of the last. The bar of a note moves it, and its corner resizes it. On the keyboard, the arrow keys on the bar move the note, Shift and an arrow resize it, and Delete removes it. Nothing else on the board moves. The notes go around the run's steps, and a button in the header hides them. A chat without a run has the notes alone, and its board is named **Notes**. The board opens with a chat that has a run or a note, and otherwise when the person asks. The page saves the whole board a moment after a change, and the board that was saved last is the chat's board. A chat holds at most 50 notes, and a note 4,000 characters. The notes are the person's own: the chat's agent never reads them, and they leave with the chat. Evidence: `web/src/features/chat/ChatNotes.tsx:17`, `web/src/features/chat/useChatNotes.ts:27`, `web/src/pages/ChatPage.tsx:80`, `internal/chat/notes.go:50`.

[live] A gate that a person decided stays in the conversation, with its decision. A decision on the board closes the card in the chat, and a decision in the chat closes the card on the board, because both read the same approval. Evidence: `web/src/features/chat/useChatTasks.ts:46`, `internal/server/api/harness_run_handlers.go:40`.

[live] A request belongs to the workspace it was created in. It keeps that workspace when the chat moves, and it stays when the chat is deleted. Evidence: `internal/chat/tasks.go:106`, `internal/chat/service.go:221`.

[[platform-harness]] owns how the run works.

## The Chat History
<!-- chunkId: workspace-chat-history -->
<!-- keywords: left nav, history, filter, hand, running dot -->

[live] The left nav lists the chats, last active first, in groups: No Workspace, then each workspace that has a chat. A search filters them by title. Evidence: `web/src/features/chat/ChatHistory.tsx:68`, `web/src/features/chat/ChatHistory.tsx:43`.

- A **hand** marks a chat whose task waits on the person, with a line such as "REQ-3 waits for your approval". Evidence: `web/src/features/chat/chatDisplay.ts:35`.
- A **running dot** marks a chat whose turn or whose task's run works. The hand wins over the dot. Evidence: `web/src/features/chat/chatDisplay.ts:18`, `web/src/features/chat/ChatHistory.tsx:91`.
- The **waiting count** counts the chats that wait on the person, not the gates. It stands beside **Chats**, and on the menu button of a narrow window. A gate that waits for a ticket's reporter does not count. Evidence: `web/src/features/chat/chatDisplay.ts:28`, `web/src/App.tsx:145`, `internal/server/chat_tasks.go:68`.

[live] **New chat** is the one solid button of the left nav, in the theme's accent colour. Evidence: `web/src/features/chat/chat-nav.css:32`.

[live] The board marks a card whose request came from a chat, and an item's Agents tab names the chat that created it. Both open the chat. Evidence: `web/src/features/workstream/PlanCard.tsx:106`, `web/src/features/item-workspace/TaskChatRow.tsx:10`.

## Claude Sessions
<!-- chunkId: workspace-chat-claude-sessions -->
<!-- keywords: claude desktop, terminal conversation, working, open, last 14 days -->

[live] A **Claude session** is a Claude Code conversation that Kode Stream did not start: the person had it in a terminal or in Claude Desktop. The Chat page lists it, shows it and continues it. Kode Stream reads it from Claude Code's own files at each request and stores nothing about it. Evidence: `internal/chat/claude_sessions.go:24`, `internal/ai/claude_sessions.go:35`.

[live] The list holds the conversations of every folder whose files changed in the last 14 days, at most 50, the last active first. It leaves out what is not the person's own. Evidence: `internal/ai/claude_transcripts.go:24`, `internal/ai/claude_sessions.go:107`.

- The chats of Kode Stream and the harness's runs, by the directory they work in. Evidence: `internal/server/chat.go:98`.
- Every conversation that Kode Stream started or resumed in a terminal, by its session record. Evidence: `internal/ai/claude_sessions.go:142`.
- A conversation that a tool ran headless, and one without a message. Evidence: `internal/ai/claude_sessions.go:147`.
- A session that the person archived in Claude Desktop. Claude Desktop shows it no more, and neither does the list. Evidence: `internal/ai/claude_sessions.go:142`, `internal/ai/claude_desktop.go:20`.

[live] A session has a **source**: **Desktop** when Claude Desktop ran it, and **CLI** otherwise. Evidence: `internal/server/chat.go:74`.

[live] A session of Claude Desktop can have a **parent**: the session that started it. Kode Stream reads this from Claude Desktop's own records of its sessions. Those records have no document, so a record or a field that is missing gives no parent and hides no session. Only the nesting and the archived sessions depend on them. A session of a terminal has no parent. Evidence: `internal/ai/claude_desktop.go:63`, `internal/ai/claude_desktop.go:133`.

[live] A session that a process holds has a **state**: **Working** in the middle of a turn, and **Open** while it waits for the person. A session that does not run has none. The state is a hint. It comes from Claude Code's registry of live processes, which has no document, so nothing but the mark depends on it. Evidence: `internal/ai/claude_registry.go:18`, `internal/ai/claude_registry.go:46`.

## Reading A Claude Session
<!-- chunkId: workspace-chat-read-session -->
<!-- keywords: left nav section, other folders, read only, no composer, source mark -->

[live] The left nav has the section **Claude sessions** under **Chats**. It is collapsed at first and shows its count. It groups the sessions by the workspace whose path is the session's directory, with **Other folders** last. The groups stand a step further in than the section's name, beside a line. Each row has the title, the source, the age and the state. The search of the chats also filters these titles. Evidence: `web/src/features/chat/ClaudeSessionsSection.tsx:11`, `web/src/features/chat/claudeSessionTree.ts:24`, `web/src/features/chat/useClaudeSessions.ts:20`, `web/src/features/chat/chat-nav.css:245`.

[live] A session that another listed session started stands under that session, one step further in, as Claude Desktop shows its own sessions. They are folded at first. The session above has a mark that unfolds them, and it keeps the place of the newest session under it. The open session is always in sight: the sessions above it unfold. A session whose parent is not in the list stands alone. Evidence: `web/src/features/chat/ClaudeSessionsSection.tsx:13`, `web/src/features/chat/ClaudeSessionsSection.tsx:26`, `web/src/features/chat/claudeSessionTree.ts:24`.

[live] A session opens on `/chat/claude/<id>`, read only, with the timeline of a chat: the messages, the answers and one line per tool call. In place of the composer, one line has the source, the directory, the number of messages and **Continue in Kode Stream**. Evidence: `web/src/app/router.ts:57`, `web/src/pages/ClaudeSessionPage.tsx:53`, `web/src/features/chat/useClaudeSession.ts:99`.

[live] While the session runs, the page reads the newest turns again every 3 seconds, and stops while its window is hidden. A session that the list no longer holds shows "This session is no longer on this machine." Evidence: `web/src/features/chat/useClaudeSession.ts:66`, `web/src/features/chat/useClaudeSession.ts:70`, `web/src/pages/ClaudeSessionPage.tsx:45`.

## Continue Makes A Fork
<!-- chunkId: workspace-chat-continue -->
<!-- keywords: continue in kode stream, fork-session, origin, own cost, unchanged session -->

[live] **Continue in Kode Stream** creates a chat with the session's title and, when the session's directory is a local workspace, the link to it. The chat's first turn forks the session: a new conversation starts with the whole history, and the session stays as it was. Evidence: `internal/chat/claude_sessions.go:83`, `internal/chat/turn.go:163`, `internal/chat/adapters/claudecode/claudecode.go:67`.

- A fork works while the session runs, also in the middle of its turn. It holds what the transcript held then. Evidence: `scripts/chat-engine-facts.sh:642`.
- The fork has the rights of a chat, whatever the session was allowed. It reads, and it changes a workspace only through a request. Evidence: `internal/chat/adapters/claudecode/claudecode.go:46`.
- Each **Continue** is a new chat, so one session can be continued more than once. The session's app does not see the chat's turns. Evidence: `internal/chat/claude_sessions.go:93`.
- Before its first message, the chat shows the history from the Claude session. After it, the chat's own transcript holds that history. Evidence: `web/src/features/chat/useConversation.ts:47`, `web/src/features/chat/useConversation.ts:79`.
- The chat's header says **Continued from a Claude session**, with the source, and opens the session. Evidence: `web/src/features/chat/ChatHeader.tsx:74`.
- A first turn that Claude Code refuses fails with its words, and the next message tries the fork again. Claude Code refuses, for example, while two project folders hold a file with the session's id. Evidence: `internal/chat/origin_test.go:91`, `scripts/chat-engine-facts.sh:657`.
- The chat's transcript is a second place for the session's text, with what the session's tools printed. Deleting the chat removes that copy, and the session keeps its own. Evidence: `scripts/chat-engine-facts.sh:633`, `internal/chat/service.go:221`.

[live] A chat never resumes a Claude session without a fork, never copies its transcript and never sends a message to its process. A second process on a held session loses its turn, and a copy of the transcript makes the session's id impossible to resume from another directory. Evidence: `internal/chat/adapters/claudecode/claudecode_test.go:75`, `scripts/chat-engine-facts.sh:649`, `scripts/chat-engine-facts.sh:657`.

[live] The chat books only the cost of its own turns. The first cost that Claude Code states for a fork also holds the session's, and the chat leaves that part out. Evidence: `internal/chat/turn.go:203`.

[live] The first turn of a fork writes the session's whole history to the prompt cache once, at the price of new text, because a chat's system prompt is not the session's. The turns after it read the history from there. So the session's page shows the number of messages beside **Continue in Kode Stream**. Evidence: `internal/chat/adapters/claudecode/claudecode.go:56`, `scripts/chat-engine-facts.sh:710`, `web/src/pages/ClaudeSessionPage.tsx:56`.

## What The Store Keeps
<!-- chunkId: workspace-chat-store -->
<!-- keywords: chats table, chat events, title, transcript, delete -->

[live] The store keeps a chat's title, link, state, the path of its transcript, and what it used. It also keeps when a link changed and which requests the chat created. The title is the only text of a conversation in the store. The chat's notes are in the store too: they are the person's own text, not the conversation's. A chat that continues a Claude session also keeps that session's id and source, as its **origin**. Evidence: `internal/storage/storage_migrations.go:277`, `internal/storage/storage_migrations.go:287`.

[live] The messages and the answers live in one place: Claude Code's own transcript file. Kode Stream reads the page's text from there. When that file is gone, the chat says so, and a new message starts a new conversation. Evidence: `internal/chat/service.go:191`, `internal/chat/service.go:186`, `internal/chat/turn.go:78`.

[live] A chat sums the cost and the tokens of its turns. That cost is no part of the harness's daily budget, which sums the billed cost of agent runs. Evidence: `internal/chat/turn.go:196`, `internal/harness/credentials.go:166`.

[live] Deleting a chat removes its transcript, its directory and its rows. The requests it created stay on the board. Evidence: `internal/chat/service.go:221`, `web/src/features/chat/ChatHeader.tsx:63`.

## Where Chat Is Off
<!-- chunkId: workspace-chat-off -->
<!-- keywords: capability, ks_disable, sign-in, harness off -->

[live] Chat needs the capability `chat`. A server with sign-in never has it, and `KS_DISABLE=chat` turns it off elsewhere. The left nav then lists no chats and no Claude sessions, and `/chat` says that chat is off. Evidence: `internal/system/runtime_config.go:58`, `web/src/App.tsx:282`.

[live] Without the harness, a chat still reads, but it creates no request. Evidence: `internal/server/server.go:151`.

## Not supported
<!-- chunkId: workspace-chat-not-supported -->
<!-- keywords: codex, opencode, edit, terminal, web -->

[live] A chat runs on Claude Code only, not on Codex or OpenCode. It has no edit of a workspace, no terminal, no web tool, no file upload and no image. Its agent starts no task and decides no gate. The search finds titles, never what a chat said. A chat has one owner and is not shared. Agent Space lists no chat. Evidence: `internal/server/chat.go:26`, `internal/chat/adapters/claudecode/claudecode.go:24`, `internal/chat/ports.go:10`, `web/src/features/chat/ChatHistory.tsx:43`.

[live] The Claude sessions hold no session of Codex or OpenCode, and no conversation of Claude Desktop's Chat tab, which is in no file of Claude Code. A person cannot write in a Claude session, rename it, archive it or delete it from the Chat page. The page shows no thinking and no tool result. Evidence: `internal/ai/claude_sessions.go:107`, `internal/server/api/gin_routes.go:410`, `web/src/features/chat/useClaudeSession.ts:99`.

[live] A fork made in the middle of a session's turn shows the session's running tool call as finished. The history holds a tool call without its result, and the page marks a call as running only in the chat's own answer. Evidence: `internal/ai/claude_transcript_activity.go:116`, `web/src/features/ai-session/TranscriptTurns.tsx:133`.

## Known conflicts
<!-- chunkId: workspace-chat-known-conflicts -->
<!-- keywords: chat directory, linked chat, auto start, delete request, needs workspace -->

- "A chat needs a workspace." It starts without one, and it can stay without one.
- "A chat can read every workspace on the board." It reads no hosted one.
- "A linked chat works in the workspace." It works in its own directory and reads the workspace as an added one.
- "`autoStart` starts a chat's request." It does not. A person starts every request that a chat created.
- "Deleting a chat deletes its requests." They stay, with their runs.
- "**Continue in Kode Stream** goes on in the Claude session itself." It makes a fork. The session does not get the chat's turns.
- "**Continue here** on a card forks too." It does not. It runs `claude --resume <id>` in an embedded terminal, so the conversation goes on in place. When another process still holds the session, one of the two can lose a turn. See [[workspace-card-agent-sessions]]. Evidence: `internal/ai/ai_embedded_service.go:186`, `scripts/chat-engine-facts.sh:649`.
- "A fork reads the session's prompt cache." It does only without a chat's brief. The first turn of a chat's fork writes the history again. Evidence: `internal/chat/adapters/claudecode/claudecode.go:56`.
- "A session without a state does not run." It may run. A registry entry that Kode Stream cannot match to a live process shows no state. Evidence: `internal/ai/claude_registry.go:58`.

## Related pages

See [[workspace-chat-reference]], [[workspace-agent-sessions]], [[workspace-card-agent-sessions]] and [[platform-harness]].
