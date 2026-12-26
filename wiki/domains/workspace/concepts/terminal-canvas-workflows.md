---
slug: workspace-terminal-canvas-workflows
title: Use Terminal Canvas
pageType: HOW_TO
topics: canvas, drag, terminal, git, verification
summary: How to arrange work, launch a branch-safe terminal, and interpret Git and verification state in Canvas.
sourceRef: |
  PM-037 (plan retired) | User workflows
  PM-038 (plan retired) | Checkout workflows
lastVerified: 2026-12-15
---

## Arrange And Restore Work
<!-- chunkId: workspace-terminal-canvas-workflows-arrange -->
<!-- keywords: nodes, keyboard, reset layout, search -->

[live] Open **Agent Space** and choose the **Canvas** view. Canvas shows the current checkout. The branch picker in the Agent Space header switches the real checkout. Evidence: `web/src/pages/CanvasPage.tsx:168`, `web/src/features/canvas/CanvasControls.tsx:16`.

- Drag a node, or focus it and press an arrow key to move it 12 pixels. Shift plus an arrow moves it one pixel.
- Wait for **Saved** before you reload.
- New plans and sessions get positions silently. Saved nodes never move.
- **Reset layout** previews, then resets presentation only.
- **Remove from Canvas** hides the placement. Automatic placement does not bring it back.
- **Search Canvas nodes** finds a title, identifier, branch or session state. **Fit Canvas to view** recovers off-screen nodes.

To read a plan on another branch, use [[workspace-other-branch-workflows]].

## Launch A Session
<!-- chunkId: workspace-terminal-canvas-workflows-launch -->
<!-- keywords: ai session button, launch dialog, idempotency, cancel -->

[live] Select a plan and choose **AI session** in the Canvas toolbar. The launch dialog picks the provider. The server rechecks workspace, plan, branch, commit, provider, authorization and limits, and never switches branches on a mismatch. Evidence: `web/src/features/canvas/CanvasBoard.tsx:213`, `web/src/features/canvas/CanvasWorkbench.tsx:197`.

A launch creates one session record and one process, and opens the new node's terminal. The top-right disclosure action opens or closes the terminal and is saved with the placement. Closing the terminal does not stop the process. **Cancel process** does.

## Inspect Git And Verification
<!-- chunkId: workspace-terminal-canvas-workflows-verify -->
<!-- keywords: freshness, stale, historical, smoke -->

[live] Select the workspace node for branch, HEAD, working-tree status, changed-file count and verification detail. **Refresh Git status** reloads them. The workspace node offers **Run smoke verification** when its capability allows. Evidence: `web/src/features/canvas/CanvasWorkbench.tsx:188`. A pass may be fresh, stale or inconclusive. After a relevant change it shows as **Passed (historical)** until you rerun it.

## Not supported
<!-- chunkId: workspace-terminal-canvas-workflows-not-supported -->
<!-- keywords: graph editor, worktrees, layout tool -->

Canvas is not a general graph editor. See [[workspace-terminal-canvas]] for the full list.

## Known conflicts
<!-- chunkId: workspace-terminal-canvas-workflows-known-conflicts -->
<!-- keywords: close terminal, stop process, remove node -->

- "Closing the terminal or removing the node stops the agent." It does not. Only **Cancel process** stops it.

## Related pages

See [[workspace-terminal-canvas-reference]] and [[e2e-testing-workspace-terminal-canvas]].
