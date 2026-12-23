---
slug: workspace-chat
title: Chat
pageType: CONCEPT
topics: chat, sessions, workspace, harness, claude code
summary: A chat is a conversation with Claude Code that starts without a workspace, reads the one workspace it is linked to, and changes it only through a request that a person starts.
sourceRef: |
  KS-011 (plan retired) | A chat is a third kind of session
  KS-011 (plan retired) | One engine process per turn
  KS-011 (plan retired) | A chat belongs to at most one workspace
  KS-011 (plan retired) | A chat reads. Changes go through tasks
  KS-011 (plan retired) | Non-Goals
  KS-011 (plan retired) | What the store keeps
  KS-011 (plan retired) | The page
lastVerified: 2026-12-22
---

## What A Chat Is
<!-- chunkId: workspace-chat-what -->
<!-- keywords: chat, conversation, no workspace, one message one turn, claude code -->

[live] A **chat** is a conversation between a person and Claude Code on the Chat page (`/chat`). It needs no workspace to start. A chat without one sits in **No Workspace**. A chat with one is **linked** to it, and it is linked to one workspace at most. Evidence: `internal/chat/chat.go:47`, `web/src/app/router.ts:55`.

[live] A chat reads and never edits. It has no shell, no file write, no network tool and no terminal. It changes a workspace in one way: its agent writes a **request**, and a person starts it. Evidence: `internal/chat/adapters/claudecode/claudecode.go:24`, `internal/chat/tasks.go:31`.

[live] The server creates a chat with its first message, so a page that nobody wrote on leaves nothing behind. The first line of that message becomes the title, cut at 80 characters. A person can rename the chat. Evidence: `web/src/pages/ChatPage.tsx:79`, `internal/chat/chat.go:91`, `internal/storage/sqlite_chat_repository.go:64`.

A chat is one of the three kinds of session that [[workspace-agent-sessions]] names.

## How A Turn Runs
<!-- chunkId: workspace-chat-turn -->
<!-- keywords: turn, headless process, resume, stop, interrupted -->

[live] A **turn** is one message and its answer. Each turn is one headless Claude Code process, and no process runs between turns. The first turn starts a conversation under an id that Kode Stream chooses. Every later turn resumes it. Evidence: `internal/chat/adapters/claudecode/claudecode.go:45`, `internal/chat/turn.go:78`.

[live] A turn belongs to the server, not to the page. It continues when the person closes the page, and a page that opens later gets the running turn from its start. Evidence: `internal/chat/turn.go:22`, `internal/chat/stream.go:148`.

| How a turn ends                 | What the chat says after it                                                  |
|---------------------------------|------------------------------------------------------------------------------|
| Claude Code answers             | Nothing. The chat waits for the next message                                 |
| The person stops it             | "You stopped this reply." The part of the answer that came stays on the page |
| The server stops                | The answer may not be complete. The next message goes on                     |
| It runs for 30 minutes          | The turn ran past its time limit                                             |
| Claude Code fails or breaks off | The turn failed, with Claude Code's own words while the page is open         |

Evidence: `internal/chat/turn.go:219`, `internal/chat/service.go:23`, `web/src/features/chat/conversation.ts:109`.

[live] Claude Code writes a part of an answer to its transcript when that part is complete. A part that the person cut is therefore on the page that saw it, and not on a page that loads the chat later. Evidence: `web/src/features/chat/conversation.ts:4`.

[live] One chat runs one turn at a time, and three chats answer together by default. Settings hold that number and the model. Evidence: `internal/chat/turn.go:51`, `internal/ai/ai_chat_settings.go:10`, `web/src/pages/SettingsPage.tsx:247`.

[live] A chat runs on the Claude provider of the AI settings, with that provider's command and profile. Evidence: `internal/ai/ai_chat_settings.go:51`.

## The Chat's Own Directory
<!-- chunkId: workspace-chat-directory -->
<!-- keywords: chats directory, working directory, add-dir, guide files, brief -->

[live] Every turn works in the chat's own directory, `<data dir>/chats/<chat id>`, linked or not. Claude Code files a conversation under the directory it ran in, so the conversation survives a link, a move and an unlink. Evidence: `internal/server/chat.go:40`, `internal/chat/turn.go:142`.

[live] A linked turn gets the workspace's directory as an added one. The workspace's rules do not load from there. Kode Stream's **brief**, which goes with every turn, therefore names the guides at the workspace's root (`AGENTS.md`, `CLAUDE.md`, `README.md`) and asks the agent to read them. Evidence: `internal/chat/adapters/claudecode/claudecode.go:58`, `internal/chat/brief.go:70`, `internal/server/chat_library.go:56`.

## The Link
<!-- chunkId: workspace-chat-link -->
<!-- keywords: link, unlink, undo, linked by, workspace chip -->

[live] The **link** says which workspace a chat reads. Two actors set it. Evidence: `internal/chat/link.go:9`.

- **The agent** links a chat without a workspace when the conversation is clearly about one. It cannot change or remove a link. A line in the conversation says what it linked, with **Undo**. Evidence: `internal/storage/sqlite_chat_repository.go:87`, `web/src/features/chat/timeline.tsx:45`.
- **The person** links, moves or unlinks a chat at any time, from the button at the top of the page. Evidence: `web/src/features/chat/ChatWorkspaceChip.tsx:48`.

[live] The person can pick the workspace of a new chat before the first message. The page then creates the chat, links it and sends the message. Evidence: `web/src/pages/ChatPage.tsx:85`, `web/src/features/chat/ChatHeader.tsx:46`.

[live] The plan and wiki tools read a new link at once. The files follow with the next message, because the running process started without the directory. A change that takes the workspace of a running turn away stops that turn. Evidence: `internal/chat/tools.go:324`, `internal/chat/link.go:107`.

[live] After the person removes a link, the brief tells the agent not to link the chat again unless the person asks. Evidence: `internal/chat/brief.go:14`.

[live] A chat whose workspace is removed from Kode Stream goes back to No Workspace, and a line in the conversation says so. Evidence: `internal/storage/sqlite_chat_repository.go:177`, `web/src/features/chat/timeline.tsx:40`.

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

[live] The request shows as a **task card** in the conversation, where the agent created it. The card shows what the request says, and offers **Start** and **Open in Workstream**. Once it runs, the card shows the run's steps, who works, and **Stop**. A person decides the run's gates in the conversation too, on the same gate card as on the board. Evidence: `web/src/features/chat/TaskCard.tsx:60`, `web/src/features/chat/timeline.tsx:61`.

[live] A gate that a person decided stays in the conversation, with its decision. A decision on the board closes the card in the chat, and a decision in the chat closes the card on the board, because both read the same approval. Evidence: `web/src/features/chat/useChatTasks.ts:44`, `internal/server/api/harness_run_handlers.go:40`.

[live] A request belongs to the workspace it was created in. It keeps that workspace when the chat moves, and it stays when the chat is deleted. Evidence: `internal/chat/tasks.go:106`, `internal/chat/service.go:214`.

[[platform-harness]] owns how the run works.

## The Chat History
<!-- chunkId: workspace-chat-history -->
<!-- keywords: left nav, history, filter, hand, running dot -->

[live] The left nav lists the chats, last active first, in groups: No Workspace, then each workspace that has a chat. A search filters them by title. Evidence: `web/src/features/chat/ChatHistory.tsx:63`, `web/src/features/chat/ChatHistory.tsx:39`.

- A **hand** marks a chat whose task waits on the person, with a line such as "REQ-3 waits for your approval". Evidence: `web/src/features/chat/chatDisplay.ts:35`.
- A **running dot** marks a chat whose turn or whose task's run works. The hand wins over the dot. Evidence: `web/src/features/chat/chatDisplay.ts:18`, `web/src/features/chat/ChatHistory.tsx:104`.
- The **waiting count** counts the chats that wait on the person, not the gates. It stands beside **Chats**, and on the menu button of a narrow window. A gate that waits for a ticket's reporter does not count. Evidence: `web/src/features/chat/chatDisplay.ts:28`, `web/src/App.tsx:131`, `internal/server/chat_tasks.go:68`.

[live] **New chat** has a tint of the accent and is no solid button, because **Send** is the page's primary action. Evidence: `web/src/features/chat/chat-nav.css:31`.

[live] The board marks a card whose request came from a chat, and an item's Agents tab names the chat that created it. Both open the chat. Evidence: `web/src/features/workstream/PlanCard.tsx:100`, `web/src/features/item-workspace/TaskChatRow.tsx:10`.

## What The Store Keeps
<!-- chunkId: workspace-chat-store -->
<!-- keywords: chats table, chat events, title, transcript, delete -->

[live] The store keeps a chat's title, link, state, the path of its transcript, and what it used. It also keeps when a link changed and which requests the chat created. The title is the only text of a conversation in the store. Evidence: `internal/storage/storage_migrations.go:265`.

[live] The messages and the answers live in one place: Claude Code's own transcript file. Kode Stream reads the page's text from there. When that file is gone, the chat says so, and a new message starts a new conversation. Evidence: `internal/chat/service.go:184`, `internal/chat/service.go:179`, `internal/chat/turn.go:78`.

[live] A chat sums the cost and the tokens of its turns. That cost is no part of the harness's daily budget, which sums the billed cost of agent runs. Evidence: `internal/chat/turn.go:181`, `internal/harness/credentials.go:154`.

[live] Deleting a chat removes its transcript, its directory and its rows. The requests it created stay on the board. Evidence: `internal/chat/service.go:214`, `web/src/features/chat/ChatHeader.tsx:56`.

## Where Chat Is Off
<!-- chunkId: workspace-chat-off -->
<!-- keywords: capability, ks_disable, sign-in, harness off -->

[live] Chat needs the capability `chat`. A server with sign-in never has it, and `KS_DISABLE=chat` turns it off elsewhere. The left nav then lists no chats, and `/chat` says that chat is off. Evidence: `internal/system/runtime_config.go:51`, `web/src/App.tsx:248`.

[live] Without the harness, a chat still reads, but it creates no request. Evidence: `internal/server/server.go:138`.

## Not supported
<!-- chunkId: workspace-chat-not-supported -->
<!-- keywords: codex, opencode, edit, terminal, web -->

[live] A chat runs on Claude Code only, not on Codex or OpenCode. It has no edit of a workspace, no terminal, no web tool, no file upload and no image. Its agent starts no task and decides no gate. The search finds titles, never what a chat said. A chat has one owner and is not shared. Agent Space lists no chat. Evidence: `internal/server/chat.go:23`, `internal/chat/adapters/claudecode/claudecode.go:24`, `internal/chat/ports.go:10`, `web/src/features/chat/ChatHistory.tsx:39`.

## Known conflicts
<!-- chunkId: workspace-chat-known-conflicts -->
<!-- keywords: chat directory, linked chat, auto start, delete request, needs workspace -->

- "A chat needs a workspace." It starts without one, and it can stay without one.
- "A chat can read every workspace on the board." It reads no hosted one.
- "A linked chat works in the workspace." It works in its own directory and reads the workspace as an added one.
- "`autoStart` starts a chat's request." It does not. A person starts every request that a chat created.
- "Deleting a chat deletes its requests." They stay, with their runs.

## Related pages

See [[workspace-chat-reference]], [[workspace-agent-sessions]] and [[platform-harness]].
