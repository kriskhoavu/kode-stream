---
slug: e2e-testing-workspace-integrations
title: Turn A Local Task Folder On And Off In Integrations
pageType: HOW_TO
topics: integrations, task intake, local folder, save bar
summary: Browser journey for the Integrations tab of a workspace, where a local task folder goes on and off through the one save bar, with no model call and no connection of Jira.
sourceRef: |
  KS-016 (plan retired) | A system is one card
  KS-016 (plan retired) | The states of a card follow from the two documents
  KS-016 (plan retired) | The first line names where tasks come from
  KS-016 (plan retired) | One bar saves the tab
lastVerified: never
---

## Goal And Preconditions
<!-- chunkId: e2e-testing-workspace-integrations-goal -->
<!-- keywords: disposable workspace, sandbox, empty task folder, no model -->

[open] Can the current build complete this journey? It has not run against a supplied runtime under the execution policy.

This journey checks the Integrations tab of [[workspace-lifecycle]] on a non-production server that nobody signs in to, with the `harness` capability on. Follow the [[e2e-testing-index]] execution policy.

Supply at run time:

- a base URL
- a registered local workspace named `sandbox`: a disposable Git checkout with no connection of Jira and no source in the settings of Headless
- a folder `.harness/tasks` in that checkout that holds no Markdown file

No step calls a model. The task folder is empty, so Headless finds no task and starts no run. No step connects Jira, tests a connection of Jira or types a token. The two saves are approved safe writes for this fixture only: each changes one source of `sandbox` in the settings of Headless.

## Turn A Folder On And Save
<!-- chunkId: e2e-testing-workspace-integrations-on -->
<!-- keywords: local folder card, switch, first line, save bar, undo -->

1. Open **Manage Workspaces**, select `sandbox` and choose the tab **Integrations**.
2. Assert the first line reads "Tasks come from nowhere yet. Connect a system, or turn on a local folder."
3. Assert the group **Systems** has the cards **Jira**, **GitHub** and **Local folder**, in that order, and no card **Bitbucket**. Assert Jira and GitHub have the state **Not connected** and Local folder has the state **Off**.
4. Assert the Jira card is unfolded and the other two are folded. Assert the switch **Find tasks in Jira** is off and locked, and the line beside it reads "Connect Jira first."
5. Choose **Unfold Local folder**. Assert the part **Task intake** has one row with the switch **Find tasks in a folder**, off, and the folder `.harness/tasks`.
6. Turn the switch on. Assert the card has the state **On**, the first line names **Local folder**, and a bar at the foot of the window reads "Changes not saved" with **Undo changes** and **Save**.
7. Choose **Undo changes**. Assert the state is **Off** again, the first line reads "nowhere yet" again, and the bar is gone.
8. Turn the switch on again and choose **Save**. Assert the notification reads "Integrations saved." and the bar is gone.
9. Assert the save sent one `PUT /api/harness/settings` and no `PUT` to `/api/workspaces/`.
10. Reload the page and open the tab again. Assert the Local folder card is unfolded with the state **On**, and the first line names **Local folder**.

Stop at the first failed assertion of a save.

## Turn It Off And Save
<!-- chunkId: e2e-testing-workspace-integrations-off -->
<!-- keywords: switch off, default folder, leave with changes, confirm -->

1. Turn **Find tasks in a folder** off. Assert the state is **Off** and the first line reads "nowhere yet. Connect a system, or turn on a local folder."
2. Choose the tab **Overview**. Assert the browser asks "Discard unsaved workspace changes?" Dismiss the question. Assert the tab **Integrations** is still selected and the bar still reads "Changes not saved".
3. Choose **Save**. Assert the notification reads "Integrations saved."
4. Reload the page and open the tab again. Assert the Local folder card is folded with the state **Off**.
5. Choose **Unfold Local folder**. Assert the row names the folder `.harness/tasks`: the save keeps no source for the default folder that is off, and the card shows that folder for a workspace with none.

## Cleanup, Evidence, And Limits
<!-- chunkId: e2e-testing-workspace-integrations-cleanup -->
<!-- keywords: cleanup, evidence, result, coverage limit -->

Capture the tab before the first change, with the bar, after each save and after each reload. The journey leaves `sandbox` with no source. Restore the disposable workspace through its normal cleanup and stop only processes this run started. Record passed, failed, blocked and not-run sections in the ticket-local result.

The journey does not cover a connection of Jira, the task intake of Jira or of a repository, a second folder, **Clear the Task Queue**, the rows **Knowledge** and **Runtime and verification**, or a save that a server refuses. The unit tests of the tab cover those rules.
