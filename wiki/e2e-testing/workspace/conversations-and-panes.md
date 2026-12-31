---
slug: e2e-testing-workspace-conversations-panes
title: Find Conversations And Read Them Side By Side
pageType: HOW_TO
topics: conversations, claude sessions, panes, session window, reduced motion
summary: Browser journey for the list of conversations in the left nav, the page All conversations, up to three panes on the Chat page, Continue here, a docked session window beside the panes, the waiting count and reduced motion.
sourceRef: |
  KS-015 (plan retired) | The nav is ordered by attention and is short
  KS-015 (plan retired) | One scope switch
  KS-015 (plan retired) | All conversations is a page
  KS-015 (plan retired) | The Chat page holds up to three panes
  KS-015 (plan retired) | When the panes do not fit
  KS-015 (plan retired) | One conversation, one place
lastVerified: never
---

## Goal And Preconditions
<!-- chunkId: e2e-testing-workspace-conversations-panes-goal -->
<!-- keywords: disposable workspace, claude session, card chat, model cost, fixtures -->

[open] Can the current build complete this journey? It has not run against a supplied runtime.

This journey checks [[workspace-chat]], the addresses of [[workspace-chat-reference]], and the rule of one place of [[workspace-ai-session-launch]]. It needs a non-production server that nobody signs in to, with the capabilities `ai`, `chat`, `git` and `harness` on. Follow the [[e2e-testing-index]] execution policy.

Supply at run time:

- a base URL and a browser window that can be 1,600 px wide
- the left nav open at its usual width of 272 px, and the session window without a kept size, as in a fresh browser context
- two registered local workspaces, **W1** and **W2**, with the harness on for W1. W1 is a clean, disposable Git checkout with a text file that a turn may change
- three chats with one short answer each: **A**, linked to W1 and started on a card of W1, **B**, linked to W2, and **C**, without a workspace
- a short Claude session **S** that no process holds, from a folder that is no workspace, written in the last 14 days
- a chat **O** outside W1 that was last active more than 14 days ago. A, B, C and S were active in the last 14 days
- when Claude Desktop runs on the server's machine, a session there that started another one

**Steps that call a model** have the mark **[model call]**, and each one costs money. Each chat that is not supplied costs one more. All other steps call no model. Ask the owner of the runtime before you start.

## The List In The Left Nav
<!-- chunkId: e2e-testing-workspace-conversations-panes-list -->
<!-- keywords: bands, recent, scope switch, find field, origin mark -->

1. Select W1 in the workspace menu and open **Workstream**. Assert the left nav has one section **Conversations**, and each row has the mark of its origin.
2. Assert **Recent** has 14 rows at most, last active first, with A, B, C and S among them and without O. Assert no band without a row shows.
3. Choose W1 in the scope switch. Assert **Recent** holds A, and neither B, C nor S. Reload the page. Assert W1 is still chosen. Choose **Workspaces**.
4. Choose the find button beside **Conversations**. Assert the field **Find a conversation** stands in place of the name. Type a part of S's title. Assert S shows, at most eight rows show, and the scope switch is not drawn.
5. Assert the line at the foot of the section reads **All conversations with** and the words, and its number is the number of matches.
6. Choose that line. Assert the address is `/chat/all?q=` with the words.

## The Page All Conversations
<!-- chunkId: e2e-testing-workspace-conversations-panes-all -->
<!-- keywords: filters, no workspace, nested session, 14 days, groups -->

1. Assert the field **Search titles** holds the words, and the count beside the title reads as the matches of the total. Assert the line under the table says that the page lists the 50 Claude sessions whose files changed last, in the last 14 days.
2. Empty the field. Assert the address is `/chat/all`, W1 and W2 each have a group, and **No workspace** is the last group with C and S.
3. Choose **CLI** or **Desktop**, as S's origin is. Assert only sessions of that origin show. Choose **All**.
4. Choose **Live**. Assert each row left is **Needs you**, **Working** or **Open**, or the page says "No conversation matches these filters." Choose **Any state**.
5. When a session started another one, assert the other one is folded under it. Choose the number beside the title. Assert the other one shows one step further in.
6. Click the row of A. Assert the Chat page opens with A alone, and its address is `/chat/` and A's id.

## Up To Three Panes
<!-- chunkId: e2e-testing-workspace-conversations-panes-open -->
<!-- keywords: open beside, preview, focus line, full page, close pane -->

1. Set the browser window to 1,600 px and open A alone. Assert its header has no **Close this pane**.
2. Point at B's row in the left nav and do not click. Assert the pane of A says "Opens here, in place of this one", and nothing moves.
3. Point at the split icon of B's row. Assert the right edge of the page says "Opens beside". Click the icon. Assert B stands at the right of A with a filled pane number in its header, and the address ends with `?beside=` and B's id.
4. Click S's row with ⌘ or Ctrl. Assert three panes show, S has the focus, and the three rows of the left nav have the numbers 1, 2 and 3 and no split icon.
5. Assert the pane of S has no composer, and its line has the source, the directory, the number of messages and **Continue here**.
6. Point at the split icon of C's row. Assert it is off and says "No room for another pane. Close one first." Click C's row with ⌘ or Ctrl. Assert no pane changes, and the left nav shows the same line.
7. Point at A's row. Assert the pane of A says "Already here". Click the row. Assert A gets the filled pane number, no pane is added, and the address stays.
8. Click in the text of B. Assert the filled pane number moves to B. Reload the page. Assert the same three panes show, and the first one has the focus.
9. In the browser's list of requests, assert one open stream `/api/chat/sessions/<id>/events` for A and one for B, one `/api/harness/events`, and none for S. The page reads the harness because A is on a card.
10. Choose **Close this pane** on S. Assert A and B stay, and S is still in the list. Go back in the browser. Assert S has its pane again.
11. Open **Workstream**, then click C's row. Assert the Chat page has three panes, and C is in the pane that had the focus. Go back twice. Assert the panes A, B and S show.

## The Widths And The Tabs
<!-- chunkId: e2e-testing-workspace-conversations-panes-widths -->
<!-- keywords: 380 px, narrow window, tab strip, breakpoints, drawer -->

A pane needs 380 px of the page. With the left nav at its usual width and no docked window, the address `/chat/<A>?beside=<B>,claude:<S>` draws:

| Left nav              | Three panes      | Two panes         | One pane          |
|-----------------------|------------------|-------------------|-------------------|
| Open, 272 px          | From 1,412 px    | 1,032 to 1,411 px | 1,021 to 1,031 px |
| Collapsed, 72 px      | From 1,212 px    | 1,021 to 1,211 px | Never             |
| A drawer, to 1,020 px | Never            | 760 to 1,020 px   | Under 760 px      |

The widths are those of the browser's viewport. After each change of the width, wait until the panes stand still.

1. Open the three panes at 1,412 px. Assert three panes and no strip of tabs.
2. Set 1,411 px. Assert two panes, and a strip above them with the tabs 1, 2 and 3.
3. Click the tab of a conversation that has no pane on the screen. Assert its pane shows with the focus, its tab is the current one, and the address did not change.
4. Set 1,031 px. Assert one pane, and it is the one in focus. Click each of the other tabs. Assert each one shows its conversation.
5. Set 1,020 px. Assert the left nav is a drawer behind the menu button, and two panes show. Set 759 px. Assert one pane.
6. At 759 px, open the menu and click the row of a conversation that has a tab. Assert the drawer closes and that conversation shows.
7. Set 1,212 px and choose **Collapse navigation**. Assert three panes. Choose **Expand navigation**. Assert two panes and the strip.
8. Set 402 px by 874 px and open a chat. Assert the page has no top bar, the header of the pane is one row with the menu button, and the composer is one row.
9. Open the menu from that button. Assert the drawer has the buttons Global search, Recent activity, the mode and Settings, and no row has a split icon. Close it. Assert the focus is on the menu button.

## Continue Here
<!-- chunkId: e2e-testing-workspace-conversations-panes-continue -->
<!-- keywords: fork, history, back, new chat, unchanged session -->

1. Set 1,600 px, open the three panes and choose **Continue here** in S. Assert a chat with S's title takes S's place, the menu of its title has **Open its Claude session** with S's source, and it shows S's messages. The button makes the chat and calls no model.
2. Assert the composer has the keyboard, the level is **Read only**, and the other two panes did not change.
3. Go back in the browser. Assert S has the pane again. Go forward.
4. Open the title's menu and choose **Open its Claude session**. Assert S opens in the pane in focus, in place of the chat. Go back.
5. **[model call]** Optional: send one short message in the new chat. Assert the answer knows S's history. Open S again. Assert S holds neither the message nor the answer. This first turn reads the whole session, so its price grows with S.

## A Docked Window Beside The Panes
<!-- chunkId: e2e-testing-workspace-conversations-panes-docked -->
<!-- keywords: session window, one place, less room, resize handle, open as the chat page -->

1. Set 1,600 px and open B and C side by side.
2. Open **Workstream**, the card of A and its **Agents** tab. Open **Earlier** and click A's row. Assert A shows in the session window. Choose **Dock the window on the right**.
3. Close the card's drawer and choose C's row in the left nav. Assert the window stays beside the page and covers none of it. Assert one pane and the strip of tabs show, because the window takes 576 px.
4. Drag the left edge of the window to the right until it stops at 420 px. Assert B and C show side by side.
5. Click A's row in the left nav. Assert A shows in the pane in focus, and the window closes because it has no other tab. Go back in the browser. Assert the window shows A again.
6. Choose **Open as the Chat page** in the window. Assert A shows in the pane in focus, and in no second place.
7. Open **Workstream**. Assert the window shows A again. Close A's tab in the window. Assert no confirmation shows.

## The Waiting Count
<!-- chunkId: e2e-testing-workspace-conversations-panes-waiting -->
<!-- keywords: needs you, hand, collapsed nav, menu button, deny -->

1. Set the browser to prefer reduced motion. Leave it so to the end of the journey.
2. Open A alone and choose the level **Ask before edits**.
3. **[model call]** Ask A for a change of one line in the text file of W1. While A works, assert its row is in **Working**, and its dot stands still. Wait for the question card.
4. Assert A's row moves to **Needs you**, with a hand and a line that names the file. Select W2 and choose it in the scope switch. Assert A is still in **Needs you**.
5. Choose **Collapse navigation**. Assert the nav has the buttons **Conversations** and **New chat**, and the first one has a hand and the number 1.
6. Open **Workstream** and choose the button **Conversations**. Assert the Chat page opens with A.
7. Set 1,020 px. Assert the menu button has the number 1. Set 1,600 px.
8. Choose **Deny** on the question card. Wait for the answer to end. Assert the number leaves the collapsed nav, and the file did not change. The rest of the answer belongs to the call of step 3.

## Reduced Motion
<!-- chunkId: e2e-testing-workspace-conversations-panes-motion -->
<!-- keywords: still dot, notes panel, fold arrow, preview, no slide -->

The setting of the last section is still on. Its step 3 checks the dot of a working chat.

1. Choose **Expand navigation** and **Workspaces**. Open C alone and choose **Notes** in its header. Assert the panel stands beside the conversation at once, and it does not slide in. Close it.
2. Open B beside C and choose **Notes** in the header of B. Assert the panel covers B and not C. Click in C. Assert the panel closes.
3. Point at the row of S. Assert the page still says what a click changes.
4. On **All conversations**, unfold a session that started another one, when there is one. Assert the arrow turns at once.

## Cleanup And Result
<!-- chunkId: e2e-testing-workspace-conversations-panes-cleanup -->
<!-- keywords: delete chat, last pane, evidence, result, restore -->

The journey makes one chat, and it changes no file while every question is denied. Claude session S stays as it was.

1. Open the chat that continues S, open the menu of its title and choose **Delete**. Assert its pane goes, or shows a new chat when it was the only one.
2. Delete the chats that you made for the journey. Assert S is still in the list.
3. Set the browser to its usual motion, and choose the scope and the width of the nav that were there before.

Record passed, failed, blocked and not-run sections with safe evidence references in the ticket-local result. Never record the text of a conversation or a title of a person's own session.

The journey does not cover a task that waits at a gate, a Claude session that works or is open, a paired remote browser, a server without chats, or a touch screen.
