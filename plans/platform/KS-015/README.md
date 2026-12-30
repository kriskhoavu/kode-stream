# KS-015: One list of conversations, several on the page

## Overview

The left nav shows one list of conversations, ordered by what needs the person. A chat that Kode Stream started and a
Claude session from Claude Desktop or the CLI stand in that list together, and a mark says where each one started.
Everything older is on a page of its own, **All conversations**. The Chat page shows up to three conversations side
by side.

```text
today                                               after KS-015
left nav   Chats, by workspace               ──▶    left nav   Conversations: Needs you, Working, Recent
           Claude sessions, by workspace                       one scope switch: <workspace> | Workspaces
           (43 sessions under 1 chat)                          All conversations ──▶ its own page

Chat page  one chat, or one Claude session   ──▶    Chat page  up to three panes, each a chat or a session
```

The mockup is `prototypes/ks-chat-nav.html` in the workspace root, outside this repository. This plan builds on
KS-014.

## Motivating Gap

- The left nav draws two sections with one pattern. **Chats** groups by workspace
  (`web/src/features/chat/ChatHistory.tsx:69`), and **Claude sessions** under it groups by workspace again
  (`web/src/features/chat/claudeSessionTree.ts:47`). Both draw `HistoryGroup` and the same row
  (`ChatHistory.tsx:83`, `web/src/features/chat/ClaudeSessionsSection.tsx:53`). A person cannot see where one section
  ends.
- The split is by who started the conversation, which a person rarely asks. What the person asks is which
  conversation waits and which one works. A chat's row answers that (`ChatHistory.tsx:91`). A Claude session's state
  is a word in its second line (`ClaudeSessionsSection.tsx:36`).
- The nav is an archive. It lists every chat and every Claude session of the last 14 days
  (`internal/ai/claude_transcripts.go:25`), so the sessions push the chats out of sight. The section is folded at
  first for that reason (`web/src/features/chat/useClaudeSessions.ts:20`), which hides a session that works now.
- The list of sessions is read once while the section is folded (`useClaudeSessions.ts:22`), so its states are stale.
- The page shows one conversation. The route holds one chat id or one session id (`web/src/app/router.ts:15`,
  `:17`), and a second conversation means leaving the first. The session window shows a chat over another page, but
  it is one window with tabs, so it shows one chat at a time too.
- The chat's title, workspace and actions are in the top bar (`web/src/App.tsx:169`), where they take the workspace
  menu's place. One top bar cannot name three conversations.

## Decisions

### A conversation is one thing in the interface

The interface says **conversation** for a chat and for a Claude session. The browser builds one list from the two
lists the server already answers (`GET /api/chat/sessions`, `GET /api/chat/claude-sessions`). The server, its routes
and the store do not change, and Kode Stream still stores nothing about a Claude session.

A conversation has an **origin**: Kode Stream, Claude Desktop or Claude CLI. The origin is a small mark at the start
of a row and of a pane's header, with the name as its accessible label. A chat that continues a Claude session is a
Kode Stream conversation.

In a URL and in the page's state, a conversation's key is the chat's id, or `claude:<session id>`.

### The nav is ordered by attention and is short

The section is named **Conversations**. It holds three bands, and a band without rows is not drawn.

| Band          | Holds                                                                                     |
|---------------|-------------------------------------------------------------------------------------------|
| **Needs you** | A chat that asks a question, or whose task waits at a gate (`chatDisplay.ts:42`).         |
| **Working**   | A chat whose turn or task works (`chatDisplay.ts:32`), and a Claude session in `working`. |
| **Recent**    | The conversations of the last 14 days that are in neither band above, 14 at most.         |

- A row shows the origin mark, the title, and the age or the state mark. A chat's second line is what it shows today
  (`chatDisplay.ts:53`). A Claude session has one line, and its directory is in the row's tooltip.
- A Claude session that a process holds without working (`open`) shows a hollow mark, in **Recent**.
- **Recent** leaves out a Claude session that another listed session started. That session is under its parent on
  the page **All conversations**. **Working** lists it.
- A conversation that has a pane on the open Chat page is always in the list, also when it is older than the six.
- The collapsed nav keeps its two buttons (`ChatHistory.tsx:32`).

### One scope switch

A switch above the list has two values: the name of the workspace that the top bar's menu selects, and **Workspaces**.
The first value lists the conversations of that workspace. **Workspaces** lists all of them, also the ones outside
every workspace. The browser keeps the choice, and **Workspaces** is the value without a choice. With no workspace
selected, or with words in the find field, the switch is not drawn. **Needs you** holds every conversation that waits
on the person, whatever the scope.

On the Chat page the top bar shows the workspace menu, as on every other page. The chat's own workspace is in its
pane's header.

### The find field looks at every conversation

A find button in the section's head opens the field in place of the section's name, and the field closes when the
person leaves it empty. The field filters the titles of every conversation, not only the rows that the nav shows.
It lists the first eight matches as rows, and the line at the foot of the section opens **All conversations** with
the same words. The field has no shortcut, because Global Search owns `⌘K`
(`web/src/features/search/hooks.ts:10`).

### All conversations is a page

`/chat/all` is a page with every conversation, grouped by workspace, with **No workspace** last. That last group
holds the chats without a workspace and the sessions in other folders. A Claude session that another one started
stands under it, folded, as the nav's tree draws it today.

- Columns: the conversation, where it started, its state, its size and its last activity.
- Filters: the title, the origin (All, Kode Stream, Desktop, CLI) and the state (Any state, Live, Needs you).
  **Live** is a conversation that works or that a process holds.
- The page says that a Claude session whose file did not change in the last 14 days is not listed. The server also
  stops at 50 sessions (`internal/ai/claude_transcripts.go:26`).
- The nav's line **All conversations** opens the page and shows the count.

### The Chat page holds up to three panes

A **pane** is one conversation on the Chat page: a chat with its composer, a Claude session read only, or a new chat.

- **Open** is a click on a row. It puts the conversation in the pane in focus, in place of what that pane shows.
- **Open beside** is the split icon at the end of a row, or a click with `⌘` or `Ctrl`. It adds a pane at the right
  and gives it the focus.
- A conversation that is on the page already is never opened a second time. Both actions give its pane the focus,
  and its row has no split icon.
- The page holds as many panes as fit at 380 pixels each (`web/src/features/chat/useChatStreamWidth.ts:9`), and three
  at most. A page with room for one pane offers nothing beside: no row has the split icon, and such a click opens as a
  click does. When a wider page is full, the split icon is off and says "No room for another pane. Close one first." A
  click with `⌘` then changes nothing and shows the same line.
- While the pointer is on a row, the page shows what a click changes: the pane it replaces, the pane it gives the
  focus to, or the edge where a pane is added.
- **New** opens a new chat in the pane in focus, and beside it with `⌘` or `Ctrl`. A page holds one new chat.
- A pane's header has a close button when the page has more than one pane. To close a pane stops nothing.

The **focus** is the pane that the person last clicked or typed in. A header has no fill and no line on top. With more
than one pane, a header starts with the number of its pane, filled for the pane in focus and hollow for the others, and a
row of the nav shows the number of the pane that holds its conversation.

### A pane has its own header

The header holds the origin mark, the title, and for a chat the workspace chip with its level and the menu with
**Rename** and **Delete**. These leave the top bar (`web/src/features/chat/ChatHeader.tsx:19`). A session's header
holds what `ClaudeSessionHeader` shows today.

A session's pane keeps today's line with its directory and size (`web/src/features/chat/SessionPane.tsx:57`). Its
button is named **Continue here**. It creates a chat in that pane, and the chat's first message makes the fork, as
today. The conversation of a card has a button with the same name, which goes on in the session itself in a terminal
(`internal/ai/ai_embedded_service.go:198`). This plan does not change that one.

### The URL holds the panes

```text
/chat                                  one pane, a new chat
/chat/<chat id>                        one pane
/chat/claude/<session id>              one pane, a Claude session
/chat/<chat id>?beside=<key>,<key>     more panes, left to right
/chat/all?q=<words>                    the page All conversations
```

Every link of today opens what it opens today. A key in `beside` is a chat's id, `claude:<session id>` or `new`. The
router answers one route for the Chat page with its list of panes, and the route name `claude-session` goes. The
focus is not in the URL: a loaded page gives it to the first pane.

A key that names nothing draws the pane's own "does not exist" message, as the page does today
(`web/src/features/chat/ChatPane.tsx:87`).

### When the panes do not fit

A narrow window, or a page with less room than its panes need, draws as many panes as fit, the pane in focus among
them. A strip above them lists every pane as a tab, and a tab gives its pane the focus.

### The Agent Stream panel follows the pane in focus

With one pane, the panel stands beside the conversation as today. With more than one, it covers the pane in focus and
opens only when the person asks, as on a narrow window (`web/src/features/chat/chat.css:537`).

### One conversation, one place

A chat is drawn in a pane or in the session window, never in both. The window's store learns every chat that a pane
shows, where it learns one today (`web/src/features/ai-session/terminalSessions.ts:101`). A request to show such a
chat in the window gives its pane the focus.

### The page holds one stream of the harness

Everything on the page that follows the harness reads one stream: each pane, the session window and a run's view
(`web/src/features/harness/useHarnessEvents.ts:30`). The first reader opens it, and it closes when nothing on the page
reads it. They read one snapshot too (`web/src/features/harness/useHarness.ts:66`). A browser gives one host six connections over HTTP/1.1, and an open stream holds one of them. With a harness
stream for each chat, three panes and the window would hold eight, and no other request would get an answer.

### The list of Claude sessions is read while someone sees it

The list is read while the nav is on the screen and not collapsed, while a pane shows a Claude session, and while the
page **All conversations** is open. The interval is the idle one of the chats, 15 seconds
(`web/src/features/chat/useChats.ts:10`).

## Non-Goals

- A change to a route of the server, to the store or to what Kode Stream keeps about a Claude session.
- A Claude session that takes a message in place on the Chat page. **Continue here** in a pane leads to a fork, as
  today.
- More than three panes, a pane with a width of its own, and panes that a person drags to a new order.
- A search of the text of the messages. The find field reads titles.
- A new chat that takes the selected workspace by itself.
- A change to the session window other than the rule of one place.
- Claude sessions whose file did not change in the last 14 days, and more than 50 of them.

## Risks

- **The page can hold five event streams.** Each chat in a pane holds one (`web/src/features/chat/useConversation.ts:96`),
  the chat of the session window holds one, and the harness holds one. A browser gives one host six connections over
  HTTP/1.1, so one is left for every other request. Two browser tabs of Kode Stream share the six and can reach them
  together. That holds without panes too: two chats and the harness's stream in each tab are enough.
- **The list of Claude sessions is read more often.** Each read scans the transcript folders and asks the process
  table (`internal/ai/claude_sessions.go:58`). P1 measures one read on the owner's machine.
- **The top bar changes on the Chat page.** A person who looks there for the chat's title finds the workspace menu.
  The pane's header is directly under it.
- **Two counts can differ.** The nav counts the chats and the listed sessions: at most 50, whose files changed in the
  last 14 days. The page names both limits.

## Glossary

- **Conversation**: a chat or a Claude session, in the interface. In code and in the wiki, a chat and a Claude
  session keep their names.
- **Origin**: where a conversation started: Kode Stream, Claude Desktop or Claude CLI.
- **Band**: a part of the nav's list: **Needs you**, **Working** or **Recent**.
- **Pane**: one conversation on the Chat page.
- **Focus**: the pane that a click on a row changes.
- **Open**, **Open beside**: the two ways a row puts its conversation on the page.

## Documents

- `implementation-plan.md`: the phases, their deliverables and the stop points.
- `wiki/domains/workspace/concepts/chat.md` and `reference/chat-reference.md`: **The Panes Of The Page**, **The
  List Of Conversations**, **Claude Sessions**, **Reading A Claude Session** and **Addresses Of The Page**.
- `wiki/domains/workspace/concepts/ai-session-launch.md`: the rule of one place.
- `wiki/e2e-testing/workspace/conversations-and-panes.md`: the runbook.
