# KS-016: One card for each system

## Overview

The **Integrations** tab of a workspace shows one card for each system that Kode Stream connects to. A card has up to
three parts with a name: how Kode Stream reaches the system, what an item shows from it, and whether Headless finds
tasks there. The first line of the tab names every place that tasks come from. One bar saves the tab.

```text
today                                              after KS-016
Connections    Jira                         ──▶    Tasks come from   Jira · Local folder
               Knowledge                           Systems           Jira          Connection, Tickets, Task intake
               Runtime and verification                              GitHub        Connection, Task intake
Task sources   Jira   (search, ready rule)                           Local folder  Task intake
               GitHub (repository, token)          This workspace    Knowledge
               Local folder                                          Runtime and verification
two ways to save                                   one bar: Changes not saved · Undo changes · Save
```

The mockup is `prototypes/ks-integrations.html` in the workspace root, outside this repository.

## Motivating Gap

- **Jira stands twice.** Its connection is a card under **Connections**
  (`web/src/features/workspaces/WorkspaceDetailSections.tsx:90`). Its search and its ready rule are a row under
  **Task sources** (`web/src/features/harness/settingsSources.tsx:25`). The row needs the card, and only one line of
  help text says so, after a person picks Jira in the list (`web/src/features/harness/HarnessSettings.tsx:261`).
- **Connections holds what connects to nothing.** Knowledge and Runtime are settings of the workspace itself
  (`WorkspaceDetailSections.tsx:92`).
- **GitHub has another shape than Jira.** Its repository and the setting that holds its token are fields of the
  source row, under **Advanced** (`settingsSources.tsx:50`). It has no card.
- **The tab saves in two ways.** A card opens an editor with its own **Save**, and Runtime saves through another
  call (`web/src/features/workspaces/useWorkspaceEdit.ts:64`). The sources have one **Save** at the foot of their
  section (`HarnessSettings.tsx:120`).
- **Clear the Task Queue is on every source row, and it clears the queue of the workspace.** The button calls
  `clearQueue(workspaceId)` (`HarnessSettings.tsx:81`, `internal/harness/task_lifecycle.go:158`).
- **The main setting of a source is folded.** The search of Jira is under **Advanced**, and the text about ready
  tickets shows while the rule is off (`settingsSources.tsx:57`).

## Decisions

### A system is one card

- The group **Systems** has a card for Jira, for GitHub and for Local folder, in that order. A Bitbucket card shows
  only for a workspace that has a Bitbucket source, because a person cannot add one in the browser
  (`HarnessSettings.tsx:14`).
- The head of a card has the system's name, one line of facts, and a state: **Connected**, **Not connected**,
  **On**, **Off**, or **Needs attention** when the last look failed.
- A card folds. Jira is unfolded when the tab opens. Another card is unfolded when it is connected or on.
- The parts of a card, each with its name and one line that says what it is:

| Part            | Says                       | Jira                 | GitHub            | Bitbucket | Local folder  |
|-----------------|----------------------------|----------------------|-------------------|-----------|---------------|
| **Connection**  | How Kode Stream reaches it | Site, project, token | Repo, token       | As GitHub | None          |
| **Tickets**     | What an item shows         | The item's Jira tab  | None              | None      | None          |
| **Task intake** | Where Headless finds tasks | Search, ready rule   | Labels to pick up | None      | Named folders |

A token is the name of the environment setting that holds it. Each task intake has its switch. Bitbucket has no
labels, because the server keeps none for a Bitbucket source (`internal/harness/dashboard_settings.go:95`).

### What a card keeps is where it is kept today

No route of the server and no stored setting changes. A card reads and writes two documents that exist:

- The workspace's own settings hold the connection of Jira (`useWorkspaceEdit.ts:66`).
- The settings of Headless hold the sources. A workspace has at most one source of Jira, of GitHub and of Bitbucket,
  and any number of local folders (`internal/harness/dashboard_settings.go:88`, `:97`).
- The connection of GitHub is the repository and the token's setting of its source. The card shows them under
  **Connection**, and they stay fields of the source.

### The states of a card follow from the two documents

- **Jira is Connected** when the workspace has a connection. **Connect Jira** opens the fields of the connection,
  with **Test Jira connection**.
- **Task intake of Jira** is a switch, **Find tasks in Jira**. The switch is off and cannot be turned while Jira is
  not connected, and the line beside it says "Connect Jira first."
- The first time the switch goes on, the card makes the source with the default search of the project
  (`settingsSources.tsx:7`). Off keeps the source with `enabled: false`, so the search and the ready rule stay.
- A source that only repeats what the tab shows for no source is no change and is not saved: an empty GitHub
  connection, a Jira switch that is off with the default search, and the default folder alone and off.
- **Disconnect Jira** removes the connection and turns the task intake off. It keeps the search. The card does not
  offer it while the settings of Headless cannot be read, and it says why.
- **GitHub is Connected** when its source has a repository. **Disconnect GitHub** removes the source.
- **Local folder** has one row for each folder, with a switch, the folder and its name. **Add another folder** adds
  a row, and a row that is not the only one can be removed.

### Task intake shows its main setting

- The search of Jira, **Which tickets (JQL)**, shows while the switch is on. It is not under **Advanced**.
- **Start ready tickets on their own** is a second switch. **Ready statuses** and its help show only while it is on.
  The statuses are tags: Enter adds one, one press of Backspace in an empty field removes the last, and each has a
  button that removes it.
- The line beside the switch says when Headless last looked and what it found. A failed look shows its error in the
  part, with `role="alert"`.

### The first line names where tasks come from

- **Tasks come from** lists every source that is on, with its last look. A click on one moves to its card. The line
  is no live region, because a last look changes every minute.
- With no source on, it reads "nowhere yet. Connect a system, or turn on a local folder."
- **Clear the Task Queue** stands on this line, once, behind a "more" button. It clears the queue of the workspace,
  and it asks before it does, as today.

### The workspace's own settings are rows

- The group **This workspace** has two rows: **Knowledge** and **Runtime and verification**. Each row unfolds its
  fields in place.
- The text under the group's name says that these settings connect to nothing.

### One bar saves the tab

- Any change shows a bar: "Changes not saved", **Undo changes** and **Save**. The bar stays at the foot of the window,
  in line with the tab, while a draft differs from what is saved or a save failed. The tab keeps free room at its foot
  for the bar, so the bar covers nothing. The page keeps the same room clear when it scrolls to a control that takes
  the focus, so a menu of a card does not open under the bar.
- **Save** sends only the documents that changed, in this order: the workspace's settings, Runtime, the settings of
  Headless. A connection is saved before the source that needs it.
- When a call fails, the bar names the part that was not saved and keeps its changes. The parts before it are saved,
  and the bar names the parts after it, which it did not send. The message goes when the draft is what is saved again.
- When the settings of Headless changed elsewhere since the tab read them, the tab says so and reads them again.
- A person who leaves the tab with changes is asked first, as today (`useWorkspaceEdit.ts:57`). A draft is never lost
  without the question: a workspace that a person registers is selected only when the tab has no changes.
- While a save runs, the page keeps the tab and the workspace, so no call goes on behind a person who left.

### Focus stays in the tab

- A control that goes away when a person uses it hands the focus on. After a disconnect it goes to the fold button of
  the card, after **Connect Jira** and **Edit** to the site of Jira, and after **Done** to **Edit**.
- After a tag is removed the focus goes to the field of the tags, and after a folder is removed to the switch of a
  neighbour.

## Non-Goals

- A change to a route of the server, to a stored setting or to the settings file of a workspace.
- A new system. Bitbucket stays a source that the browser cannot add.
- A connection that two workspaces share, and a list of connections for the whole server.
- A token typed in the browser. The fields name the setting of the environment that holds it, as today.
- A read-only view of the settings that a workspaces file declares (`internal/harness/declared.go:13`). The server
  refuses such a change, and the bar shows its answer.
- The dialog **Add workspace**. Its Jira step keeps its fields (`web/src/pages/WorkspacesPage.tsx:690`).
- A move of **Task intake** to the tab **AI and headless**.

## Risks

- **A save can stop half way.** Three documents cannot be saved as one. The order saves the connection first, and
  the bar names what is left. A test covers each place where the save can stop.
- **Two tabs hold the settings of Headless.** **AI and headless** saves the same document with a revision. The tab
  that saves second gets the server's refusal and reads the settings again.
- **A source without a row looks like a source that is off.** Both show the switch off. The first turn makes the
  row, and the tests cover the search that it starts with.
- **People look for Clear the Task Queue on the Jira row.** It stands on the first line, which names the Task Queue's
  sources.

## Glossary

- **System**: something outside the workspace's settings that Kode Stream reads tasks or tickets from: Jira, GitHub,
  Bitbucket, or a folder of task files.
- **Connection**: what Kode Stream needs to reach a system.
- **Task intake**: whether Headless finds tasks in a system, and which ones. In code it stays a **source**.
- **Tickets**: the ticket of an item, shown in the item's Jira tab.
- **Save bar**: the bar at the foot of the tab that saves every change of the tab.

## Documents

- `implementation-plan.md`: the phases, their deliverables and the stop points.
- `wiki/platform/harness-reference.md`: the row of the clarify gate names the tab.
- `wiki/domains/workspace/concepts/workspace-lifecycle.md`: the workspace page.
