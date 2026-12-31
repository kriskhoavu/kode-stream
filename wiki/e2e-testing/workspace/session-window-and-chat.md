---
slug: e2e-testing-workspace-session-window-chat
title: Work In The Session Window And In A Chat
pageType: HOW_TO
topics: session window, chat, questions, terminal, headless run
summary: Browser journey for one terminal in the session window, a chat on a card that asks before it edits, the same conversation in a terminal, and a headless run from a ready plan.
sourceRef: |
  KS-014 (plan retired) | One session, one window
  KS-014 (plan retired) | A chat is the interactive session
  KS-014 (plan retired) | Headless is started, never talked to
  KS-014 (plan retired) | A ready plan starts at the plan check
lastVerified: never
---

## Goal And Preconditions
<!-- chunkId: e2e-testing-workspace-session-window-chat-goal -->
<!-- keywords: disposable workspace, ready plan, claude code, harness, model cost -->

[open] Can the current build complete this journey? It has not run against a supplied runtime.

This journey checks [[workspace-ai-session-launch]], [[workspace-chat]], [[workspace-card-agent-sessions]] and the ready plan of [[platform-harness]]. It needs a non-production server that nobody signs in to, with the capabilities `terminal`, `ai`, `chat`, `git` and `harness` on. Follow the [[e2e-testing-index]] execution policy.

Supply at run time:

- a base URL and a browser window at least 1,280 px wide
- a disposable, registered Git workspace with a clean checkout, which no other session uses
- in it, a plan whose folder holds a complete `implementation-plan.md`, with one more file of that folder changed and not committed
- in it, a text file with three lines that a turn may change, a second text file, and a harmless script that writes one new file
- Claude Code, signed in on the server's machine, and the harness on for the workspace
- **Review before hand-off** on for the workspace, so that the run stops before a pull request

Every chat turn, terminal prompt and headless run calls a model and costs money. Ask the owner of the runtime before you start.

## One Terminal In One Window
<!-- chunkId: e2e-testing-workspace-session-window-chat-window -->
<!-- keywords: dock, minimize, reload, session row, one terminal -->

1. Open **Workstream**, open the plan's card and choose the **Agents** tab. Assert **New session** and **Run headless** show.
2. Choose **New session**, pick Claude Code and the embedded terminal, and start it. Wait for the session window. Assert the document stays in the drawer, and the tab shows a row for the session that reads **In its window**.
3. Choose **Dock the window on the right**. Assert the drawer stands beside the window, and the row reads **Docked on the right**.
4. Choose **Minimize the window**. Assert a chip in the corner counts 1 open session, and the row reads **Minimized**. Click the row. Assert the window comes back docked.
5. Reload the page. Wait until the terminal is connected. Assert the window is docked at the same width, with the same session.
6. Open the plan's item page and its **Agents** tab. Assert the session shows as a row, and the page draws no second terminal.
7. Open **Agent Space**, **Sessions**, and choose the session. Assert its detail has the row too, and the session window still holds the only terminal.
8. Open **Changes** in the window and return to **Terminal**. Assert the terminal is still connected.
9. Close the terminal's tab and accept the confirmation. Assert the chip leaves the card and the session stands under **Earlier**.

## A Chat That Asks Before It Edits
<!-- chunkId: e2e-testing-workspace-session-window-chat-questions -->
<!-- keywords: ask before edits, allow in this chat, deny, level, plan -->

1. On the card's **Agents** tab, choose **New session**, pick Claude Code and **Chat**, and start it. Assert the chat opens in the session window at **Ask before edits**, with the card's context as its first message. Wait for the answer to end.
2. Ask for a change of one line in the first text file. Wait for the question card. Assert the card names the file, and the session's row and the left nav say that the chat needs you.
3. Choose **Show the change**. Assert the old and the new line show, and the file on disk did not change.
4. Choose **Allow**. Assert the card reads "You allowed it.", and the file holds the change.
5. Ask for a change of another line in that file. On its question, choose **Allow in this chat**. Then ask for a change of the second text file. Assert that change comes with no question.
6. Ask the agent to run the supplied script. Wait for the question. Assert the card shows the command and offers no **Allow in this chat**. Choose **Deny**. Assert the card reads "You denied it.", the turn goes on, and the script's file does not exist.
7. When the answer has ended, choose the level **Edit**. Ask for a change of a line. Assert the edit runs with no question.
8. Choose **Ask before edits** again and ask for one more change. Assert a question comes, because a choice of a level takes **Allow in this chat** back. Deny it.
9. Choose **Plan** and ask for a plan of a small change. Assert the answer holds the plan as text, no question shows, and the checkout did not change in this turn.
10. Close the chat's tab. Assert no confirmation shows, and the chat stands under **Earlier** as **Answered**. Click its row. Assert the same conversation comes back.

## The Same Conversation In A Terminal
<!-- chunkId: e2e-testing-workspace-session-window-chat-terminal -->
<!-- keywords: open in terminal, locked composer, claude resume, show the terminal -->

1. In the chat, open **More for this chat** and choose **Open in terminal**. Wait for the terminal in the session window. Assert it goes on with the chat's conversation.
2. Return to the chat's tab. Assert it has no composer, names the terminal, and offers **Show the terminal**.
3. In the terminal, send one short prompt that changes no file. Wait for its answer.
4. Close the terminal's tab and accept the confirmation. Assert the chat has its composer again, and shows the turn that the terminal wrote.
5. Send a message that asks what the terminal's prompt was. Assert the answer knows it.

## A Headless Run From A Ready Plan
<!-- chunkId: e2e-testing-workspace-session-window-chat-headless -->
<!-- keywords: run headless, ready plan, plan check, commit, agent stream -->

1. Choose **Open as the Chat page**. Assert the session window no longer shows the chat, and the bar over the composer says that the key has a plan and a run starts at the plan check.
2. Choose **Run headless** in the bar. Assert the dialog shows the Planner's step as skipped, names the branch and the commit, and lists the plan's file that is not committed and no file outside the plan's folder.
3. Keep **Start now** and choose **Run headless**. Assert the task shows as a card in the conversation, and the **Agent Stream** panel opens on the run.
4. Assert the new commit on the checkout's branch holds files of the plan's folder alone, and the other changes of the checkout are still not committed.
5. Wait for the first agent. Assert the **Plan** step reads as skipped, and the plan check works.
6. Wait for the end of the plan check. If the plan passes, assert that the plan approval is skipped and the build starts. If the check sends the plan back, assert that the Planner works, and that the changed plan waits for an approval.
7. Assert the bar offers **Show the run** when the panel is closed, and no second start.

## Cleanup And Result
<!-- chunkId: e2e-testing-workspace-session-window-chat-cleanup -->
<!-- keywords: stop run, remove task, delete chat, evidence, result -->

The journey writes files and one commit in the disposable checkout, and a worktree and a `harness/` branch for the run. It pushes nothing while the run stays before its Review decision.

1. Choose **Stop** on the run, then **Remove** on the task. Assert the run's worktree is gone.
2. Close every tab of the session window. On the Chat page, open the menu of the chat's title and choose **Delete**.
3. Throw the disposable workspace away, or restore its branch and its files.

Record passed, failed, blocked and not-run sections with safe evidence references in the ticket-local result. Never record a transcript, a prompt or terminal content.

The journey does not cover a paired remote browser, a server with sign-in, a hosted workspace, the 30 minutes of an unanswered question, or a window narrower than 904 px.
