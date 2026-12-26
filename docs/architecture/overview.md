# Kode Stream Architecture

A Go backend and a React frontend give workflow views over Git-backed planning content. This page covers system
boundaries, packages, data ownership and the main flows. Behavior details live in the [wiki](../../wiki/index.md).

## Principles

- Source content stays in Git. App state stays outside managed repositories.
- Repository writes are explicit, scoped and guarded.
- Cached indexes serve the board, search, explorer and graph.
- Transport concerns stay at the API boundary.
- Workspace content is untrusted input.
- Integrations are optional and isolated from core workflows.

## Server Settings

One binary serves every deployment. Four settings describe a server:

| Setting              | Values                                                                                        |
|----------------------|-----------------------------------------------------------------------------------------------|
| `KS_AUTH_MODE`       | `none` (the default): nobody signs in. `oauth2_proxy`: a server with sign-in                  |
| `KS_DISABLE`         | Comma-separated capabilities to turn off. `read` and `system` stay on                         |
| `KS_WORKSPACES_FILE` | Hosted workspaces the server clones. Works on every server. A server with sign-in requires it |
| `KS_ALLOWED_REMOTES` | Remotes an admin may add as hosted workspaces, beside the file. Empty adds none               |

The image sets a fifth, `KS_ENGINES`: the engines whose CLI it holds. A role, a session or a chat runs on no other. Unset,
as on a local server, every engine counts. See [the coding CLIs](../../deploy/headless-harness.md#the-coding-clis).

```mermaid
flowchart TD
  D[Choose the sign-in setting] --> N[A server nobody signs in to]
  D --> S[A server with sign-in]
  N --> Reg[Workspaces registered in the browser]
  N --> Hosted[Hosted workspaces from the workspaces file]
  S --> Hosted
  Hosted --> Harness[Harness runs in worktrees]
```

| Server                   | Runs on                                        | Workspaces                                                                       |
|--------------------------|------------------------------------------------|----------------------------------------------------------------------------------|
| A server without sign-in | User machine (Homebrew, local build or Docker) | Local paths, managed clones, and hosted workspaces when a workspaces file is set |
| A server with sign-in    | A container behind OAuth2Proxy                 | Hosted workspaces from the workspaces file                                       |

Every server keeps its own state in one store, a SQLite file in its data directory.

Capabilities decide what runs. `RuntimeConfig.Capabilities(role)` in `internal/system/runtime_config.go` turns every
capability on, removes the fixed set of a server with sign-in, removes `KS_DISABLE`, then applies the person's role.
Where nobody signs in, everyone is an admin. A hosted workspace takes what a server with sign-in takes, on every server. The
route policy in `internal/server/api/gin_routes.go` is the only gate. See the
[sign-in reference](../../wiki/platform/sign-in-reference.md) and the
[storage reference](../../wiki/platform/storage-reference.md).

Server diagrams and the store: [runtime](runtime/README.md). The classes that read the settings and open the store:
[deployment adapters](deployment-adapters.md).

## Code Layout

`cmd/` holds the composition root. `internal/` and `web/` hold the logic and every test. `internal/server` declares
`//go:embed all:frontend`, so one binary, one image and one Homebrew formula carry the whole product.

```text
              web/src/                          internal/
         (React frontend)          ai  audit  canvas  chat  cliprocess  common
                  │                e2eresult  filesystem  git  harness  item  jira
                  │                knowledge  navigation  runtime  search  server
                  │                storage  system  verification  workspace  workstream
                  │                                     │
                  │  npm run build → embedded           │
                  └──────────────────┬──────────────────┘
                                     ▼
                                   cmd/
                              kode-stream
                                     │
                     ┌───────────────┴───────────────┐
                     ▼                               ▼
              kode-stream image              Homebrew formula
       deploy/docker/image/kode-stream/      cmd/scripts/distribution/
```

`cmd/scripts/distribution/` holds release automation. CI runs it, so it stays beside the code it releases.

Gin lives only in `internal/server/api`. Domain packages take standard contexts and primitive parameters, never
framework request objects, so their tests need no server.

## Backend Packages

| Package                 | Role                                                                                                                 |
|-------------------------|----------------------------------------------------------------------------------------------------------------------|
| `cmd/kode-stream`       | Starts the server, runs diagnostics, checks a workspaces file and serves the chat tools of a turn                    |
| `internal/server`       | Wires services, resolves paths, serves the embedded frontend                                                         |
| `internal/server/api`   | Routes, middleware, request parsing and JSON responses                                                               |
| `internal/common`       | Errors, HTTP helpers and shared DTOs                                                                                 |
| `internal/filesystem`   | Guarded path validation, bounded reads and writes                                                                    |
| `internal/storage`      | The store: SQLite repositories, migrations and status                                                                |
| `internal/workspace`    | Registration, import, hosted workspaces, scanning, source settings, files                                            |
| `internal/workstream`   | Checkout board loading, commit-pinned branch review, filters                                                         |
| `internal/item`         | Item detail, Markdown writes, metadata, status, creation, refresh                                                    |
| `internal/search`       | Item search, content search and path search                                                                          |
| `internal/knowledge`    | Wiki indexing, graph, sync, reads and enrichment                                                                     |
| `internal/git`          | Status, fetch, pull, push, commit, branch create and switch                                                          |
| `internal/jira`         | Issue lookup, REST access, caching and guarded attachments                                                           |
| `internal/ai`           | Provider detection, settings, external launch, embedded sessions                                                     |
| `internal/verification` | Bounded verification jobs, status, checkpoints and artifacts                                                         |
| `internal/runtime`      | A workspace's runtime and browser automation settings, validated                                                     |
| `internal/e2eresult`    | Bounded parsing of E2E evidence                                                                                      |
| `internal/system`       | Config paths, native dialogs, path reveal, health, diagnostics                                                       |
| `internal/audit`        | Operation event append and query                                                                                     |
| `internal/navigation`   | Saved filters and recent items                                                                                       |
| `internal/canvas`       | Branch-scoped layouts, placements, references and projections                                                        |
| `internal/chat`         | Chats: turns, the link, the chat tools, requests. See [the chat page](../../wiki/domains/workspace/concepts/chat.md) |
| `internal/cliprocess`   | What it takes to run a coding CLI: its environment, process group and output. The chat and the harness share it      |
| `internal/harness`      | The engineering harness. See [the harness page](../../wiki/platform/harness.md)                                      |

## Frontend Areas

| Path                                   | Role                                                       |
|----------------------------------------|------------------------------------------------------------|
| `web/src/App.tsx`                      | Layout and top-level navigation                            |
| `web/src/app/useAppState.ts`           | Workspace, route, refresh, theme and stale state           |
| `web/src/shared/api`                   | Fetch wrapper and endpoint methods                         |
| `web/src/pages/WorkstreamPage.tsx`     | Board, cards, filters, intake and preview drawer           |
| `web/src/pages/ChatPage.tsx`           | Up to three panes, each a chat or a Claude session         |
| `web/src/pages/WorkspacesPage.tsx`     | Workspace setup, import, edit, delete, scan, reveal        |
| `web/src/pages/ItemWorkspacePage.tsx`  | Files, preview, editor, diff, metadata, Jira, Git tools    |
| `web/src/pages/WorkstreamExplorer.tsx` | Embedded tree, file editor, content search, inspector      |
| `web/src/pages/CanvasPage.tsx`         | Agent Space: the Sessions view and the Canvas              |
| `web/src/pages/KnowledgePage.tsx`      | Knowledge: wiki pages and the link graph                   |
| `web/src/pages/SettingsPage.tsx`       | Defaults, storage, AI and harness settings                 |
| `web/src/features/*`                   | Feature modules                                            |
| `web/src/shared/*`                     | Reusable API, domain and UI code                           |

Shared modules never import pages. Pages compose feature and shared modules.

Of the harness, `internal/chat` imports only its `domain` package. `internal/server` connects the chat's ports to the
harness, the search, the items, the wiki and the workspace registry.

A chat's turn runs without Claude Code's feature flags (`internal/chat/adapters/claudecode/tools.go`). They can change
the system prompt between two turns, and the next turn then pays for the whole conversation again.

The left nav and the page **All conversations** list the chats together with the **Claude sessions**, the person's own
Claude Code conversations from a terminal or Claude Desktop. `internal/ai` reads the sessions from Claude Code's
transcripts and its registry of live processes, and `internal/chat` adds the workspace. Kode Stream stores nothing
about them. A person continues one as a chat, whose first turn forks it: the chat has the history, and the session
stays as it was. See [the chat page](../../wiki/domains/workspace/concepts/chat.md).

## Data Ownership

| Owner      | Examples                                                                                        | Write policy                               |
|------------|-------------------------------------------------------------------------------------------------|--------------------------------------------|
| App state  | Workspace registry, indexes, audit, UI settings, Canvas placements, safe session records, chats | Kode Stream writes to the store            |
| Repository | Markdown, metadata, wiki pages, Git history                                                     | Written only through explicit user actions |

Indexes are derived, and a scan rebuilds them. Canvas stores only layout. It resolves labels, Git state, verification
and process availability from their owners on read.

## Item Discovery

The scanner evaluates each configured source in this order:

1. Source mappings: rules in `.kode-stream/workspace-settings.yaml` whose `fields.source` names the source, else
   `workspace-settings.yaml` inside the source.
2. Structured item folders.
3. Freestyle Markdown docs.

Metadata precedence:

1. `plan.yaml`
2. Source mapping fields and README heading
3. README heading and inferred status
4. Folder names and fallback defaults

Workflow statuses are `draft`, `in_progress`, `review`, `done` and `unsorted`.

## Core Flows

```text
Scan
  -> validate workspace configuration and read configured sources
  -> apply source mappings, parse metadata, headings, Markdown and Git metadata
  -> update derived indexes; report warnings without blocking valid items

Load an operational page
  -> resolve the current checkout and commit
  -> reuse the branch index if commit, source configuration hash and working-tree hash match
  -> otherwise replace the branch rows in one transaction

Write
  -> validate workspace, item, file identity, path scope and content hash
  -> write, rescan affected data, refresh open views

Answer a chat message
  -> read the chat's link and level, start one headless Claude Code process: in the chat's own directory when it only
     reads, else in the checkout
  -> stream its text and tool calls to the open pages; the chat tools call back over loopback
  -> hold a question open for the person, and write the answer to the process
  -> save the state and the usage; the text stays in Claude Code's transcript
```

Plans on other branches and the shared workspace mutation lock are in the
[checkout reference](../../wiki/domains/workspace/reference/branch-context-reference.md). Wiki taxonomy is in the
[taxonomy reference](../../wiki/domains/knowledge/reference/wiki-taxonomy-reference.md).

## API Structure

| Family       | Scope                                                                                          |
|--------------|------------------------------------------------------------------------------------------------|
| Health/audit | Health checks and recent operation events                                                      |
| Navigation   | Saved filters and recent items                                                                 |
| System       | Config paths, native pickers, path reveal, diagnostics                                         |
| State/search | App state, item search, content search, AI settings, capabilities                              |
| Workspace    | Workspace CRUD, import, scan, runtime, source settings, files, tree, search                    |
| Item         | Item detail, files, writes, metadata, status, diff, Jira, verification                         |
| Knowledge    | Wiki reads, graph, rescan, sync, enrichment                                                    |
| Verification | Job creation, checkpoint ingest, status, artifacts, reruns                                     |
| Git          | Status, activity, branches, fetch, pull, push, commit, branch operations                       |
| Streaming    | Workspace creation events and embedded session channels                                        |
| Canvas       | Default resolution, branch-scoped projections, placements, viewport                            |
| Harness      | Tasks, runs, approvals, settings, events, bot routes                                           |
| Chat         | Chats, messages, levels, questions, stop, turns, events, timeline, tool calls, Claude sessions |

The [API transport reference](../../wiki/platform/api-transport-reference.md) covers middleware and error codes.

## Safety

- File access stays inside registered workspace sources.
- Path traversal, `.git` access and symlink escapes are rejected.
- Markdown writes need the expected content hash.
- Previews sanitize or escape workspace content.
- Git commits stage only selected paths.
- Credentials, prompts and terminal content never enter managed repositories or SQL. Of a chat's conversation,
  the store keeps only the title, by default the first line of its first message.
- A new chat reads the workspace it is linked to and changes nothing. A person can raise its level, and the agent then
  works on the checkout: it asks before each edit (`ask`), asks only for commands and files outside the checkout
  (`edit`), or proposes and changes nothing (`plan`). A level above `read` needs the capability `ai` and a workspace
  that is not hosted. The capabilities `chat` and `ai` are off on a server with sign-in.
