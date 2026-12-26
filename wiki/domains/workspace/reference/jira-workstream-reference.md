---
slug: workspace-jira-workstream-reference
title: Jira Workstream Reference
pageType: REFERENCE
topics: Jira connection, issue lookup, attachment proxy, cache, Workstream item
summary: Reference for workspace-scoped Jira configuration, read-only issue lookup, bounded attachment access, and local item creation.
sourceRef: |
  PM-019 (plan retired) | Jira service and presentation contracts
  PM-025 (plan retired) | Jira intake and Workstream contracts
lastVerified: 2026-12-19
---

# Jira Workstream Reference

## Workspace Scope
<!-- chunkId: workspace-jira-workstream-reference-scope -->
<!-- keywords: workspace Jira, connection, Jira integration, issue lookup, cache -->

[live] Jira lookup takes its connection from the owning workspace. Item lookup and workspace-plus-key lookup share one service and cache. Evidence: `internal/jira/jira_service.go:91`, `internal/jira/jira_service.go:120`.

[live] A connection holds the site's type, base URL and account, the name of the token's variable and the workspace's project. A hosted workspace's connection may name a Jira integration of the server's workspaces file. The file then gives every field but the project, and the server reads them again at each start. See [[platform-sign-in-reference]]. Evidence: `internal/common/models/workspace.go:108`, `internal/workspace/hosted/file.go:134`, `internal/workspace/hosted/jira.go:77`.

Configuration references the credentials. The browser never receives them. Authentication, permission and availability failures each return their own unavailable state with recovery guidance.

## Issue And Attachment Boundary
<!-- chunkId: workspace-jira-workstream-reference-attachments -->
<!-- keywords: attachment ID, redirect origin, size limit, media type -->

[live] An attachment is fetched only when its ID belongs to the issue already resolved for the item. Evidence: `internal/jira/jira_service.go:307`.

The proxy checks the content URL and redirect origin, caps size at 25 MiB, bounds the attachment count, and normalizes content type and filename before streaming.

## Local Item Creation
<!-- chunkId: workspace-jira-workstream-reference-creation -->
<!-- keywords: plan draft, source structure, collision validation -->

[live] Workstream resolves Jira first, then creates the item through the same source-aware path as manual intake. Jira fields never bypass identifier, path, source or collision checks. Evidence: `web/src/features/workstream/NewWorkItemDialog.tsx:46`, `internal/item/writer/writer_test.go:187`.

## Not supported
<!-- chunkId: workspace-jira-workstream-reference-not-supported -->
<!-- keywords: Jira write, webhook, bidirectional sync -->

[live] The route manifest has issue and attachment reads, a connection test and an item's Jira refresh. None writes to Jira, and there is no webhook or synchronization endpoint. Evidence: `internal/server/api/gin_routes.go:288`, `internal/server/api/gin_routes.go:307`, `internal/server/api/gin_routes.go:318`.

## Known conflicts
<!-- chunkId: workspace-jira-workstream-reference-known-conflicts -->
<!-- keywords: plan screenshots, component names, stale plan -->

- "Plan screenshots show the current Jira screens." They predate Jira-first creation. The read-only boundary is the same.

## Related pages

See [[workspace-jira-workstream]] and [[workspace-ai-launch-reference]].
