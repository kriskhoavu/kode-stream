---
slug: workspace-branch-context
title: Checkout And Other Branches Concepts
pageType: CONCEPT
topics: checkout, plan branches, snapshot, operational context, read-only
summary: Kode Stream uses the Git checkout for every operational page and reads the plans on other branches at a pinned commit, read only.
sourceRef: |
  PM-013 (plan retired) | Superseded snapshot materialization
  PM-038 (plan retired) | Checkout-first branch context
lastVerified: 2026-12-26
---

## One Operational Context
<!-- chunkId: workspace-branch-context-operational-context -->
<!-- keywords: checkout, working tree, pages, refresh -->

[live] The current Git checkout is the only operational context. Workstream, Item Workspace, Canvas, Knowledge, editing, a terminal's launch and verification all read the checkout from Git. A load or a Canvas that names another branch is refused. Evidence: `internal/workstream/workstream_service.go:79`, `internal/server/api/canvas.go:37`, `internal/knowledge/knowledge_service.go:277`.

[live] When the window gets the focus or becomes visible, the pages pick up Git changes made outside Kode Stream. Evidence: `web/src/app/useAppState.ts:112`, `web/src/features/workstream-explorer/useWorkspaceBranches.ts:75`.

[live] The Workstream's **Refresh** fetches the remote and indexes the checkout in one request. A thin bar under the toolbar shows while it runs, and the button stays off until it ends. Evidence: `internal/workstream/workstream_service.go:53`, `web/src/pages/WorkstreamPage.tsx:351`, `web/src/pages/WorkstreamPage.tsx:359`.

## Plans On Other Branches
<!-- chunkId: workspace-branch-context-other-branches -->
<!-- keywords: pinned commit, read-only, snapshot, plan branches, all branches -->

[live] The checkout's load also reads the plans on the workspace's plan branches, each from its Git tree at the branch's commit, without a checkout. A source's plan branches are `harness/*` and `feature/*` unless the source names its own. Evidence: `internal/workstream/plan_branches.go:77`, `internal/workstream/plan_branches.go:230`, `internal/common/models/workspace_source.go:29`.

[live] In a window of 680 px or less the checkout menu starts 12 px from the window's edge and ends 12 px before the other, on the board and on an item's page. A long name of a branch takes a second line in the list, and the list scrolls up and down only. Evidence: `web/src/features/workstream/BranchCheckoutPicker.tsx:20`, `web/src/features/workstream/BranchCheckoutPicker.tsx:66`, `web/src/styles/app.css:2604`, `web/src/styles/app.css:2501`.

[live] The board shows those plans when a person picks **All branches** in the checkout menu. Evidence: `web/src/features/workstream/BranchCheckoutPicker.tsx:22`, `web/src/pages/WorkstreamPage.tsx:167`.

[live] A plan on another branch opens on the plan page, read only. Its files are read at the commit of the scan, and a branch that moved since then refuses the read. The server refuses every change to it, and the plan's diff, content search and E2E runbooks are not served. Evidence: `web/src/pages/ItemWorkspacePage.tsx:68`, `web/src/features/item-workspace/snapshotExplorerSource.ts:7`, `internal/item/item_service.go:140`, `internal/item/item_service.go:22`, `internal/server/api/snapshot_plan_test.go:22`.

To work on such a plan, a person switches the checkout to its branch. See [[workspace-other-branch-workflows]].

## Why Snapshot State Is Not Global
<!-- chunkId: workspace-branch-context-no-global-snapshot -->
<!-- keywords: design decision, authoritative branch, page agreement -->

One global snapshot selection let pages disagree about the active branch. Each page makes one promise: it acts on the checkout, and a plan on another branch is only read at a pinned commit. Branch-scoped indexes and Canvas layouts stay as derived state but do not drive navigation.

## Not supported
<!-- chunkId: workspace-branch-context-not-supported -->
<!-- keywords: capability boundary, exclusions, unsupported action -->

- Editing a plan on another branch in place.
- Copying a plan from another branch into the checkout. A plan reaches the checkout when Git merges its branch.
- Browsing a branch that no plan-branch pattern matches. Add the pattern to the source, or switch the checkout.
- Switching branches automatically from a plan page or Canvas.

## Known conflicts
<!-- chunkId: workspace-branch-context-known-conflicts -->
<!-- keywords: documentation drift, first edit copy, materialization, branch review -->

- "The first edit on a plan of another branch copies the plan into the checkout." It does not. The edit is refused.
- "Other branches open in a Branch Review page, which imports a plan into the checkout." Kode Stream has no such page and no import.

## Related pages

See [[workspace-branch-context-reference]] and [[workspace-index]].
