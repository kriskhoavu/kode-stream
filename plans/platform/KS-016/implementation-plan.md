# Implementation Plan: KS-016 - One card for each system

## Overview

Three phases, one commit each, prefix `KS-016:`. Every phase passes `make verify`, keeps the application usable at its
end and leaves no second way to do what it replaces. A phase that changes a rule the wiki states changes the page in
the same commit. The first commit sets `plan.yaml` to `in-progress`.

Every change is in `web/` and `wiki/`. No phase changes a route of the server or the store, and no phase calls a
model. The mockup is `prototypes/ks-integrations.html` in the workspace root.

## Execution Flow

```text
P1 systems ──▶ P2 this workspace ──▶ P3 wiki and runbook
```

The phases run one after the other. P2 adds two documents to the save bar that P1 builds.

## Phases Summary

| Phase | Name             | Changes        | Status  | Verification                  |
|-------|------------------|----------------|---------|-------------------------------|
| P1    | Systems          | web, wiki      | Done    | `make verify`, a browser pass |
| P2    | This workspace   | web, wiki      | Done    | `make verify`, a browser pass |
| P3    | Wiki and runbook | wiki, `plans/` | Done    | `make verify`                 |

## Terminology Lock

- **System**, **Connection**, **Tickets**, **Task intake**, **save bar**: as the README's glossary defines them.
- The groups of the tab are **Systems** and **This workspace**. The first line starts with **Tasks come from**.
- The switches: **Find tasks in Jira**, **Find tasks in GitHub**, **Find tasks in a folder**, **Start ready tickets
  on their own**. Never "Look here" or "Look in".
- The states of a card: **Connected**, **Not connected**, **On**, **Off**, **Needs attention**.
- The buttons: **Connect Jira**, **Disconnect Jira**, **Disconnect GitHub**, **Add another folder**, **Clear the Task
  Queue**, **Undo changes**, **Save**.
- In code a task intake stays a `source` (`HarnessSourceSettings`), and the connection of Jira stays
  `JiraConnection`. The folder of the feature is `web/src/features/integrations/`.

---

## Phase P1 — Systems

The tab shows the first line and the group **Systems**, and one bar saves the connection of Jira and the sources.
Knowledge and Runtime stand in the group **This workspace** and keep the editor that they have.

### Deliverables

- [x] `web/src/features/integrations/integrationsDraft.ts`: the type of the tab's draft and four pure functions. One
      builds the cards of a workspace from its settings and its sources. One answers the state of a card. One
      answers the sources that are on, for the first line. One answers which documents a draft changed. Each rule of
      the README has a test: the source that the first turn makes, off keeps the search, **Disconnect Jira** turns the
      task intake off, **Disconnect GitHub** removes the source, a Bitbucket card only with a Bitbucket source.
- [x] `useIntegrations.ts`: reads the settings of Headless once for the tab, holds the draft, and saves. The save
      sends the workspace's settings first, then the settings of Headless, and only what changed. It answers the part
      that failed. A refusal for an old revision reads the settings again and says so.
- [x] `SystemCard.tsx`: the head, the state, the fold and the "more" menu of a card, and `Part` for a part with its
      name and its line. The fold button has `aria-expanded`, and the menu closes on Escape and on a click outside.
- [x] `JiraCard.tsx`, `RepositoryCard.tsx` for GitHub and Bitbucket, and `LocalFolderCard.tsx`. The fields of the
      Jira connection are the ones of `JiraConnectionFields`, with **Test Jira connection**
      (`web/src/features/workspaces/workspaceFields.tsx:204`). The dialog **Add workspace** keeps its tick, so the
      fields move to a component that both use.
- [x] `TagsField.tsx`: the statuses and the labels as tags. Enter adds one, Backspace in an empty field removes the
      last, and each tag has a button with a name.
- [x] `TaskSummary.tsx`: the first line, its links to the cards, and **Clear the Task Queue** behind the "more"
      button, with the question that it asks today (`web/src/features/harness/HarnessSettings.tsx:297`).
- [x] `SaveBar.tsx`: "Changes not saved", **Undo changes** and **Save**, at the foot of the window while a draft
      differs from what is saved or a save failed. It names the part that a failed save left.
- [x] `IntegrationsTab.tsx` draws the tab, and `WorkspacesPage.tsx:595` renders it. The page asks before a person
      leaves the tab with changes.
- [x] Removed: the Jira card of `WorkspaceIntegrations`, `WorkspaceTaskSources`, `SourceRow`, `ReadyCheckFields`,
      the part `sources` of `HarnessSettings` with its state for the list **Look in**, and the edit section `jira`.
      `defaultSourceQuery` and `nextFolderName` move to `integrationsDraft.ts`.
- [x] `integrations.css`: tokens only, no raw colour. A narrow tab puts the name of a part over its content, with a
      container query. The fold and the switch do not move under `prefers-reduced-motion`.
- [x] Tests: the cards and their states, the two switches of Jira, the tags, the first line, the save in its order
      and each place where it can stop. The cases of `HarnessSettings.test.tsx` for the sources move.
      `WorkspacesPage.hosted.test.tsx` keeps what a hosted workspace shows and may change.
- [x] Wiki, in the same commit: the row of the clarify gate in `harness-reference.md`, and each citation of a file
      that moved.

### Stop Point

If a hosted workspace or a reader can change in the new tab what the old tab refused, stop and report it. The tab
keeps each rule that the two sections have today.

### Verification

`make verify`. In a browser on the owner's data, with no new turn and no save of a real connection: the tab shows
Jira as connected with its search, the first line names Jira, and the switches show and hide what the README says.
A change shows the bar, and **Undo changes** brings back what was saved. The save itself is checked on the workspace
`sandbox` with a local folder.

---

## Phase P2 — This workspace

Knowledge and Runtime unfold in place and join the save bar. No editor replaces the tab.

### Deliverables

- [x] `OwnSettingRow.tsx`: a row with its name, one line of facts and a fold. The fields are the ones of
      `KnowledgeSettingsFields` and `RuntimeSettingsFields`.
- [x] The draft holds the Knowledge settings and the Runtime settings. The save sends the workspace's settings, then
      Runtime (`web/src/features/workspaces/useWorkspaceEdit.ts:64`), then the settings of Headless.
- [x] Removed: the edit sections `knowledge` and `runtime`, `isIntegrationEditSection`, `integrationSaveLabel`, what
      is left of `WorkspaceIntegrations`, and the **Back** button that the tab shows for them
      (`web/src/pages/WorkspacesPage.tsx:562`).
- [x] Tests: a row unfolds, a change of each row shows the bar, and a save that stops at Runtime names it.

### Verification

`make verify`. In a browser: both rows unfold and fold, a change of Knowledge and of the Jira search is one save, and
**Undo changes** brings both back. On the workspace `sandbox`, a saved change of Knowledge is there after a reload.

---

## Phase P3 — Wiki and runbook

### Deliverables

- [x] `wiki/domains/workspace/concepts/workspace-lifecycle.md`: a section for the Integrations tab with the cards,
      the parts, the states, the first line and the save bar, each with its evidence.
- [x] `wiki/e2e-testing/workspace/integrations.md`: a runbook on the workspace `sandbox` with a local folder. It
      turns a folder on, saves, reads the first line, turns it off and saves. It calls no model and touches no
      connection of Jira.
- [x] `wiki/index.md` and the README of `wiki/e2e-testing` list the runbook.
- [x] `plan.yaml`: `wiki_enriched: true` and `e2e-runbook: true`.

### Verification

`make verify`.

---

## Stop Points

1. P1: the new tab lets a hosted workspace or a reader change what the old tab refused.
2. Any phase: a rule of the README that the code cannot keep. Report it, and change the README in the phase's commit
   only with the owner's yes.
3. Any phase: a save that needs a route of the server to change. The plan changes no route.
