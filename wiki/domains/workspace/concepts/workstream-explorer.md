---
slug: workspace-workstream-explorer
title: Workstream, Explorer, And Search
pageType: CONCEPT
topics: workstream, explorer, search, navigation, content viewer, drag and drop
summary: Workstream is the primary planning surface, with repository exploration, scoped search, preview, and editing embedded in an item's workspace.
sourceRef: |
  PM-005 (plan retired) | Search and navigation
  PM-006 (plan retired) | Shared content viewer
  PM-007 (plan retired) | Workspace Explorer
  PM-008 (plan retired) | Explorer productivity
  PM-009 (plan retired) | Scoped content search
  PM-010 (plan retired) | Explorer branch selection
  PM-011 (plan retired) | Primary navigation consolidation
  PM-012 (plan retired) | Workstream card movement
  PM-028 (plan retired) | Unified Workstream and Explorer
  KS-011 (plan retired) | The page
  KS-015 (plan retired) | The nav is ordered by attention and is short
lastVerified: 2026-12-26
---

# Workstream, Explorer, And Search

## One Planning Surface
<!-- chunkId: workspace-workstream-explorer-one-surface -->
<!-- keywords: board, status column, item workspace, drag -->

[live] Workstream is the main collection view. A structured item opens into Item Workspace. Evidence: `web/src/app/router.ts:8`, `web/src/features/item-workspace/PlanWorkspace.tsx:108`.

Cards group by workflow status. Dragging a card between columns does the same as the explicit status control.

## Explorer Is Context, Not A Destination
<!-- chunkId: workspace-workstream-explorer-context -->
<!-- keywords: embedded explorer, sources mode, all files, lazy tree -->

[live] The repository explorer is embedded in Item Workspace, with a configured-sources mode and an all-files mode. Evidence: `web/src/pages/WorkstreamExplorer.tsx:32`.

The tree loads directories lazily and offers Git state, path search, scoped content search, preview and guarded editing. It never changes the app's route context.

## Search Has Three Scopes
<!-- chunkId: workspace-workstream-explorer-search-scopes -->
<!-- keywords: quick switcher, path search, content search, ranking -->

[live] Search separates item navigation, path search and content search. Evidence: `internal/search/search_service.go:34`, `internal/search/content_search_service.go:47`.

- Global search drives the quick switcher and ranks structured items.
- Path search finds repository entries.
- Content search covers one item, configured sources, one workspace or all workspaces, as the calling surface decides.

## Shared Preview
<!-- chunkId: workspace-workstream-explorer-preview -->
<!-- keywords: markdown, image, html sandbox, source fallback -->

[live] One content viewer serves Workstream, Item Workspace, Explorer, Knowledge, the page of a plan on another branch and verification evidence. Evidence: `web/src/features/content-viewer/ContentViewer.tsx:15`.

It picks a safe view for Markdown, structured text, images, HTML and source. Large or unsupported content falls back to source. Repository content never runs in the app.

## The Left Nav
<!-- chunkId: workspace-workstream-explorer-left-nav -->
<!-- keywords: navigation, sidebar, conversations, manage workspaces, drawer -->

[live] The left nav has a **Workspace** section with Workstream, Agent Space and Knowledge, then **Conversations** where the server serves chats, then **Manage Workspaces**. It folds to icons, and the browser keeps that choice. A person drags its right edge to make it between 232 and 520 px wide, and a double click on the edge gives the usual 272 px back. The browser keeps the width. The drawer of a narrow window has its own width. Settings opens from the user menu. Evidence: `web/src/app/AppNavigation.tsx:37`, `web/src/App.tsx:105`, `web/src/App.tsx:231`, `web/src/app/useLeftNavWidth.ts:9`, `web/src/App.tsx:166`.

[live] A drag all the way in collapses a side panel, as its collapse button does, and a drag out opens it again. The panel collapses when the pointer passes the half between its collapsed width and its narrowest width. A collapsed panel keeps the width that it had. This holds for the left nav, the files panel and the inspector of the explorer and of an item's page, and the Workbench beside the Canvas. Evidence: `web/src/components/usePanelResize.ts:33`, `web/src/app/useLeftNavWidth.ts:20`, `web/src/features/workstream-explorer/useExplorerPanels.ts:30`, `web/src/features/canvas/CanvasWorkbench.tsx:172`.

[live] At a width of 1020 px or less, the left nav is a drawer over the page. The menu button in the header opens it and shows how many chats wait on the person. On a phone's Chat page that button is in the header of a pane, and the focus returns to the button that opened the drawer. The drawer closes with Escape, a click beside it, or a move to another page. It also closes when a row gives a pane of the Chat page the focus. Evidence: `web/src/app/useNarrow.ts:4`, `web/src/App.tsx:138`, `web/src/App.tsx:142`, `web/src/App.tsx:167`, `web/src/App.tsx:170`, `web/src/App.tsx:122`, `web/src/features/chat/PaneHeader.tsx:14`.

## Not supported
<!-- chunkId: workspace-workstream-explorer-not-supported -->
<!-- keywords: standalone explorer, snapshot mutation, global branch selector -->

[live] A standalone `/explorer` route, and a global branch snapshot that changes operational reads. Evidence: `web/src/app/router.ts:8`, `internal/search/search_service_test.go:61`.

## Known conflicts
<!-- chunkId: workspace-workstream-explorer-known-conflicts -->
<!-- keywords: kanban, explorer route, branches route -->

- "Kode Stream has Kanban, Explorer, Items and Branches pages." The pages are Workstream, Knowledge, Agent Space, Chat, Workspaces and Settings. Explorer lives inside Item Workspace. A plan on another branch opens on the plan page, read only.

## Related pages

See [[workspace-workstream-explorer-reference]], [[workspace-chat]] and [[workspace-branch-context]].
