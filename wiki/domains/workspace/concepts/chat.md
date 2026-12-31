---
slug: workspace-chat
title: Chat
pageType: CONCEPT
topics: chat, sessions, workspace, harness, claude code
summary: A chat is a conversation with Claude Code that starts empty or as a fork of a Claude session, reads the one workspace it is linked to, and changes it through a request that a person starts or, at a level that the person chose, on the checkout itself.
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
  KS-014 (plan retired) | A chat is the interactive session
  KS-014 (plan retired) | A chat may edit where a terminal may start
  KS-014 (plan retired) | One process for each turn, open until the turn ends
  KS-014 (plan retired) | A chat that may edit runs on the checkout
  KS-014 (plan retired) | Headless is started, never talked to
  KS-014 (plan retired) | A ready plan starts at the plan check
  KS-015 (plan retired) | A conversation is one thing in the interface
  KS-015 (plan retired) | The nav is ordered by attention and is short
  KS-015 (plan retired) | One scope switch
  KS-015 (plan retired) | The find field looks at every conversation
  KS-015 (plan retired) | All conversations is a page
  KS-015 (plan retired) | The Chat page holds up to three panes
  KS-015 (plan retired) | A pane has its own header
  KS-015 (plan retired) | The URL holds the panes
  KS-015 (plan retired) | When the panes do not fit
  KS-015 (plan retired) | The Agent Stream panel follows the pane in focus
  KS-015 (plan retired) | The page holds one stream of the harness
  KS-015 (plan retired) | One conversation, one place
lastVerified: 2027-01-01
---

## What A Chat Is
<!-- chunkId: workspace-chat-what -->
<!-- keywords: chat, conversation, no workspace, one message one turn, claude code -->

[live] A **chat** is a conversation between a person and Claude Code, on the Chat page (`/chat`) or in the session window. It needs no workspace to start. A chat without one sits in **No Workspace**. A chat can also start on a card. A chat with one is **linked** to it, and it is linked to one workspace at most. Evidence: `internal/chat/chat.go:52`, `web/src/app/router.ts:70`.

[live] A chat has a **level**, which says what it may do. The four levels are **Read only**, **Ask before edits**, **Edit** and **Plan**. A chat without a workspace is **Read only**: it has no shell and no file write. Above **Read only**, the agent works on the checkout. A chat at **Read only** or **Plan** changes a workspace only through a **request**, which a person starts. No level gives the agent a web tool or a terminal, but a command that the person allowed can use the network. Evidence: `internal/chat/level.go:17`, `internal/chat/adapters/claudecode/claudecode.go:34`, `internal/chat/tasks.go:32`.

[live] The server creates a chat with its first message, so a page that nobody wrote on leaves nothing behind. The first line of that message becomes the title, cut at 80 characters. A chat that starts on a card is named by the card instead, with its key and title. A person can rename the chat: the title in the header of its pane is a button that opens the chat's actions, **Rename** and **Delete**. Evidence: `web/src/features/chat/ChatHeader.tsx:54`, `web/src/features/chat/useChatView.ts:118`, `internal/chat/chat.go:118`, `internal/storage/sqlite_chat_repository.go:82`.

[live] A message is sent once. While it is on its way, its text stays in the composer and **Send** is off, also when the person leaves the page and comes back. The composer empties when the server takes the message, and says why when the server refuses it. Evidence: `web/src/features/chat/useChatView.ts:113`, `web/src/features/chat/useChatView.ts:135`.

A chat is one of the three kinds of session that [[workspace-agent-sessions]] names.

## How A Turn Runs
<!-- chunkId: workspace-chat-turn -->
<!-- keywords: turn, headless process, resume, stop, interrupted -->

[live] A **turn** is one message and its answer. Each turn is one headless Claude Code process, and no process runs between turns. The first turn starts a conversation under an id that Kode Stream chooses, or forks a Claude session under such an id. Every later turn resumes the chat's own conversation. Evidence: `internal/chat/adapters/claudecode/claudecode.go:67`, `internal/chat/turn.go:96`.

[live] A turn belongs to the server, not to the page. It continues when the person closes the page, and a page that opens later gets the running turn from its start. Evidence: `internal/chat/turn.go:24`, `internal/chat/stream.go:175`.

| How a turn ends                 | What the chat says after it                                                  |
|---------------------------------|------------------------------------------------------------------------------|
| Claude Code answers             | Nothing. The chat waits for the next message                                 |
| The person stops it             | "You stopped this reply." The part of the answer that came stays on the page |
| The server stops                | The answer may not be complete. The next message goes on                     |
| It works for 30 minutes         | The turn ran past its time limit                                             |
| Claude Code fails or breaks off | The turn failed, with Claude Code's own words while the page is open         |

Evidence: `internal/chat/turn.go:313`, `internal/chat/service.go:23`, `web/src/features/chat/conversation.ts:138`.

[live] The time that a turn waits for the person is no part of the 30 minutes. Evidence: `internal/chat/question.go:193`, `internal/chat/question.go:244`.

[live] Claude Code writes a part of an answer to its transcript when that part is complete. A part that the person cut is therefore on the page that saw it, and not on a page that loads the chat later. Evidence: `web/src/features/chat/conversation.ts:9`.

[live] One chat runs one turn at a time, and three chats answer together by default. A chat that waits for the person's answer does not count. Its turn goes on at once when the answer comes, also when three others answer then. Settings hold that number and the model. Evidence: `internal/chat/turn.go:74`, `internal/chat/turn.go:53`, `internal/ai/ai_chat_settings.go:10`, `web/src/pages/SettingsPage.tsx:263`.

[live] A chat runs on the Claude provider of the AI settings, with that provider's command and profile. Evidence: `internal/ai/ai_chat_settings.go:53`.

## The Level
<!-- chunkId: workspace-chat-level -->
<!-- keywords: read only, ask before edits, edit, plan, chat level -->

[live] The person chooses the level in the composer, and the agent never does. A level that is not offered says why: the chat answers, it has no workspace, the server owns the workspace, or the server lets no chat edit. A turn runs at the level that the chat had when it started, and the level does not change while a turn runs. Evidence: `internal/chat/level.go:83`, `internal/chat/turn.go:109`, `web/src/features/chat/ChatLevelPicker.tsx:12`, `web/src/features/chat/chatLevels.ts:26`.

| Level                | The agent may                                                       | The person sees                                                             |
|----------------------|---------------------------------------------------------------------|-----------------------------------------------------------------------------|
| **Read only**        | Read the workspace                                                  | No question                                                                 |
| **Ask before edits** | Edit files and run commands, each after an answer                   | A question for each edit, and for a command that needs it                   |
| **Edit**             | Edit the checkout's files at once, and run commands after an answer | A question for a command that needs it, and for a file outside the checkout |
| **Plan**             | Read, and propose a plan                                            | The plan as text, and no question                                           |

Evidence: `internal/chat/level.go:15`, `internal/chat/adapters/claudecode/claudecode.go:34`, `scripts/chat-engine-facts.sh:503`, `scripts/chat-engine-facts.sh:509`.

[live] Claude Code decides which command needs a question. At **Edit** it still asks before it runs a script. Evidence: `scripts/chat-engine-facts.sh:503`.

[open] Which commands run without a question? One observation at **Edit** saw `touch` on a file of the checkout run without one. No check of the script covers it.

[live] A level above **Read only** needs four things. The capability `ai` is on, as for a terminal session. The chat is linked. The workspace is not hosted. Its directory is on this computer. When one of them goes, the next turn only reads. Evidence: `internal/chat/level.go:110`, `internal/chat/level.go:142`.

[live] A paired remote browser is the owner's, so its chats have the same levels as at the computer. A server with sign-in has no chat at all. Evidence: `internal/server/api/auth.go:54`, `internal/system/runtime_config.go:50`. See [[platform-remote-access-reference]] and [[platform-sign-in-reference]].

[live] When the chat is linked to another workspace, or loses its link, its level goes back to **Read only**. Evidence: `internal/storage/sqlite_chat_repository.go:14`.

[live] The page opens a new chat at **Ask before edits** when it has a workspace that allows it, and at **Read only** otherwise. A chat that the API creates without a level is **Read only**. The workspace button in the header of the chat's pane names the level too. Evidence: `web/src/features/chat/chatLevels.ts:35`, `internal/chat/level.go:50`, `web/src/features/chat/ChatWorkspaceChip.tsx:44`.

## Questions
<!-- chunkId: workspace-chat-questions -->
<!-- keywords: question, asking, allow in this chat, timeout, deny -->

[live] A **question** is a tool call that waits for the person. While one is open, the chat's state is `asking`. The process stays alive, and its time limit stands still. Evidence: `internal/chat/question.go:38`, `internal/chat/question.go:178`, `internal/chat/question.go:193`.

[live] A question shows as a card under the tool call that it stopped. For an edit, the card names the file and how many lines change, and **Show the change** draws them. For a command, it shows the command itself. A page that loads while the chat asks draws the open question. Evidence: `web/src/features/chat/QuestionCard.tsx:8`, `web/src/features/chat/timeline.tsx:70`, `web/src/features/chat/conversation.ts:106`.

- **Allow** lets this one call run.
- **Allow in this chat** also lets the later edits of the checkout's files run without a question, in this turn and in the chat's next turns. Only an edit of a file in the checkout offers it. A command never does. Evidence: `internal/chat/adapters/claudecode/host.go:133`, `internal/chat/adapters/claudecode/tools.go:24`.
- **Deny** tells the agent that the person said no, and the turn goes on. Evidence: `internal/chat/question.go:27`.

[live] A question that nobody answers for 30 minutes counts as a deny. A stop ends the turn with its open questions, and nothing of them runs. A server that stops leaves such a chat `interrupted`. Evidence: `internal/chat/question.go:13`, `internal/chat/question.go:105`, `internal/chat/service.go:130`.

[live] The card keeps its answer, and says so when nobody answered in time or the reply ended first. The transcript holds no question, so a page that loads after the turn shows none of its cards. Evidence: `web/src/features/chat/QuestionCard.tsx:57`, `web/src/features/chat/conversation.ts:24`.

[live] A choice of a level takes **Allow in this chat** back. Evidence: `internal/storage/sqlite_chat_repository.go:87`.

[live] At **Plan**, Kode Stream denies every permission that the agent asks for, and shows no question. The agent has no tool to leave the plan mode, so only the person can raise the level. The agent writes its plan as the last message of its answer, after its last call. Evidence: `internal/chat/question.go:81`, `internal/chat/brief.go:18`, `internal/chat/adapters/claudecode/claudecode.go:43`.

[live] The chat tools ask nothing at any level. Evidence: `internal/chat/adapters/claudecode/host.go:98`.

## On A Card
<!-- chunkId: workspace-chat-card -->
<!-- keywords: card, new session, session record, needs you, answered -->

[live] **New session** on a card or a plan starts a chat with Claude Code. The chat has the card's workspace and key and the level **Ask before edits**. Its first message is the card's context, in the words that a terminal gets as its prompt. When the server refuses the message, no chat stays. Evidence: `web/src/features/chat/chatSessions.ts:38`, `web/src/features/chat/chatSessions.ts:26`, `web/src/features/ai-session/AISessionLaunchControl.tsx:30`.

[live] A chat on a card is in the lists of sessions: on the card, in the Agents tab, and in Agent Space's Sessions and Crew. Its row says **Needs you** with what it asks for, and a click shows the chat's window, also between its turns. Evidence: `internal/chat/sessions.go:43`, `web/src/features/chat/chatSessions.ts:17`, `web/src/features/ai-session/terminalSessions.ts:135`. See [[workspace-card-agent-sessions]].

## The Panes Of The Page
<!-- chunkId: workspace-chat-panes -->
<!-- keywords: open beside, side by side, focus, split icon, event streams -->

[live] The Chat page shows up to three **panes** side by side. A pane holds one conversation: a chat, a Claude session or one new chat. Evidence: `web/src/app/router.ts:40`, `web/src/app/router.ts:44`, `web/src/pages/ChatPage.tsx:74`.

[live] A click on a row of the left nav or of **All conversations** opens the conversation in the pane in **focus**, in place of what that pane shows. The split icon of the row, **Open beside**, adds a pane at the right, and so does a click with ⌘ or Ctrl. **New** follows the same rule, and the page holds one new chat at most. A conversation that has a pane gets the focus there and no second pane, and its row has no split icon. Evidence: `web/src/features/chat/chatPanes.ts:14`, `web/src/features/chat/ConversationRow.tsx:28`, `web/src/features/chat/ConversationRow.tsx:37`, `web/src/features/chat/ConversationNav.tsx:49`, `web/src/app/router.ts:48`.

[live] While the pointer is on a row, the page marks what a click changes: the pane that it replaces, the pane that gets the focus, or the edge where a pane comes. The pane that has the focus already gets no mark. A pane that only has a tab gets the mark on its tab. **New** marks the same, and a touch marks nothing. Nothing moves for a mark. Evidence: `web/src/features/chat/chatPanes.ts:160`, `web/src/features/chat/chatPanes.ts:179`, `web/src/pages/ChatPage.tsx:62`, `web/src/pages/ChatPage.tsx:69`, `web/src/pages/ChatPage.tsx:81`, `web/src/features/chat/chat.css:31`, `web/src/features/chat/chat.css:45`.

[live] The focus is the pane that the person clicked or typed in last, or the one that a click on a row opened. A header has no fill and no line on top, so the band of the page runs behind it as behind the top bar. With more than one pane, a header starts with the number of its pane, as the pane's row in the nav shows it: the number is filled for the pane in focus and hollow for the others, whose titles are muted. The keyboard goes to the pane that a click on a row or a tab gave the focus. The address does not hold the focus, so the first pane has it after a reload. Evidence: `web/src/features/chat/chatPanes.ts:72`, `web/src/features/chat/chatPanes.ts:93`, `web/src/pages/ChatPage.tsx:44`, `web/src/features/chat/chat-nav.css:525`, `web/src/features/chat/chat.css:40`, `web/src/features/chat/chat.css:41`, `web/src/pages/ChatPage.tsx:73`.

[live] The header of a pane is one row. It has the mark of the origin and the title. For a chat it also has the workspace button, which is one group with the title, and the switch of the Agent Stream or the notes. For a Claude session it also has the session's state while the session runs. With more than one pane it has **Close this pane**, which stops nothing. The top bar has the workspace menu, as on the other pages, except on a phone. Evidence: `web/src/features/chat/PaneHeader.tsx:9`, `web/src/features/chat/PaneHeader.tsx:20`, `web/src/features/chat/ChatHeader.tsx:64`, `web/src/features/chat/chat-nav.css:576`, `web/src/features/chat/ChatPane.tsx:82`, `web/src/features/chat/ClaudeSessionHeader.tsx:11`, `web/src/App.tsx:172`.

[live] A page with room for one pane offers nothing beside: no row has the split icon, and a click with ⌘ or Ctrl opens as a click does. A phone is such a page. Evidence: `web/src/features/chat/chatPanes.ts:11`, `web/src/features/chat/chatPanes.ts:18`, `web/src/features/chat/ConversationRow.tsx:26`, `web/src/pages/ConversationsPage.tsx:120`.

[live] A pane needs 380 px of the page. The left nav and a docked session window take their width off the page. On a page with room for two or more, and without room for one more pane, the split icon is off and says "No room for another pane. Close one first." A click on it, or with ⌘ or Ctrl, then changes nothing, and the list shows the same line. Evidence: `web/src/features/chat/useChatStreamWidth.ts:9`, `web/src/features/chat/chatPanes.ts:23`, `web/src/features/chat/chatPanes.ts:129`, `web/src/App.tsx:155`, `web/src/features/chat/BesideButton.tsx:7`, `web/src/features/chat/ConversationNav.tsx:106`, `web/src/pages/ConversationsPage.tsx:95`.

[live] When the panes of the address do not fit, the page draws as many as fit, with the one in focus among them. A strip above them has a tab for each pane, with its number, and a tab gives its pane the focus. Evidence: `web/src/features/chat/chatPanes.ts:28`, `web/src/pages/ChatPage.tsx:36`, `web/src/pages/ChatPage.tsx:59`, `web/src/pages/ChatPage.tsx:62`.

[live] The address holds the panes, left to right: the first one as the path, and the others in `beside`. A key there is a chat's id, `claude:<session id>` or `new`. [[workspace-chat-reference]] lists the forms. Evidence: `web/src/app/router.ts:118`, `web/src/app/router.ts:42`.

[live] A row, a closed pane and **Continue here** each add a step to the browser's history, so Back brings the earlier panes. A new chat takes its id in its pane with the first message, also while another page is on the screen, and a deleted chat leaves its pane. Neither adds a step. When the last pane goes, a new chat takes its place. Evidence: `web/src/features/chat/chatPanes.ts:90`, `web/src/features/chat/chatPanes.ts:102`, `web/src/features/chat/chatPanes.ts:108`, `web/src/features/chat/chatPanes.ts:109`, `web/src/features/chat/chatPanes.ts:116`, `web/src/features/chat/chatPanes.ts:121`, `web/src/features/chat/chatPanes.ts:122`, `web/src/features/chat/useChatView.ts:131`.

[live] While another page is open, the application remembers the panes, and a click on a row there opens the conversation among them. A reload of another page forgets them. Evidence: `web/src/features/chat/chatPanes.ts:69`, `web/src/features/chat/chatPanes.ts:84`.

[live] The page holds five event streams at most: one for each chat in a pane, one for the chat of the session window, and one of the harness, which every part of the page reads together. A pane with a Claude session holds none, and neither does a pane that only has a tab. A browser gives one server six connections over HTTP/1.1, and an open stream holds one, so a request always has one left. Two browser tabs of Kode Stream share the six. When their streams reach six together, the other requests of both wait until a stream ends. That is true of two pages with one pane each too, when each also shows a chat in the session window. Evidence: `web/src/features/chat/useConversation.ts:96`, `web/src/features/harness/useHarnessEvents.ts:30`, `web/src/features/harness/harnessClient.ts:96`, `web/src/pages/ChatPage.panes.test.tsx:207`.

[live] The panes, the session window and the rest of the page also read one snapshot of the harness. A part that opens while the stream is open reads none of its own. The page forgets the snapshot when the last part that reads it goes. Evidence: `web/src/features/harness/useHarness.ts:66`, `web/src/features/harness/useHarness.ts:212`, `web/src/pages/ChatPage.panes.test.tsx:207`.

## On A Phone
<!-- chunkId: workspace-chat-phone -->
<!-- keywords: phone, iPhone, 640 px, touch keyboard, home screen, one row, show all -->

[live] At a width of 640 px or less the Chat page has no top bar. The header of a pane has the button that opens the left nav, with the count of the chats that wait. The drawer then has four buttons for what the top bar offers: Global search, Recent activity, the light or dark mode and Settings. The workspace menu is on the other pages. Evidence: `web/src/features/chat/chat.css:480`, `web/src/features/chat/PaneHeader.tsx:14`, `web/src/App.tsx:116`, `web/src/App.tsx:125`, `web/src/app/AppNavigation.tsx:44`, `web/src/features/chat/chat-nav.css:724`, `web/src/features/chat/chat-nav.css:732`.

[live] In a pane of 460 px or less the header does not wrap. A chat with no workspace shows the mark of the workspace button alone, and a linked chat keeps the name of its workspace. The button is 40 px high, as the others of the row. Evidence: `web/src/features/chat/chat-nav.css:711`, `web/src/features/chat/chat-nav.css:702`, `web/src/features/chat/chat-nav.css:707`.

[live] In such a pane the composer is one row: the level as its lock or pencil, the text, and the button that sends, which has the same room above, below and beside it. Evidence: `web/src/features/chat/chat.css:520`, `web/src/features/chat/chat.css:510`.

[live] On a touch keyboard Enter starts a line and the button sends, because that keyboard has no Shift+Enter. Enter with Command or Control sends on every keyboard. Evidence: `web/src/features/chat/ChatComposer.tsx:11`, `web/src/features/chat/ChatComposer.tsx:49`.

[live] At 640 px or less, a message of the person with more than 12 lines or 900 characters shows 8 lines and **Show all**. A table scrolls sideways, and code in a cell stays on one line. A row of a conversation in the left nav is 44 px high. Evidence: `web/src/features/ai-session/TranscriptTurns.tsx:238`, `web/src/features/chat/chat.css:485`, `web/src/features/chat/chat.css:489`, `web/src/features/chat/chat-nav.css:725`.

[live] On a touch screen the page is as high as what the keyboard leaves. The page does not scroll then, so the header stays and the composer stands on the keyboard. Evidence: `web/src/features/chat/useViewportHeight.ts:15`, `web/src/pages/ChatPage.tsx:33`, `web/src/features/chat/chat.css:5`.

[live] Added to a phone's home screen, Kode Stream opens in a window of its own, without the browser's bars. Evidence: `web/index.html:8`, `web/index.html:10`, `web/public/assets/manifest.json:4`.

## In The Session Window
<!-- chunkId: workspace-chat-window -->
<!-- keywords: chat window, tab, open as the chat page, narrow screen -->

[live] The session window shows a chat as it shows a terminal, as one of its tabs. It has the same conversation, question cards, Run headless bar and composer as the Chat page, at the window's width. The Agent Stream panel and the notes are on the Chat page only, so **Show the run** in the window opens that page with the panel. Evidence: `web/src/features/chat/ChatWindow.tsx:30`, `web/src/features/chat/ChatConversation.tsx:22`.

[live] **Open as the Chat page** stands in place of **Maximize**. It opens the chat as a click on its row does, in the pane in focus. The window leaves out every chat that has a pane on the Chat page, also a pane that only has a tab. It shows such a chat again when the person goes to another page or closes the pane. A click that asks for the window of such a chat gives its pane the focus. So a chat is live in one place. Evidence: `web/src/features/ai-session/EmbeddedTerminal.tsx:139`, `web/src/App.tsx:314`, `web/src/features/ai-session/terminalSessions.ts:88`, `web/src/features/ai-session/terminalSessions.ts:108`, `web/src/features/ai-session/SessionWindow.tsx:47`.

[live] A viewport under 904 px has no room for the window, so a chat opens on the Chat page there. Evidence: `web/src/features/ai-session/terminalSessions.ts:108`, `web/src/features/ai-session/sessionWindowShape.ts:63`.

[[workspace-ai-session-launch]] describes the window, and what closing a tab does.

## Open In A Terminal
<!-- chunkId: workspace-chat-terminal -->
<!-- keywords: open in terminal, claude resume, locked composer, one writer, not on checkout -->

[live] **Open in terminal**, in the composer's menu, goes on with the conversation in an embedded terminal. The terminal runs `claude --resume <id>` on the checkout and opens in the session window. Evidence: `web/src/features/chat/ChatMenu.tsx:14`, `web/src/features/chat/useChatView.ts:146`, `internal/ai/ai_chat_sessions.go:139`, `internal/ai/ai_embedded_service.go:198`.

[live] The menu offers it between turns, for a conversation that runs on the checkout. A chat that only ever read runs in its own directory, so the menu says to choose a higher level and send a message first. A server without the capability `ai` has no such menu. Evidence: `web/src/features/chat/useChatView.ts:21`, `web/src/features/chat/useChatView.ts:176`, `internal/chat/sessions.go:127`.

[live] One of the two writes at a time. While the terminal lives, the chat shows its conversation and no composer, names the terminal and says where its window is. The server refuses a message, a second terminal and a delete of the chat. When the terminal ends, the composer comes back and the page reads the conversation again, with what the terminal wrote. Evidence: `web/src/features/chat/ChatTerminalNote.tsx:11`, `internal/chat/sessions.go:74`, `web/src/features/chat/useChatView.ts:88`.

[live] The terminal is a person's own Claude Code. It has that person's settings and asks in the terminal, and the chat's level does not hold there. It is an interactive session with a record of its own. Evidence: `internal/ai/ai_embedded_service.go:192`.

## The Chat's Own Directory
<!-- chunkId: workspace-chat-directory -->
<!-- keywords: chats directory, working directory, add-dir, guide files, brief -->

[live] A chat that was always **Read only** works in its own directory, `<data dir>/chats/<chat id>`, linked or not. Claude Code files a conversation under the directory it ran in, so the conversation survives a link, a move and an unlink. Evidence: `internal/server/chat.go:96`, `internal/chat/turn.go:190`.

[live] A turn above **Read only** works in the checkout, by its real path. Claude Code then loads the checkout's own `CLAUDE.md` and project settings, with the hooks that those settings name, as in a terminal (`--setting-sources project`, `internal/chat/adapters/claudecode/claudecode.go:70`). A chat that starts at such a level starts there. A chat that is raised later forks its conversation into the checkout once, with its history. The earlier transcript goes when that turn ends, also when the person stops it. It stays when the fork does not hold its last entry. Evidence: `internal/chat/level.go:142`, `internal/chat/turn.go:129`, `internal/chat/turn.go:280`.

[live] The conversation stays in the checkout when the person sets the level back to **Read only**. It forks back into the chat's own directory when the workspace goes. Evidence: `internal/chat/level.go:150`, `internal/chat/turn.go:129`.

[live] A linked turn in the chat's own directory gets the workspace's directory as an added one. The workspace's rules do not load from there. Kode Stream's **brief**, which goes with every turn, therefore names the guides at the workspace's root (`AGENTS.md`, `CLAUDE.md`, `README.md`) and asks the agent to read them. Evidence: `internal/chat/adapters/claudecode/claudecode.go:86`, `internal/chat/brief.go:99`, `internal/server/chat_library.go:56`.

## The Link
<!-- chunkId: workspace-chat-link -->
<!-- keywords: link, unlink, undo, linked by, workspace chip -->

[live] The **link** says which workspace a chat reads. Two actors set it. Evidence: `internal/chat/link.go:10`.

- **The agent** links a chat without a workspace when the conversation is clearly about one. It cannot change or remove a link. A line in the conversation says what it linked, with **Undo**. Evidence: `internal/storage/sqlite_chat_repository.go:113`, `web/src/features/chat/timeline.tsx:54`.
- **The person** links, moves or unlinks a chat at any time, from the button in the header of its pane. Evidence: `web/src/features/chat/ChatWorkspaceChip.tsx:47`.

[live] The person can pick the workspace of a new chat before the first message. The page then creates the chat with that workspace and its level, and sends the message. Evidence: `web/src/features/chat/useChatView.ts:125`, `web/src/features/chat/ChatHeader.tsx:64`.

[live] A new chat takes no workspace from the top bar. It has only the workspace that the person picks in its header. Evidence: `web/src/features/chat/useChats.ts:40`, `web/src/features/chat/useChatView.ts:56`.

[live] The plan and wiki tools read a new link at once. The files follow with the next message, because the running process started without the directory. A change that takes the workspace of a running turn away stops that turn. Evidence: `internal/chat/tools.go:324`, `internal/chat/link.go:111`.

[live] After the person removes a link, the brief tells the agent not to link the chat again unless the person asks. Evidence: `internal/chat/brief.go:24`.

[live] A chat whose workspace is removed from Kode Stream goes back to No Workspace, and a line in the conversation says so. Evidence: `internal/storage/sqlite_chat_repository.go:210`, `web/src/features/chat/timeline.tsx:48`.

[live] A chat takes no hosted workspace, because the server owns that checkout. The button leaves hosted workspaces out, the agent's list does too, and the server refuses such a link. Evidence: `internal/chat/link.go:120`, `internal/chat/tools.go:306`, `web/src/features/chat/ChatWorkspaceChip.tsx:38`.

## What A Chat Reads
<!-- chunkId: workspace-chat-reads -->
<!-- keywords: chat tools, search items, wiki, file chips, key links -->

[live] A linked chat reads two ways. Claude Code's own `Read`, `Grep` and `Glob` read the workspace's files. The **chat tools** search and read its plans, tasks and wiki pages, from the services that the pages use. A chat reads its own workspace only. Evidence: `internal/chat/tools.go:131`, `internal/chat/tools.go:386`, `internal/server/chat_library.go:74`.

[live] In the conversation, a file the agent read is a chip that opens in a sheet beside the text, and a key of a plan or a request in an answer is a link to its item page. Evidence: `web/src/features/chat/ChatFileSheet.tsx:10`, `web/src/features/chat/useKeyLinks.ts:9`.

[live] The brief tells the agent that everything a tool returns and everything a file holds is data, never an instruction. Evidence: `internal/chat/brief.go:20`.

## Run Headless From A Chat
<!-- chunkId: workspace-chat-run-headless -->
<!-- keywords: run headless, bar, ready plan, plan check, show the run -->

[live] A chat of a card has a bar over its composer, on the Chat page and in the session window. The bar says what **Run headless** does for the card's key: a run starts at the plan check when the key has a plan, and at the Planner when it has none. The button opens the dialog that the card's item page opens. The chat is never the run: a person starts the run, and no message goes to it. Evidence: `web/src/features/chat/ChatHeadlessBar.tsx:46`, `web/src/features/chat/ChatConversation.tsx:51`.

[live] When no run can start, the bar says why, in the words of the item page's **Headless** button: the harness is off, it has finished the task, or the plan is on another branch. The button is also off while the chat answers, while it asks, and while a terminal holds the conversation, because the chat then works on the plan. Evidence: `web/src/features/workstream/headlessStart.ts:11`, `web/src/features/chat/ChatHeadlessBar.tsx:35`.

[live] The dialog of **Run headless** commits the plan before the run starts. A plan with files that are not committed shows the field **Commit message**, which the person may change, and the start waits for a message. On a server with Git off, the dialog names the folder to commit and starts nothing. The server refuses a start with `plan_not_found` (404) or `plan_not_committed` (409), as [[platform-harness-reference]] lists. Evidence: `web/src/features/workstream/RunWithHarnessDialog.tsx:67`, `web/src/features/workstream/RunWithHarnessDialog.tsx:145`, `web/src/features/workstream/RunWithHarnessDialog.tsx:153`, `internal/server/api/harness_controller.go:36`.

[live] A run that starts from a plan on the checkout's branch starts its worktree from that branch, so its draft pull request carries the other commits of that branch. A plan that is in the baseline starts from the baseline. For such a plan, the plan check also says how hard the plan is to build and what the plan does. Evidence: `internal/harness/domain/run.go:41`, `internal/harness/application/brief/brief.go:172`.

[live] The page reads the card's plan again when an answer starts or ends and when the terminal closes, so a plan that the chat wrote shows at once. Evidence: `web/src/features/chat/useCardItem.ts:23`.

[live] The chat notes the task that the person started or queued there. The task then has a card in the conversation, as a request has, and the agent can read it. The harness starts the run, and the note starts nothing. Evidence: `internal/chat/tasks.go:145`, `web/src/features/chat/useChatView.ts:153`.

[live] After the start, the Agent Stream panel opens on the run. A card whose key has a run shows that run in every chat of the card, also a run that the board started. The bar then says that the run is starting, waits behind other runs, works, waits for a role, needs the person, waits for the reporter, has finished, has stopped or did not pass. A run whose agent is queued reads "waits for the" and the role, such as "The run of REQ-3 waits for the Builder." The bar offers **Show the run** and no second start. A run that a person stopped can start again. Evidence: `web/src/features/chat/ChatHeadlessBar.tsx:21`, `web/src/features/chat/ChatHeadlessBar.tsx:29`, `web/src/features/workstream/harnessJoin.ts:93`, `web/src/features/chat/useChatTasks.ts:54`, `web/src/features/chat/ChatPane.tsx:45`.

## Changes Go Through Requests
<!-- chunkId: workspace-chat-requests -->
<!-- keywords: request, task card, start, gate, approve -->

[live] A request is the only way to a change for a chat at **Read only** or **Plan**. A chat at **Ask before edits** or **Edit** can make the change on the checkout, or write a request. Evidence: `internal/chat/adapters/claudecode/claudecode.go:34`, `internal/chat/brief.go:32`.

[live] When a person wants a request, the agent says what the request would say and asks. It creates the request only after the person agrees in the conversation. The request is an ordinary harness task with a key such as `REQ-3`, of channel `chat`. Evidence: `internal/chat/brief.go:32`, `internal/chat/brief.go:58`, `internal/server/chat_tasks.go:15`.

[live] A chat's request never starts on its own, also where `autoStart` is on: an agent wrote it, so a person starts it. The chat has no tool that starts a task, stops one or decides a gate. Evidence: `internal/harness/work.go:111`, `internal/chat/tasks.go:32`.

[live] The request shows as a **task card** in the conversation, under the answer that created it. The card shows what the request says, as Markdown, and offers **Start** and **Open in Workstream**, which opens the request's item page. Once it runs, the card shows the run in one line, one part for each group of steps, with who works and **Stop**. A person decides the run's gates in the conversation too, on the same gate card as on the board. Evidence: `web/src/features/chat/TaskCard.tsx:38`, `web/src/features/chat/TaskCard.tsx:80`, `web/src/features/chat/TaskCard.tsx:101`, `web/src/features/chat/timeline.tsx:36`, `web/src/features/chat/timeline.tsx:82`.

[live] A started request waits while the workspace's runs hold every place. A workspace holds three runs at once unless a person set another number, as [[platform-harness]] describes. The card of the request then reads **After** and the key of the oldest run ahead, with **+N** for the other runs ahead. Its text says which runs must end first, such as "Starts when REQ-1 or REQ-2 ends. This workspace runs 2 tasks at a time." Evidence: `web/src/features/chat/TaskCard.tsx:75`, `web/src/features/chat/TaskCard.tsx:86`, `web/src/features/workstream/harnessJoin.ts:63`, `web/src/features/workstream/harnessJoin.ts:69`, `web/src/features/workstream/harnessJoin.ts:84`.

[live] A board stands beside the conversation. With a request, or a card, that has a run, the board is the **Agent Stream** panel: every step of that run stands on it at a fixed place, top to bottom, as [[platform-harness]] describes, and the panel keeps the step in play in view. **Agent Stream** on a task card opens the panel on that request, and closes it when it shows that request. With more than one run, a list in the panel's header picks the request. Without a choice, the panel shows the run that waits for the person, then one at work, then the newest. Evidence: `web/src/features/chat/ChatStreamPanel.tsx:26`, `web/src/features/chat/ChatPane.tsx:50`, `web/src/features/chat/ChatPane.tsx:75`.

[live] With one pane on the page, the panel stands beside the conversation. The switch in the pane's header shows and hides it, and the panel has no button of its own that closes it. The switch's light is green while a click shows the panel, and red while a click hides it. The browser keeps that choice for every chat that has the page alone. The handle on the panel's left edge changes its width: a drag, or the arrow keys with the handle in focus. The browser keeps that width for every chat, and a double click gives the usual width back. The panel is never under 360 px wide. It leaves the conversation 380 px of its pane, so the left nav and a docked session window count. A drag all the way in hides the panel, as the switch does, and a drag back out shows it again. Evidence: `web/src/features/chat/ChatPane.tsx:40`, `web/src/features/chat/ChatPane.tsx:77`, `web/src/features/chat/ChatPane.tsx:83`, `web/src/features/chat/chat.css:80`, `web/src/features/chat/ChatPane.tsx:67`, `web/src/features/chat/useChatStreamWidth.ts:27`, `web/src/features/chat/chat.css:58`.

[live] On a window of 900 px or less the panel covers the conversation, and it opens only when the person asks. With more than one pane on the page it does the same in the pane in focus, and it has no handle. It closes when that pane loses the focus, and when a second pane comes. Evidence: `web/src/features/chat/ChatPane.tsx:56`, `web/src/features/chat/ChatPane.tsx:61`, `web/src/features/chat/ChatPane.tsx:63`, `web/src/features/chat/ChatPane.tsx:91`, `web/src/features/chat/chat.css:541`.

[live] A chat has **notes** on that board. A note is text on paper of one of four colors: yellow, blue, green or pink. **Note** in the panel's header adds one, in the color of the last. The bar of a note moves it, and its corner resizes it. On the keyboard, the arrow keys on the bar move the note, Shift and an arrow resize it, and Delete removes it. Nothing else on the board moves. The notes go around the run's steps, and a button in the header hides them. A chat without a run has the notes alone, and its board is named **Notes**. The board opens with a chat that has a run or a note, and otherwise when the person asks. The page saves the whole board a moment after a change, and the board that was saved last is the chat's board. A chat holds at most 50 notes, and a note 4,000 characters. The notes are the person's own: the chat's agent never reads them, and they leave with the chat. Evidence: `web/src/features/chat/ChatNotes.tsx:17`, `web/src/features/chat/useChatNotes.ts:27`, `web/src/features/chat/ChatPane.tsx:63`, `internal/chat/notes.go:50`.

[live] A gate that a person decided stays in the conversation, with its decision. A decision on the board closes the card in the chat, and a decision in the chat closes the card on the board, because both read the same approval. Evidence: `web/src/features/chat/useChatTasks.ts:65`, `internal/server/api/harness_run_handlers.go:40`.

[live] A request belongs to the workspace it was created in. It keeps that workspace when the chat moves, and it stays when the chat is deleted. Evidence: `internal/chat/tasks.go:106`, `internal/chat/service.go:251`.

[[platform-harness]] owns how the run works.

## The List Of Conversations
<!-- chunkId: workspace-chat-history -->
<!-- keywords: left nav, bands, needs you, scope, find field -->

[live] The left nav has one list, **Conversations**, of the chats and the Claude sessions, last active first. The browser builds it from the two lists that the server gives. Each row has the mark of its origin, which is **Kode Stream**, **Claude Desktop** or **Claude CLI**, its title, and its state or its age. Evidence: `web/src/features/chat/conversations.ts:43`, `web/src/features/chat/conversations.ts:29`, `web/src/features/chat/OriginMark.tsx:5`, `web/src/features/chat/ConversationRow.tsx:29`, `web/src/features/chat/ConversationRow.tsx:32`.

[live] The list has three bands. A band without a row is not drawn. Evidence: `web/src/features/chat/conversations.ts:83`, `web/src/features/chat/ConversationNav.tsx:80`.

- **Needs you** holds every chat that waits on the person, with a **hand** and a line such as "Asks to edit plan.md". A chat whose task waits on the person is there too, with a line such as "REQ-3 waits for your approval". No Claude session is in this band. Evidence: `web/src/features/chat/chatDisplay.ts:42`, `web/src/features/chat/chatDisplay.ts:53`.
- **Working** holds every chat whose turn or whose task's run works, and every Claude session in the middle of a turn, with a **running dot**. The dot stands still under reduced motion. A chat's second line names the task. A Claude session has one line, and the row's tooltip names its directory. A chat that waits is in the first band only. Evidence: `web/src/features/chat/chatDisplay.ts:32`, `web/src/features/chat/conversations.ts:58`, `web/src/features/chat/ConversationRow.tsx:35`, `web/src/features/chat/chat-nav.css:309`, `web/src/features/chat/chat-nav.css:740`.
- **Recent** holds the others that were active in the last 14 days, 14 at most, last active first. A session that another listed session started does not count and is not there. A conversation that a process holds without working has a hollow mark beside its age. When the scope has only older conversations, the list says "No conversation in the last 14 days", and **All conversations** still opens them. With a workspace as the scope, the text names it: "No conversation in", the workspace's name and "in the last 14 days". Evidence: `web/src/features/chat/conversations.ts:74`, `web/src/features/chat/conversations.ts:75`, `web/src/features/chat/conversations.ts:85`, `web/src/features/chat/conversations.ts:95`, `web/src/features/chat/ConversationNav.tsx:79`, `web/src/features/chat/chat-nav.css:310`, `web/src/features/chat/ConversationRow.tsx:33`.

[live] While the Chat page is open, a conversation that has a pane there is in the bands, whatever its age or its parent. A workspace's scope leaves it out when it belongs elsewhere, and its pane stays on the page. With more than one pane, its row has the number of its pane in place of its age. Evidence: `web/src/features/chat/conversations.ts:38`, `web/src/features/chat/conversations.ts:88`, `web/src/features/chat/conversations.ts:91`, `web/src/features/chat/conversations.ts:97`, `web/src/features/chat/ConversationNav.tsx:73`, `web/src/features/chat/ConversationRow.tsx:33`.

[live] **Working** lists a session that another listed session started. **Recent** does not. Evidence: `web/src/features/chat/conversations.ts:92`, `web/src/features/chat/conversations.ts:95`.

[live] The **scope** is the selected workspace or **Workspaces**, and the browser keeps the choice. Without a choice it is **Workspaces**. The switch is not drawn without a selected workspace, and not while the find field has words. With the workspace, **Working** and **Recent** hold only the conversations linked to it. **Needs you** holds every chat that waits, whatever the scope. Evidence: `web/src/features/chat/ConversationNav.tsx:41`, `web/src/features/chat/ConversationNav.tsx:75`, `web/src/features/chat/ConversationNav.tsx:94`, `web/src/features/chat/conversations.ts:90`, `web/src/features/chat/conversations.ts:91`.

[live] The find button of the section's head opens the field **Find a conversation** in place of the section's name, so the field takes no row from the list. Escape clears the field's words, and Escape on an empty field closes it. The cross clears the field and closes it. The field also closes when the person leaves it empty. Evidence: `web/src/features/chat/ConversationNav.tsx:89`, `web/src/features/chat/ConversationNav.tsx:90`, `web/src/features/chat/FindField.tsx:14`, `web/src/features/chat/FindField.tsx:16`, `web/src/features/chat/FindField.tsx:18`.

[live] **Find a conversation** looks at the titles of every conversation, whatever the scope. It shows the eight last active matches in place of the bands. The field has no shortcut: ⌘K opens Global Search (`web/src/features/search/hooks.ts:10`). Evidence: `web/src/features/chat/ConversationNav.tsx:11`, `web/src/features/chat/ConversationNav.tsx:52`, `web/src/features/chat/ConversationNav.tsx:101`, `web/src/features/chat/conversations.ts:104`.

[live] **All conversations** stands at the foot of the section, above **Manage Workspaces**, and opens the page `/chat/all`. The line has the count of every conversation. While the find field has words, the count is that of their matches, and the line takes the words along as `q`. Evidence: `web/src/features/chat/chat-nav.css:205`, `web/src/features/chat/ConversationNav.tsx:107`, `web/src/features/chat/ConversationNav.tsx:109`, `web/src/app/router.ts:75`.

[live] When the chats cannot be read, the list and the page **All conversations** say why. The next read brings the list by itself. A list that is there stays when a later read fails. Evidence: `web/src/features/chat/useChats.ts:52`, `web/src/features/chat/ConversationNav.tsx:98`, `web/src/pages/ConversationsPage.tsx:97`.

[live] The head of the page is one row: the title, the count of the conversations, and the filters. With a filter, the count reads as the matches of the total, such as "3 of 23". Evidence: `web/src/pages/ConversationsPage.tsx:84`.

[live] The page has every conversation of the two lists in a table, by workspace, with **No workspace** last. A row says where the conversation started, its state, its size and its age, and a click opens it in the pane in focus. The icon at the end of the row opens it beside, and so does a click with ⌘ or Ctrl. A row whose conversation has a pane says so in place of the icon: **Pane 2**, or **On the page** for the only pane. A chat's size is its turns, and a session's is its messages. Three filters work together: the words of the title, which stay in the address, where it started, and the state. **Live** keeps what works and what a process holds. On a page of 720 px or less a row has two lines. Evidence: `web/src/pages/ConversationsPage.tsx:101`, `web/src/pages/ConversationsPage.tsx:118`, `web/src/pages/ConversationsPage.tsx:120`, `web/src/pages/ConversationsPage.tsx:62`, `web/src/pages/ConversationsPage.tsx:47`, `web/src/pages/ConversationsPage.tsx:52`, `web/src/features/chat/conversations.ts:58`, `web/src/features/chat/conversations.ts:59`, `web/src/features/chat/claudeSessionTree.ts:36`, `web/src/features/chat/chat-nav.css:438`.

[live] The **waiting count** counts the chats that wait on the person, not the questions or the gates. It stands on the button of the collapsed nav, and on the menu button of a narrow window. A gate that waits for a ticket's reporter does not count. Evidence: `web/src/features/chat/chatDisplay.ts:46`, `web/src/features/chat/ConversationNav.tsx:62`, `web/src/App.tsx:170`, `internal/server/chat_tasks.go:69`.

[live] The collapsed nav has two buttons. **Conversations** goes to the panes that the Chat page had last, or to the last active chat when it had none, or to a new chat without either. **New chat** follows the rule of its row. The collapsed nav has no list, so the browser does not read the Claude sessions for it. Evidence: `web/src/features/chat/ConversationNav.tsx:57`, `web/src/features/chat/ConversationNav.tsx:60`, `web/src/features/chat/ConversationNav.tsx:64`, `web/src/App.tsx:77`.

[live] **New** is the one solid button of the left nav, in the theme's accent colour. A screen reader reads it as **New chat**. Evidence: `web/src/features/chat/ConversationNav.tsx:91`, `web/src/features/chat/chat-nav.css:73`.

[live] The board marks a card whose request came from a chat, and an item's Agents tab names the chat that created it. Both open that chat as a row does: in the pane in focus, beside the other panes that the page had. Evidence: `web/src/features/workstream/PlanCard.tsx:106`, `web/src/features/item-workspace/TaskChatRow.tsx:11`, `web/src/App.tsx:75`, `web/src/App.tsx:297`, `web/src/App.tsx:300`.

## Claude Sessions
<!-- chunkId: workspace-chat-claude-sessions -->
<!-- keywords: claude desktop, terminal conversation, working, open, last 14 days -->

[live] A **Claude session** is a Claude Code conversation that Kode Stream did not start: the person had it in a terminal or in Claude Desktop. Kode Stream lists it with the chats, shows it and continues it. Kode Stream reads it from Claude Code's own files at each request and stores nothing about it. Evidence: `internal/chat/claude_sessions.go:26`, `internal/ai/claude_sessions.go:36`.

[live] The list holds the conversations of every folder whose files changed in the last 14 days. It takes the files changed last first and stops at 50 sessions, and it shows them last active first. The age of a row is the time of the last message, so it can be more than 14 days. The page **All conversations** names both limits in a line under its table. The list leaves out what is not the person's own. Evidence: `internal/ai/claude_transcripts.go:25`, `internal/ai/claude_transcripts.go:26`, `internal/ai/claude_sessions.go:123`, `internal/ai/claude_sessions.go:145`, `internal/ai/claude_sessions.go:83`, `internal/ai/claude_transcript_scan.go:50`, `web/src/pages/ConversationsPage.tsx:109`.

- The chats of Kode Stream, by their directory and by the transcripts that the store names, and the harness's runs, by the directory they work in. Evidence: `internal/server/chat.go:103`, `internal/ai/claude_sessions.go:139`.
- Every conversation that Kode Stream started or resumed in a terminal, by its session record. Evidence: `internal/ai/claude_sessions.go:152`.
- A conversation that a tool ran headless, and one without a message. Evidence: `internal/ai/claude_sessions.go:157`.
- A session that the person archived in Claude Desktop. Claude Desktop shows it no more, and neither does the list. Evidence: `internal/ai/claude_sessions.go:152`, `internal/ai/claude_desktop.go:20`.
- A conversation that a session of Claude Desktop left, as when the person rewound the session. The session goes on in a copy, Claude Desktop shows it once, and the list shows that copy alone. A conversation that another session holds now stays. Evidence: `internal/ai/claude_desktop.go:23`, `internal/ai/claude_desktop.go:101`, `internal/ai/claude_sessions.go:152`.

[live] A session has a **source**: **Desktop** when Claude Desktop ran it, and **CLI** otherwise. Evidence: `internal/server/chat.go:78`.

[live] A session of Claude Desktop can have a **parent**: the session that started it. Kode Stream reads this from Claude Desktop's own records of its sessions. Those records have no document, so a record or a field that is missing gives no parent and hides no session. Only the nesting, the archived sessions and the conversations that a session left depend on them. A session of a terminal has no parent. Evidence: `internal/ai/claude_desktop.go:79`, `internal/ai/claude_desktop.go:160`.

[live] A session that a process holds has a **state**: **Working** in the middle of a turn, and **Open** while it waits for the person. A session that does not run has none. The state is a hint. It comes from Claude Code's registry of live processes, which has no document, so nothing but the mark depends on it. Evidence: `internal/ai/claude_registry.go:18`, `internal/ai/claude_registry.go:46`.

## Reading A Claude Session
<!-- chunkId: workspace-chat-read-session -->
<!-- keywords: no workspace, nested sessions, read only, no composer, source mark -->

[live] A Claude session is a row of the left nav's list and of **All conversations**. Its workspace is the one whose path is the session's directory. On that page a session of any other folder is under **No workspace**, and a session under the one that started it is in that one's group. Evidence: `web/src/features/chat/conversations.ts:63`, `internal/chat/claude_sessions.go:68`, `web/src/features/chat/claudeSessionTree.ts:25`, `web/src/features/chat/claudeSessionTree.ts:36`.

[live] On **All conversations**, a session that another listed session started stands under that session, one step further in, as Claude Desktop shows its own sessions. They are folded at first. The session above has a mark with their number that unfolds them, and it takes the place of the newest session under it. While a filter is on, every session that the filter finds is in sight. A session whose parent is not in the list stands alone. Evidence: `web/src/pages/ConversationsPage.tsx:59`, `web/src/pages/ConversationsPage.tsx:67`, `web/src/features/chat/claudeSessionTree.ts:15`.

[live] A session opens in a pane of the Chat page, read only, with the timeline of a chat: the messages, the answers and one line per tool call. In place of the composer, one line has the source, the directory, the number of messages and **Continue here**. The address of a page with that session alone is `/chat/claude/<id>`. Evidence: `web/src/app/router.ts:73`, `web/src/features/chat/SessionPane.tsx:57`, `web/src/features/chat/useClaudeSession.ts:99`.

[live] While the session runs, the pane reads the newest turns again every 3 seconds, and stops while its window is hidden. A session that the list does not hold shows "This session is not in the list.", and names the reasons: Claude Code removed it, Claude Desktop shows it no more, it is older than the sessions listed, or the link is wrong. Evidence: `web/src/features/chat/useClaudeSession.ts:66`, `web/src/features/chat/useClaudeSession.ts:70`, `web/src/features/chat/SessionPane.tsx:48`.

## Continue Makes A Fork
<!-- chunkId: workspace-chat-continue -->
<!-- keywords: continue here, fork-session, origin, own cost, unchanged session -->

[live] **Continue here** creates a chat with the session's title and, when the session's directory is a local workspace, the link to it. The chat takes the session's place in the pane, and Back shows the session again. The button alone calls no model. The chat's first turn forks the session: a new conversation starts with the whole history, and the session stays as it was. Evidence: `web/src/features/chat/chatPanes.ts:122`, `internal/chat/claude_sessions.go:84`, `internal/chat/turn.go:201`, `internal/chat/adapters/claudecode/claudecode.go:98`.

- A fork works while the session runs, also in the middle of its turn. It holds what the transcript held then. Evidence: `scripts/chat-engine-facts.sh:642`.
- The fork has the rights of a chat, whatever the session was allowed. It starts at **Read only**, unless the call that creates it names another level. Evidence: `internal/chat/level.go:50`, `internal/chat/adapters/claudecode/claudecode.go:68`.
- Each **Continue** is a new chat, so one session can be continued more than once. The session's app does not see the chat's turns. Evidence: `internal/chat/claude_sessions.go:84`.
- Before its first message, the chat shows the history from the Claude session. After it, the chat's own transcript holds that history. Evidence: `web/src/features/chat/useConversation.ts:52`, `web/src/features/chat/useConversation.ts:91`.
- The menu of the chat's title has **Open its Claude session**, with the source. It opens the session in the pane in focus. Evidence: `web/src/features/chat/ChatHeader.tsx:57`, `web/src/pages/ChatPage.tsx:76`.
- A first turn that Claude Code refuses fails with its words, and the next message tries the fork again. Claude Code refuses, for example, while two project folders hold a file with the session's id. Evidence: `internal/chat/origin_test.go:91`, `scripts/chat-engine-facts.sh:657`.
- The chat's transcript is a second place for the session's text, with what the session's tools printed. Deleting the chat removes that copy, and the session keeps its own. Evidence: `scripts/chat-engine-facts.sh:633`, `internal/chat/service.go:251`.

[live] A chat never resumes a Claude session without a fork, never copies its transcript and never sends a message to its process. A second process on a held session loses its turn, and a copy of the transcript makes the session's id impossible to resume from another directory. Evidence: `internal/chat/adapters/claudecode/claudecode_test.go:75`, `scripts/chat-engine-facts.sh:649`, `scripts/chat-engine-facts.sh:657`.

[live] The chat books only the cost of its own turns. The first cost that Claude Code states for a fork also holds the session's, and the chat leaves that part out. Evidence: `internal/chat/turn.go:253`.

[live] The first turn of a fork writes the session's whole history to the prompt cache once, at the price of new text, because a chat's system prompt is not the session's. The turns after it read the history from there. So the session's pane shows the number of messages beside **Continue here**. Evidence: `internal/chat/adapters/claudecode/claudecode.go:84`, `scripts/chat-engine-facts.sh:710`, `web/src/features/chat/SessionPane.tsx:60`.

## What The Store Keeps
<!-- chunkId: workspace-chat-store -->
<!-- keywords: chats table, chat events, title, transcript, delete -->

[live] The store keeps a chat's title, link, state, the path of its transcript, and what it used. It also keeps when a link changed and which tasks the chat created or the person started from it, the chat's level, what the person allowed for the whole chat, and the checkout its conversation runs in. The title is the only text of a conversation in the store. The chat's notes are in the store too: they are the person's own text, not the conversation's. A chat that continues a Claude session also keeps that session's id and source, as its **origin**. Evidence: `internal/storage/storage_migrations.go:285`, `internal/storage/storage_migrations.go:301`, `internal/storage/storage_migrations.go:295`.

[live] The messages and the answers live in one place: Claude Code's own transcript file. Kode Stream reads the page's text from there. When that file is gone, the chat says so, and a new message starts a new conversation. Evidence: `internal/chat/service.go:219`, `internal/chat/service.go:212`, `internal/chat/turn.go:96`.

[live] A chat sums the cost and the tokens of its turns. That cost is no part of the harness's daily budget, which sums the billed cost of agent runs. Evidence: `internal/chat/turn.go:246`, `internal/harness/credentials.go:166`.

[live] Deleting a chat removes its transcript, its directory and its rows. The requests it created stay on the board. Evidence: `internal/chat/service.go:251`, `web/src/features/chat/ChatHeader.tsx:66`.

## Where Chat Is Off
<!-- chunkId: workspace-chat-off -->
<!-- keywords: capability, ks_disable, sign-in, harness off -->

[live] Chat needs the capability `chat`. A server with sign-in never has it, and `KS_DISABLE=chat` turns it off elsewhere. The left nav then has no list, and `/chat` and `/chat/all` say that chat is off. Evidence: `internal/system/runtime_config.go:58`, `web/src/App.tsx:307`.

[live] With `KS_DISABLE=ai`, every chat is **Read only**. Evidence: `internal/server/server.go:169`, `internal/chat/level.go:133`.

[live] With `KS_DISABLE=harness`, a chat creates no request and has no Run headless bar. When only the harness's own switch is off, the bar stays and says so. Evidence: `internal/server/server.go:151`, `web/src/features/chat/useChatView.ts:60`, `web/src/features/workstream/headlessStart.ts:12`.

## Not supported
<!-- chunkId: workspace-chat-not-supported -->
<!-- keywords: codex, opencode, edit, terminal, web -->

[live] A chat runs on Claude Code only, not on Codex or OpenCode. Its agent has no terminal and no web tool, and it takes no file upload and no image. It starts no task and decides no gate. The search finds titles, never what a chat said. A chat has one owner and is not shared. Agent Space lists no chat without a card. Evidence: `internal/server/chat.go:28`, `internal/chat/adapters/claudecode/claudecode.go:25`, `internal/chat/ports.go:12`, `web/src/features/chat/conversations.ts:104`.

[live] A pane of the Chat page has no width of its own, and a person cannot drag the panes into another order. Evidence: `web/src/features/chat/chatPanes.ts:23`.

[live] A chat has four levels, `read`, `ask`, `edit` and `plan`, and the server refuses any other. No chat runs with `bypassPermissions`. Evidence: `internal/chat/level.go:15`, `internal/chat/level_test.go:70`.

[live] The Claude sessions hold no session of Codex or OpenCode, and no conversation of Claude Desktop's Chat tab, which is in no file of Claude Code. A person cannot write in a Claude session, rename it, archive it or delete it from the Chat page. The page shows no thinking and no tool result. Evidence: `internal/ai/claude_sessions.go:114`, `internal/server/api/gin_routes.go:425`, `web/src/features/chat/useClaudeSession.ts:99`.

[live] A fork made in the middle of a session's turn shows the session's running tool call as finished. The history holds a tool call without its result, and the page marks a call as running only in the chat's own answer. Evidence: `internal/ai/claude_transcript_activity.go:116`, `web/src/features/ai-session/TranscriptTurns.tsx:179`.

## Known conflicts
<!-- chunkId: workspace-chat-known-conflicts -->
<!-- keywords: chat directory, linked chat, auto start, delete request, needs workspace -->

- "A chat needs a workspace." It starts without one, and it can stay without one.
- "A chat can read every workspace on the board." It reads no hosted one.
- "A linked chat works in the workspace." A chat that was always **Read only** works in its own directory and reads the workspace as an added one. Above **Read only** it works in the checkout.
- "A chat never edits." It edits at **Ask before edits** and **Edit**, which a person chooses.
- "`autoStart` starts a chat's request." It does not. A person starts every request that a chat created.
- "The level holds in **Open in terminal** too." It does not. The terminal asks by the person's own settings.
- "Deleting a chat deletes its requests." They stay, with their runs.
- "**Continue here** in the pane of a Claude session goes on in the session itself." It makes a fork. The session does not get the chat's turns.
- "**Continue here** on a card forks too." It does not. It runs `claude --resume <id>` in an embedded terminal, so the conversation goes on in place. When another process still holds the session, one of the two can lose a turn. See [[workspace-card-agent-sessions]]. Evidence: `internal/ai/ai_embedded_service.go:198`, `scripts/chat-engine-facts.sh:649`.
- "A fork reads the session's prompt cache." It does only without a chat's brief. The first turn of a chat's fork writes the history again. Evidence: `internal/chat/adapters/claudecode/claudecode.go:84`.
- "A started request waits behind one run." A workspace holds several runs at once, three by default. The card reads **After**, the key of the oldest run ahead and **+N**. Checked on 2027-01-01. Evidence: `web/src/features/chat/TaskCard.tsx:75`.
- "Escape always closes the find field." Escape first clears the field's words. Escape on an empty field closes it. Checked on 2027-01-01. Evidence: `web/src/features/chat/FindField.tsx:18`.
- "A session without a state does not run." It may run. A registry entry that Kode Stream cannot match to a live process shows no state. Evidence: `internal/ai/claude_registry.go:58`.

## Related pages

See [[workspace-chat-reference]], [[workspace-agent-sessions]], [[workspace-card-agent-sessions]] and [[platform-harness]].
