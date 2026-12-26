# Implementation Plan: KS-015 - One list of conversations, several on the page

## Overview

Three phases, one commit each, prefix `KS-015:`. Every phase passes `make verify`, keeps the application usable at its
end and leaves no second way to do what it replaces. A phase that changes a rule the wiki states changes the page in
the same commit. The first commit sets `plan.yaml` to `in-progress`.

Every change is in `web/` and `wiki/`. No phase changes a route of the server or the store, and no phase calls a
model. KS-015 needs the Chat page and the session window of KS-014.

## Execution Flow

```text
P1 one list ──▶ P2 panes ──▶ P3 wiki and runbook
```

The phases run one after the other. P2 changes the rows that P1 draws.

## Phases Summary

| Phase | Name             | Changes         | Status  | Verification                  |
|-------|------------------|-----------------|---------|-------------------------------|
| P1    | One list         | web, wiki       | Done    | `make verify`, a browser pass |
| P2    | Panes            | web, wiki       | Done    | `make verify`, a browser pass |
| P3    | Wiki and runbook | wiki, `plans/`  | Done    | `make verify`                 |

## Terminology Lock

- **Conversation**, **origin**, **band**, **pane**, **focus**, **Open**, **Open beside**: as the README's glossary
  defines them.
- The section of the nav is **Conversations**. The page is **All conversations**. Never "history", "library" or
  "archive" in the interface.
- The three bands: **Needs you**, **Working**, **Recent**. The scope's second value is **Everywhere**.
- The origins in the interface: **Kode Stream**, **Claude Desktop**, **Claude CLI**. In code: `ks`, `desktop`, `cli`.
- A pane is never a "tab", a "split" or a "column". The strip of a page without room has **tabs**, and each tab names
  a pane.
- In code a chat stays `Chat` and a Claude session stays `ClaudeSession`. `Conversation` is the browser's type for a
  row of either.
- A session's button is **Continue here**. The full page says "No room for another pane. Close one first."

---

## Phase P1 — One list

The nav shows the one list, and **All conversations** is a page. A click on a row opens what it opens today, in the
one conversation that the page shows.

### Deliverables

- [x] Measure one read of `GET /api/chat/claude-sessions` on the owner's machine, five times. See the stop point.
- [x] `web/src/features/chat/conversations.ts`: the type `Conversation`, its key (`<chat id>` or
      `claude:<session id>`), and three pure functions. One builds the list from the chats and the Claude sessions.
      One answers the three bands for a scope and for the conversations on the page. One answers the matches of the
      find field. The rules are the README's, and each has a test.
- [x] `OriginMark`: the mark of an origin, with its name as the accessible label.
- [x] The nav: `ChatHistory.tsx` becomes `ConversationNav.tsx` and draws the head with **New chat**, the find field,
      the scope switch, the bands and the line **All conversations** with its count. `ClaudeSessionsSection.tsx` and
      `HistoryGroup` go. `Match` and `useMinute` stay.
- [x] The scope switch reads the selected workspace, which the nav receives already
      (`web/src/app/AppNavigation.tsx:41`), and keeps its value with `writePreference`.
- [x] `useClaudeSessions`: `open` and `setOpen` go. The list is read while the nav is on the screen, or while a page
      that shows a Claude session or **All conversations** is open (`useClaudeSessions.ts:20`).
- [x] The route `conversations` for `/chat/all`, with `q`. The router tests `all` before it reads a chat's id, as it
      tests `claude` (`web/src/app/router.ts:73`).
- [x] `web/src/pages/ConversationsPage.tsx`, loaded when asked for: the groups, the columns, the three filters and
      the line about 14 days. `claudeSessionTree.ts` draws a session under the one that started it, and its last
      group is named **No workspace**.
- [x] `chat-nav.css`: the rules of the two sections go, and the rules of the list and the page use tokens only. The
      mark of a working conversation does not move under `prefers-reduced-motion`.
- [x] Tests: `ChatHistory.test.tsx` is rewritten for the bands, the scope and the find field.
      `ClaudeSessionsSection.test.tsx` goes, and its cases for the tree move to the page's test.
- [x] Wiki, in the same commit: **The Chat History** and **Claude Sessions** in `chat.md`, and their rows in
      `chat-reference.md`.

### Stop Point

If the median read of the list takes more than 200 ms, stop and report the number. The list is then read every
15 seconds only while a conversation of it is on the page, and the owner decides the rest.

### Verification

`make verify`. In a browser on the owner's data, with no new turn: the nav shows the bands, both scope values and the
find field's matches. **All conversations** shows every chat and every session of 14 days, and each filter works. A
row opens its conversation. The collapsed nav and the narrow window's drawer show what they show today.

---

## Phase P2 — Panes

The Chat page holds up to three panes, and the URL holds them.

### Deliverables

- [x] Count the long-lived connections that one chat's pane, the session window with one chat and one open run hold.
      See the stop point.
- [x] The router: one route `chat` with its list of panes, for every URL form of the README. The route name
      `claude-session` goes. Its 5 uses and the 11 uses of `chat` take a helper that builds the route. A test covers
      each URL form in both directions.
- [x] `web/src/features/chat/chatPanes.ts`: the page's panes and its focus, from the route. It answers **Open**,
      **Open beside**, **Close**, how many panes fit and what a click on a conversation changes. The nav and
      **All conversations** call it, so the rules are in one place.
- [x] `ChatPage.tsx` draws the panes. Today's body becomes `ChatPane`, and the body of `ClaudeSessionPage.tsx`
      becomes `SessionPane`. Only the pane in focus takes the keyboard focus when the page loads.
- [x] `PaneHeader`: the origin mark, the title, the close button, and for a chat the workspace chip, the level and the
      menu of `ChatHeader.tsx`. The top bar shows the workspace menu on the Chat page (`web/src/App.tsx:154`).
- [x] A row of the nav and of **All conversations**: the split icon, a click with `⌘` or `Ctrl`, the pane's number,
      and the icon's off state with its reason.
- [x] The page shows what a click changes while the pointer is on a row. Nothing moves.
- [x] **New chat** with `⌘` or `Ctrl` opens beside. A page holds one pane with the key `new`, and the pane takes the
      chat's id with its first message.
- [x] **Continue here** puts the new chat in the session's pane. To delete a chat closes its pane, or leaves a new
      chat when it was the only pane.
- [x] The strip of tabs for a page whose panes do not fit.
- [x] The Agent Stream panel covers the pane in focus when the page has more than one pane.
- [x] `setChatPlace` takes every chat that a pane shows (`web/src/features/ai-session/terminalSessions.ts:101`,
      `web/src/features/ai-session/SessionWindow.tsx:47`). `showChatWindow` gives such a chat's pane the focus.
- [x] Tests: the panes' rules, the header, the place rule of the window, and the Chat page with one, two and three
      panes.
- [x] Wiki, in the same commit: **Reading A Claude Session**, **In The Session Window** and a new section for the
      panes in `chat.md`, and the rule of one place in `ai-session-launch.md`.

### Stop Point

If three panes, the window and a run can hold six connections to the server, stop and report. The owner decides
between two panes, or one stream for the page.

### Verification

`make verify`. In a browser on the owner's data, with no new turn: open two and three conversations, with the icon
and with `⌘`. Check the pointer's preview, the full page's reason, the close button and a reload. Make the window
narrow and use the tabs. Show a chat in the session window, then open it in a pane: it is drawn once.

---

## Phase P3 — Wiki and runbook

### Deliverables

- [x] Reconcile `chat.md`, `chat-reference.md` and `ai-session-launch.md` with the code, with evidence at
      `file:line`.
- [x] A runbook under `wiki/e2e-testing/workspace/` for the list, the page and the panes, linked from the e2e README
      and the index.
- [x] `plan.yaml`: `wiki_enriched` and `e2e-runbook` are true, and every phase is marked done.

## Stop Points

1. P1: the list of Claude sessions is slow to read.
2. P2: the panes can hold the browser's connections.
3. Any phase: a rule of the README that the code cannot keep. Report it, and change the README in the phase's commit
   only with the owner's yes.
