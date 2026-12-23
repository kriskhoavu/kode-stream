---
slug: workspace-lifecycle
title: Workspace Lifecycle And Safe Changes
pageType: CONCEPT
topics: workspace registration, import, source structure, editing, git, safety
summary: Workspaces enter Kode Stream through local registration, managed cloning, or import, then expose guarded content and Git changes against the current checkout.
sourceRef: |
  PM-001 (plan retired) | Read-only workspace model
  PM-002 (plan retired) | Guarded editing and Git operations
  PM-004 (plan retired) | Reliability and safety model
  PM-014 (plan retired) | Source structure proposals
  PM-016 (plan retired) | Remote clone registration
  PM-024 (plan retired) | Existing workspace import
  PM-044 (plan retired) | Sources say where they show
  KS-011 (plan retired) | A chat belongs to at most one workspace
lastVerified: 2026-12-22
---

# Workspace Lifecycle And Safe Changes

## Ways A Workspace Enters The Application
<!-- chunkId: workspace-lifecycle-registration -->
<!-- keywords: local path, remote clone, registry import, managed root, add workspace, hosted, allowed remotes -->

[live] A workspace is registered from an existing local path, cloned from a Git URL into a managed root, or imported from another Kode Stream registry file. Evidence: `internal/workspace/workspace_lifecycle_service.go:46`, `internal/workspace/workspace_import_service.go:26`.

Registering, importing and removing a workspace need the `workspace_registration` capability. A server with sign-in turns it off. Its workspaces come from the workspaces file, and an admin adds more from the allowed remotes. See [[platform-sign-in-reference]].

[live] **Add workspace** on the Workspaces page is one form on every server. Where people register, it takes a local path, a Git URL or a registry file to import. On a server with sign-in an admin gives a Git URL of the allowed remotes, the other two choices are off, and the server clones and hosts the workspace. The form's second step connects Jira: a whole connection where people register, and a Jira integration of the server with a project key on a server with sign-in. Evidence: `web/src/pages/WorkspacesPage.tsx:76`, `web/src/pages/WorkspacesPage.tsx:331`, `web/src/features/workspaces/HostedWorkspaces.tsx:67`.

A managed clone records its origin and managed root, so removal can tell Kode Stream's clone from a user's checkout. Import starts with a preview of candidates, duplicates and invalid records. A person then picks which to register.

[live] Removing a workspace keeps the chats that were linked to it. They go to No Workspace. Evidence: `internal/storage/sqlite_workspace_repository.go:219`, `internal/storage/sqlite_chat_repository.go:185`. See [[workspace-chat]].

## Source Structure Becomes Workspace Policy
<!-- chunkId: workspace-lifecycle-source-structure -->
<!-- keywords: source proposal, plan roots, item paths, preview -->

[live] Kode Stream proposes a source structure from the scanned repository. A person previews it, then accepts, replaces or resets it per workspace. Evidence: `internal/common/models/source_structure.go:3`.

The accepted settings say where items are found and how new item paths and fields are made. They are configuration, not a copy of repository content.

[live] Each source says where it shows: Workstream, Knowledge or both, set by its **Shown in** ticks on the workspace page. A source without a choice takes a default: `plans` shows in Workstream, `wiki` in Knowledge, any other folder in both. The board scans only Workstream sources, and Knowledge reads only Knowledge sources. Evidence: `internal/common/models/workspace_source.go:45`, `internal/knowledge/detector.go:55`, `internal/workspace/workspace_file_service.go:294`, `web/src/features/workspaces/WorkspaceDetailSections.tsx:65`.

## Changes Stay Attached To The Checkout
<!-- chunkId: workspace-lifecycle-safe-changes -->
<!-- keywords: file save, revert, commit, audit history -->

[live] File saves, reverts, commits, synchronization and branch switches go through workspace-aware services. No arbitrary filesystem or Git command runs. Evidence: `internal/item/item_service.go:165`, `internal/git/git_service.go:338`.

Dirty-tree and synchronization conflicts return recovery details. Workspace history records each outcome. Branch review is a separate read-only context: see [[workspace-branch-context]].

## Not supported
<!-- chunkId: workspace-lifecycle-not-supported -->
<!-- keywords: arbitrary path, implicit checkout, destructive cleanup -->

[live] Writes outside configured sources, implicit branch switches and destructive cleanup of a user-owned repository. Evidence: `internal/item/writer/paths.go:27`, `internal/workspace/workspace_lifecycle_service.go:86`.

## Known conflicts
<!-- chunkId: workspace-lifecycle-known-conflicts -->
<!-- keywords: read-only mvp, kanban board, legacy screens -->

- "Kode Stream is read-only, with a Kanban board." It edits through guarded actions, and its surfaces are Workstream and Item Workspace.

## Related pages

See [[workspace-lifecycle-reference]] and [[workspace-workstream-explorer]].
