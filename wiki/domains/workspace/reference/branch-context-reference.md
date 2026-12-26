---
slug: workspace-branch-context-reference
title: Checkout And Other Branches Reference
pageType: REFERENCE
topics: checkout loader, plan branches, snapshot item, e2e runbooks, mutation audit, canvas
summary: API, synchronization, read-boundary, audit, and safety contracts for checkout-scoped operation and commit-pinned plans on other branches.
sourceRef: |
  PM-013 (plan retired) | Historical materialization contract
  PM-038 (plan retired) | Backend contracts
  PM-038 (plan retired) | Frontend contracts
lastVerified: 2026-12-26
---

## Context Matrix
<!-- chunkId: workspace-branch-context-reference-context-matrix -->
<!-- keywords: route, source, editable, execution -->

| Surface                        | Branch source          | Content source  | Mutable or executable   |
|--------------------------------|------------------------|-----------------|-------------------------|
| Workstream, item, Canvas, wiki | Current Git checkout   | Working tree    | According to capability |
| The page of a plan on a branch | A matching plan branch | Pinned Git tree | Never                   |

## API Contracts
<!-- chunkId: workspace-branch-context-reference-apis -->
<!-- keywords: endpoint, expectedCommit, snapshot item, request body -->

| Method | Endpoint                                   | Required request               | Result                                      |
|--------|--------------------------------------------|--------------------------------|---------------------------------------------|
| POST   | `/api/workspaces/{id}/workstream/checkout` | optional `force`               | The checkout's items and the plan branches' |
| GET    | `/api/items/{id}`                          | Item ID                        | Item detail, read only for a snapshot       |
| GET    | `/api/items/{id}/files`                    | optional `expectedCommit`      | File tree, commit-pinned for a snapshot     |
| GET    | `/api/items/{id}/files/{fileId}`           | optional `expectedCommit`      | File content, commit-pinned for a snapshot  |
| GET    | `/api/items/{id}/diff`                     | Working-tree item ID           | Checkout diff                               |
| GET    | `/api/items/{id}/content-search`           | Working-tree item ID and query | Checkout content matches                    |
| GET    | `/api/items/{id}/e2e-runbooks`             | Working-tree item ID           | Reusable E2E coverage                       |

[live] A snapshot item is a plan that the checkout's load read from a plan branch. It keeps its branch ref and commit, so the item file endpoints serve it from that commit. Evidence: `internal/workstream/plan_branches.go:230`.

[live] A file read that names `expectedCommit` is refused when the item's commit differs. A read that names none reads the indexed commit. Evidence: `internal/item/item_service.go:140`.

[live] Diff, content search and E2E runbook discovery have no snapshot mode. They refuse a snapshot ID before any checkout reader runs. Evidence: `internal/item/item_service.go:154`, `internal/search/content_search_service.go:56`, `internal/item/e2e_runbooks.go:29`.

## Synchronization Rules
<!-- chunkId: workspace-branch-context-reference-synchronization -->
<!-- keywords: mutation lock, index reuse, focus invalidation, request identity -->

- [live] The checkout loader reuses a stored scan only when the commit, the source configuration hash and the working-tree hash match. Evidence: `internal/workstream/workstream_service.go:140`.
- [live] Canvas calls the loader before it resolves the default layout. Evidence: `internal/server/api/canvas.go:37`, `internal/server/api/canvas.go:46`.
- [live] Knowledge records the branch and commit behind its index and rebuilds when either changes. Evidence: `internal/knowledge/knowledge_service.go:277`, `internal/knowledge/knowledge_service.go:344`.
- [live] The frontend reloads the branch inventory when the window gets the focus or becomes visible. Evidence: `web/src/features/workstream-explorer/useWorkspaceBranches.ts:75`.
- [live] One workspace mutation lock serializes a checkout switch and the checkout's loads, with their plan-branch scans. Evidence: `internal/git/git_service.go:346`, `internal/workstream/workstream_service.go:63`.
- [live] The file tree and preview of a plan on another branch are keyed by item ID and commit. Each request names the commit, so request deduplication never crosses commits. Evidence: `web/src/features/item-workspace/snapshotExplorerSource.ts:7`.

## Mutation Audit Semantics
<!-- chunkId: workspace-branch-context-reference-mutation-audit -->
<!-- keywords: snapshot mutation, blocked status, workspace history -->

[live] A rejected snapshot file, metadata or status change is audited with workspace, item and path context from the index. It records `blocked`, not `failed`, and keeps the original error. Evidence: `internal/server/api/git_controller.go:159`, `internal/server/api/item_controller.go:220`.

## Conflict Codes
<!-- chunkId: workspace-branch-context-reference-conflicts -->
<!-- keywords: snapshot read-only, branch mismatch, moved commit, http 409 -->

| Condition                                     | Status | Code                     | Evidence                                          |
|-----------------------------------------------|--------|--------------------------|---------------------------------------------------|
| A load names a branch other than the checkout | 409    | `not_checkout_branch`    | `internal/server/api/workspace_controller.go:201` |
| Snapshot mutation                             | 409    | `snapshot_read_only`     | `internal/server/api/item_controller.go:253`      |
| Snapshot diff, search or E2E runbooks         | 409    | `snapshot_unavailable`   | `internal/server/api/response_helpers.go:95`      |
| Snapshot file read names a stale commit       | 409    | `snapshot_commit_moved`  | `internal/server/api/item_controller.go:51`       |
| Canvas branch differs from checkout           | 409    | `canvas_branch_mismatch` | `internal/server/api/canvas.go:43`                |

[live] The store still keeps `lastSelectedBranch`, and no page navigates by it. Evidence: `internal/storage/sqlite_workspace_repository.go:278`.

## Safety Invariants
<!-- chunkId: workspace-branch-context-reference-safety -->
<!-- keywords: commit sha, read only, reset, checkout -->

- A plan on another branch is read from Git objects by commit SHA only.
- Reading a plan branch never resets, cleans, stashes, checks out or switches.
- A failed file-backed index write restores the prior in-memory state, so no ghost item remains.

## Not supported
<!-- chunkId: workspace-branch-context-reference-not-supported -->
<!-- keywords: capability boundary, exclusions, materialization flags, import -->

- Mutating a snapshot item, even with a materialization flag.
- Loading a branch other than the checkout as the board's own.
- Copying a snapshot plan into the checkout through the API.

## Known conflicts
<!-- chunkId: workspace-branch-context-reference-known-conflicts -->
<!-- keywords: documentation drift, first edit copy, compatibility flags, reviews -->

- "Branch materialization flags still work for compatibility." They do not.
- "`/api/workspaces/{id}/reviews/branch` and `/api/workspaces/{id}/reviews/import` load and import a reviewed branch." The server has no such routes.

## Related pages

See [[workspace-branch-context]], [[workspace-terminal-canvas-reference]] and [[workspace-index]].
