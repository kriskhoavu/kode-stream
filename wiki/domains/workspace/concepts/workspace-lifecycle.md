---
slug: workspace-lifecycle
title: Workspace Lifecycle And Safe Changes
pageType: CONCEPT
topics: workspace registration, import, source structure, integrations, git, safety
summary: Workspaces enter Kode Stream through local registration, managed cloning, or import, name the systems they connect to on the Integrations tab, then expose guarded content and Git changes against the current checkout.
sourceRef: |
  PM-001 (plan retired) | Read-only workspace model
  PM-002 (plan retired) | Guarded editing and Git operations
  PM-004 (plan retired) | Reliability and safety model
  PM-014 (plan retired) | Source structure proposals
  PM-016 (plan retired) | Remote clone registration
  PM-024 (plan retired) | Existing workspace import
  PM-044 (plan retired) | Sources say where they show
  KS-011 (plan retired) | A chat belongs to at most one workspace
  KS-016 plan | A system is one card
  KS-016 plan | The states of a card follow from the two documents
  KS-016 plan | Task intake shows its main setting
  KS-016 plan | The first line names where tasks come from
  KS-016 plan | The workspace's own settings are rows
  KS-016 plan | One bar saves the tab
lastVerified: 2026-12-29
---

# Workspace Lifecycle And Safe Changes

## Ways A Workspace Enters The Application
<!-- chunkId: workspace-lifecycle-registration -->
<!-- keywords: add workspace, local path, remote clone, registry import, allowed remotes -->

[live] A workspace is registered from an existing local path, cloned from a Git URL into a managed root, or imported from another Kode Stream registry file. Evidence: `internal/workspace/workspace_lifecycle_service.go:46`, `internal/workspace/workspace_import_service.go:26`.

Registering, importing and removing a workspace need the `workspace_registration` capability. A server with sign-in turns it off. Its workspaces come from the workspaces file, and an admin adds more from the allowed remotes. See [[platform-sign-in-reference]].

[live] **Add workspace** on the Workspaces page is one form on every server. Where people register, it takes a local path, a Git URL or a registry file to import. On a server with sign-in an admin gives a Git URL of the allowed remotes, the other two choices are off, and the server clones and hosts the workspace. The form's second step connects Jira: a whole connection where people register, and a Jira integration of the server with a project key on a server with sign-in. Evidence: `web/src/pages/WorkspacesPage.tsx:79`, `web/src/pages/WorkspacesPage.tsx:338`, `web/src/features/workspaces/HostedWorkspaces.tsx:67`.

A managed clone records its origin and managed root, so removal can tell Kode Stream's clone from a user's checkout. Import starts with a preview of candidates, duplicates and invalid records. A person then picks which to register.

[live] Removing a workspace keeps the chats that were linked to it. They go to No Workspace. Evidence: `internal/storage/sqlite_workspace_repository.go:220`, `internal/storage/sqlite_chat_repository.go:210`. See [[workspace-chat]].

## Source Structure Becomes Workspace Policy
<!-- chunkId: workspace-lifecycle-source-structure -->
<!-- keywords: source proposal, plan roots, item paths, preview -->

[live] Kode Stream proposes a source structure from the scanned repository. A person previews it, then accepts, replaces or resets it per workspace. Evidence: `internal/common/models/source_structure.go:3`.

The accepted settings say where items are found and how new item paths and fields are made. They are configuration, not a copy of repository content.

[live] Each source says where it shows: Workstream, Knowledge or both, set by its **Shown in** ticks on the workspace page. A source without a choice takes a default: `plans` shows in Workstream, `wiki` in Knowledge, any other folder in both. The board scans only Workstream sources, and Knowledge reads only Knowledge sources. Evidence: `internal/common/models/workspace_source.go:45`, `internal/knowledge/detector.go:55`, `internal/workspace/workspace_file_service.go:294`, `web/src/features/workspaces/WorkspaceDetailSections.tsx:63`.

## The Integrations Tab
<!-- chunkId: workspace-lifecycle-integrations-tab -->
<!-- keywords: system card, jira, local folder, task intake, save bar -->

[live] The **Integrations** tab of a workspace's page answers three questions: what Kode Stream connects to, what it does with each system, and where the tasks of the workspace come from. It edits three documents: the workspace's settings (the connection of Jira and Knowledge), the workspace's Runtime, and this workspace's sources in the settings of Headless. Evidence: `web/src/features/integrations/IntegrationsTab.tsx:17`, `web/src/features/integrations/integrationsDraft.ts:42`, `web/src/pages/WorkspacesPage.tsx:595`.

[live] The group **Systems** has one card for each system: Jira, GitHub and Local folder. Bitbucket has a card only where a Bitbucket source exists, because the browser cannot add one. A card names its parts, and each part says in one line what it is. Evidence: `web/src/features/integrations/integrationsDraft.ts:74`, `web/src/features/integrations/SystemCard.tsx:44`.

| Card         | Parts                            | States                                    |
|--------------|----------------------------------|-------------------------------------------|
| Jira         | Connection, Tickets, Task intake | Connected, Not connected, Needs attention |
| GitHub       | Connection, Task intake          | Connected, Not connected, Needs attention |
| Bitbucket    | Connection, Task intake          | Connected, Not connected, Needs attention |
| Local folder | Task intake                      | On, Off, Needs attention                  |

[live] Jira is connected when it has a site and a project key, and a repository is connected when it names a repository. Local folder is on when a folder is on. A card needs attention when the last look of a source that is on failed. When the tab opens, the Jira card is unfolded, and another card is unfolded when it is connected or on. Evidence: `web/src/features/integrations/integrationsDraft.ts:69`, `web/src/features/integrations/integrationsDraft.ts:87`, `web/src/features/integrations/integrationsDraft.ts:98`, `web/src/features/integrations/SystemCard.tsx:6`.

[live] **Task intake** is one switch for each source. Evidence: `web/src/features/integrations/JiraCard.tsx:77`, `web/src/features/integrations/RepositoryCard.tsx:39`, `web/src/features/integrations/LocalFolderCard.tsx:53`.

- **Find tasks in Jira** and the switch of a repository are locked until the system is connected. The first turn of the Jira switch makes the source with the default search of the project. Off keeps the source, so its search and its ready rule stay. Evidence: `web/src/features/integrations/integrationsDraft.ts:157`.
- A source that only repeats what the tab shows for a workspace with no source is no change, and the tab does not send it: an empty GitHub connection, a Jira switch that is off with the default search, and the default folder alone and off. So a switch that goes on and off again, and a label that a person adds and removes, leave nothing to save. The rule holds for a source that Headless has not looked at. A source with a recorded look carries that look, so it never equals the empty one: the tab sends it, and the server keeps it as a source that is off. Evidence: `web/src/features/integrations/integrationsDraft.ts:35`, `web/src/features/integrations/integrationsDraft.ts:58`, `internal/harness/dashboard_settings.go:85`, `web/src/features/integrations/RepositoryCard.tsx:44`.
- **Disconnect Jira** removes the connection and turns the task intake off. **Disconnect GitHub** and **Disconnect Bitbucket** remove the source. These actions stand behind the "more" button of the card. While the settings of Headless cannot be read, the tab cannot turn the task intake off, so the Jira card does not offer **Disconnect Jira** and says why. Evidence: `web/src/features/integrations/JiraCard.tsx:39`, `web/src/features/integrations/JiraCard.tsx:57`, `web/src/features/integrations/integrationsDraft.ts:164`, `web/src/features/integrations/integrationsDraft.ts:176`.
- Each local folder is a row with its own switch, its folder and its name. A workspace with no folder shows the default folder `.harness/tasks`, off. Only one folder may have an empty name. Evidence: `web/src/features/integrations/integrationsDraft.ts:185`, `web/src/features/integrations/integrationsDraft.ts:218`.
- The ready statuses of Jira and the labels of GitHub are tags: Enter adds one, and one press of Backspace in an empty field removes the last. A Backspace that a person holds removes nothing, and Enter that ends a composition of an input method adds nothing. Evidence: `web/src/features/integrations/TagsField.tsx:5`, `web/src/features/integrations/TagsField.tsx:17`, `web/src/features/integrations/TagsField.tsx:21`.
- The task intake of Bitbucket is its switch alone. The server keeps no labels for a Bitbucket source, so the card shows no field for them. Evidence: `web/src/features/integrations/integrationsDraft.ts:181`, `internal/harness/dashboard_settings.go:97`.

[live] The first line of the tab reads "Tasks come from" and names each source that is on, with its last look. A name moves to its card. With no source on, the line reads "nowhere yet. Connect a system, or turn on a local folder." **Clear the Task Queue** stands on this line, behind a "more" button, and asks before it clears the queue of the workspace. The line is no live region, because its last looks change every minute. Evidence: `web/src/features/integrations/TaskSummary.tsx:43`, `web/src/features/integrations/integrationsDraft.ts:104`, `web/src/features/integrations/TaskSummary.tsx:45`, `web/src/features/integrations/TaskSummary.tsx:54`.

[live] The group **This workspace** holds the settings that connect to nothing: **Knowledge** and **Runtime and verification**. Each is a row that unfolds its fields in place. Evidence: `web/src/features/integrations/OwnSettings.tsx:9`, `web/src/features/integrations/OwnSettingRow.tsx:5`.

[live] One bar saves the tab. Any change shows it with "Changes not saved", **Undo changes** and **Save**. Evidence: `web/src/features/integrations/SaveBar.tsx:9`.

[live] The bar stays at the foot of the window, in line with the tab, while a draft differs from what is saved or a save failed. The tab keeps free room at its foot for the height of the bar, so the bar covers nothing. While the bar shows, the page keeps the bar's height clear when it scrolls to a control that takes the focus, so a menu of a card does not open under the bar. The bar comes after the tab's content in the focus order, and it stands under every overlay and notification. Evidence: `web/src/features/integrations/useFootBar.ts:17`, `web/src/features/integrations/integrations.css:520`.

- **Save** sends only the documents that changed, in this order: the workspace's settings, Runtime, the settings of Headless. A connection is saved before the source that needs it. Evidence: `web/src/features/integrations/integrationsDraft.ts:109`, `web/src/features/integrations/useIntegrations.ts:109`.
- When a call fails, the bar names the part that was not saved and keeps its changes. The parts before it are saved, and the bar names the parts after it, which the save did not send. The message goes when the draft is what is saved again. Evidence: `web/src/features/integrations/integrationsDraft.ts:118`, `web/src/features/integrations/integrationsDraft.ts:129`, `web/src/features/integrations/useIntegrations.ts:77`.
- When the settings of Headless changed elsewhere since the tab read them, the tab reads them again, says so, and asks for the change again. Evidence: `web/src/features/integrations/useIntegrations.ts:126`.
- A server whose settings of Headless cannot be read shows the Jira card and the group **This workspace** alone, with **Try again**. When the settings are read, the cards stand as their sources say, as when the tab opens. Evidence: `web/src/features/integrations/IntegrationsTab.tsx:80`, `web/src/features/integrations/IntegrationsTab.tsx:41`.
- The page asks before a person leaves the tab, or the workspace, with changes. A workspace that a person registers is selected only when the tab has no changes, so no draft is lost without the question. Evidence: `web/src/pages/WorkspacesPage.tsx:101`, `web/src/pages/WorkspacesPage.tsx:166`.
- While a save runs, the page keeps the tab and the workspace, so every call of the save answers into the tab that sent it. Evidence: `web/src/pages/WorkspacesPage.tsx:235`, `web/src/pages/WorkspacesPage.tsx:243`.
- Focus stays in the tab when a control goes away. It moves to the fold button of the card after a disconnect, to the site of Jira after **Connect Jira** and **Edit**, to **Edit** after **Done**, to the field of the tags after a tag is removed, and to the switch of a neighbour after a folder is removed. Evidence: `web/src/features/integrations/SystemCard.tsx:26`, `web/src/features/integrations/JiraCard.tsx:43`, `web/src/features/integrations/JiraCard.tsx:55`, `web/src/features/integrations/TagsField.tsx:24`, `web/src/features/integrations/LocalFolderCard.tsx:24`, `web/src/features/integrations/useFocusAfter.ts:9`.

The tab calls the routes that the workspace's settings, Runtime and the settings of Headless have, so the server decides who may save, and the bar shows a refusal. See [[platform-sign-in-reference]]. The sources themselves are described in [[platform-harness-reference]].

## The Cards Of The Integrations Tab
<!-- chunkId: workspace-lifecycle-integration-cards -->
<!-- keywords: connect jira, find tasks in github, last look, ready statuses, add another folder -->

[live] The head of a card of the Integrations tab shows one line of facts beside the name of the system. A connected Jira shows its project key and its site type, a repository shows its name, and Local folder shows "Markdown files as tasks" with the number of folders that are on. A card with no connection says what the system gives. Evidence: `web/src/features/integrations/SystemCard.tsx:31`, `web/src/features/integrations/JiraCard.tsx:38`, `web/src/features/integrations/RepositoryCard.tsx:29`, `web/src/features/integrations/LocalFolderCard.tsx:32`.

[live] The parts of a card hold these controls:

- **Connection** of Jira: **Connect Jira** opens the fields of the connection with **Test Jira connection**. A connected card shows the connection with **Edit**, and **Done** closes the fields. Evidence: `web/src/features/integrations/JiraCard.tsx:43`, `web/src/features/integrations/JiraCard.tsx:55`, `web/src/features/workspaces/JiraConnectionInputs.tsx:31`.
- **Connection** of GitHub and Bitbucket is the repository, as `owner/name`, and the name of the environment setting that holds the token, `GITHUB_TOKEN` by default. Both are fields of the source. Evidence: `web/src/features/integrations/RepositoryCard.tsx:13`, `web/src/features/integrations/RepositoryCard.tsx:33`, `web/src/features/integrations/RepositoryCard.tsx:34`.
- **Tickets** says what an item shows: each item shows its ticket in the Jira tab once Jira is connected. Evidence: `web/src/features/integrations/JiraCard.tsx:59`.
- **Task intake** of a repository is the switch **Find tasks in GitHub**. Its line reads "Connect GitHub first." until the card names a repository. Evidence: `web/src/features/integrations/RepositoryCard.tsx:39`, `web/src/features/integrations/RepositoryCard.tsx:40`.

[live] While a switch of task intake is on, the line beside it says when Headless last looked and what it found: "Looked", the age and the number of new tasks, or "Not looked yet". A look that failed shows its error in the part, as an alert. Evidence: `web/src/features/integrations/lastLook.ts:5`, `web/src/features/integrations/JiraCard.tsx:78`, `web/src/features/integrations/JiraCard.tsx:81`.

[live] **Which tickets (JQL)** shows while the Jira switch is on. **Ready statuses** shows only while **Start ready tickets on their own** is on. Each tag has a button that removes it. Evidence: `web/src/features/integrations/JiraCard.tsx:82`, `web/src/features/integrations/JiraCard.tsx:84`, `web/src/features/integrations/TagsField.tsx:34`.

[live] **Add another folder** adds a row with the next free name, `tasks2`, then `tasks3`. A row can be removed only while the card has more than one. **Disconnect Jira** keeps the search of the source. Evidence: `web/src/features/integrations/LocalFolderCard.tsx:36`, `web/src/features/integrations/LocalFolderCard.tsx:41`, `web/src/features/integrations/integrationsDraft.ts:163`, `web/src/features/integrations/integrationsDraft.ts:198`.

## Changes Stay Attached To The Checkout
<!-- chunkId: workspace-lifecycle-safe-changes -->
<!-- keywords: file save, revert, commit, audit history -->

[live] File saves, reverts, commits, synchronization and branch switches go through workspace-aware services. No arbitrary filesystem or Git command runs. Evidence: `internal/item/item_service.go:163`, `internal/git/git_service.go:338`.

Dirty-tree and synchronization conflicts return recovery details. Workspace history records each outcome. Branch review is a separate read-only context: see [[workspace-branch-context]].

## Not supported
<!-- chunkId: workspace-lifecycle-not-supported -->
<!-- keywords: arbitrary path, implicit checkout, destructive cleanup -->

[live] The Integrations tab has no read-only view of the settings that a workspaces file declares. The tab draws them as fields, the server refuses the save with `declared` (409), and the bar shows the answer. Evidence: `internal/harness/declared.go:167`, `internal/server/api/harness_controller.go:35`.

[live] A connection is a field of one workspace. Two workspaces share no connection, and no screen lists the connections of the server. Evidence: `web/src/features/integrations/useIntegrations.ts:111`.

[live] Writes outside configured sources, implicit branch switches and destructive cleanup of a user-owned repository. Evidence: `internal/item/writer/paths.go:27`, `internal/workspace/workspace_lifecycle_service.go:86`.

## Known conflicts
<!-- chunkId: workspace-lifecycle-known-conflicts -->
<!-- keywords: read-only mvp, kanban board, legacy screens -->

- "A switch that goes on and off again never leaves a source." It leaves none only while Headless has not looked at that source. Checked on 2027-01-01. Evidence: `web/src/features/integrations/integrationsDraft.ts:35`.
- "Kode Stream is read-only, with a Kanban board." It edits through guarded actions, and its surfaces are Workstream and Item Workspace.

## Related pages

See [[workspace-lifecycle-reference]] and [[workspace-workstream-explorer]].
