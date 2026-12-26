---
slug: workspace-other-branch-workflows
title: Read A Plan On Another Branch, Or Switch To It
pageType: HOW_TO
topics: plan branches, checkout, branch switch, read-only
summary: How to read a plan that is on another branch, and how to make that branch the checkout through a guarded switch.
sourceRef: |
  PM-038 (plan retired) | Review and checkout scenarios
lastVerified: 2026-12-26
---

## Read A Plan On Another Branch
<!-- chunkId: workspace-other-branch-workflows-read -->
<!-- keywords: all branches, committed plans, pinned commit, read-only -->

1. In Workstream, open the checkout menu.
2. Under **Show plans from**, choose **All branches**.
3. Open the card of a plan that names another branch.

[live] The plan page shows the plan's files as its branch committed them, read only. An interactive agent is off on that page, with the reason that the plan is on another branch. Evidence: `web/src/features/workstream/BranchCheckoutPicker.tsx:15`, `web/src/pages/ItemWorkspacePage.tsx:68`, `web/src/pages/ItemWorkspacePage.tsx:654`.

## See A Branch The Board Does Not Read
<!-- chunkId: workspace-other-branch-workflows-patterns -->
<!-- keywords: plan branches, pattern, configure workspace, source -->

[live] The board reads the branches that a source's plan-branch patterns match, `harness/*` and `feature/*` by default. To read another branch, add its pattern under **Plan branches** in the workspace's configuration. Evidence: `internal/common/models/workspace_source.go:29`, `web/src/features/workstream/ConfigureWorkspaceDialog.tsx:77`.

## Make Another Branch The Checkout
<!-- chunkId: workspace-other-branch-workflows-activate -->
<!-- keywords: switch workspace, dirty tree, stash, move changes -->

[live] Use the **Checkout** branch picker. If the working tree has changes, choose **Move changes and switch**, or enter a stash message and choose **Stash and switch**. The page that holds the picker then loads the new checkout. A switch never resets, cleans or discards files. Evidence: `web/src/features/workstream/BranchCheckoutPicker.tsx:66`, `internal/git/git_service.go:341`.

## Not supported
<!-- chunkId: workspace-other-branch-workflows-not-supported -->
<!-- keywords: capability boundary, merge, copy, import -->

- Editing or running anything on a plan of another branch.
- Copying a plan from another branch into the checkout. Merge the branch with Git.

## Known conflicts
<!-- chunkId: workspace-other-branch-workflows-known-conflicts -->
<!-- keywords: documentation drift, review branch, import -->

- "Workstream has a **Review branch** button that opens Branch Review." It does not. The checkout menu's **All branches** shows the plans on other branches.

## Related pages

See [[workspace-branch-context]] and [[workspace-branch-context-reference]].
