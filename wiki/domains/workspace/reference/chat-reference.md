---
slug: workspace-chat-reference
title: Chat Reference
pageType: REFERENCE
topics: chat, api, server-sent events, chat tools, claude code, storage
summary: Reference for the Chat API and its error codes, the list of Claude sessions, the stream events, the chat tools and their refusals, the arguments of a turn and of a fork, the facts about Claude Code that a chat rests on, the two tables, the settings, and what stays after a delete.
sourceRef: |
  KS-011 (plan retired) | One engine process per turn
  KS-011 (plan retired) | The chat tools
  KS-011 (plan retired) | What the store keeps
  KS-011 (plan retired) | Engine Facts
  KS-011 (plan retired) | Settings
  KS-011 (plan retired) | A chat reads. Changes go through tasks
  KS-012 (plan retired) | A Claude session is listed, not owned
  KS-012 (plan retired) | Continue makes a fork
  KS-012 (plan retired) | Whether a session runs is a hint
  KS-012 (plan retired) | A fork chat counts its own cost
  KS-012 (plan retired) | What the store keeps
  KS-012 (plan retired) | Engine Facts
  KS-012 (plan retired) | What a long fork costs
  KS-012 (plan retired) | Not proven
lastVerified: 2026-12-23
---

## Routes
<!-- chunkId: workspace-chat-reference-routes -->
<!-- keywords: chat api, sessions, messages, stop, turns -->

[live] Every route is under `/api` and needs the capability `chat`, reads included. Evidence: `internal/server/api/gin_routes.go:202`, `internal/server/api/gin_routes.go:397`.

| Route                                  | Takes                                      | Answers                                                                           |
|----------------------------------------|--------------------------------------------|-----------------------------------------------------------------------------------|
| `GET /chat/sessions`                   | Nothing                                    | The person's chats, last active first                                             |
| `POST /chat/sessions`                  | Optional `fromClaudeSession`, a session id | 201 and the new chat. With an id, a chat that continues that Claude session       |
| `GET /chat/sessions/{id}`              | Nothing                                    | The chat                                                                          |
| `PATCH /chat/sessions/{id}`            | `title`, `workspaceId` or both             | The chat. `workspaceId: null` removes the link                                    |
| `DELETE /chat/sessions/{id}`           | Nothing                                    | 204                                                                               |
| `POST /chat/sessions/{id}/messages`    | `text`, at most 256 KB                     | 202 and the chat, which now answers                                               |
| `POST /chat/sessions/{id}/stop`        | Nothing                                    | The chat, after the process ended                                                 |
| `GET /chat/sessions/{id}/turns`        | `before`, `limit` (at most 50)             | `turns` in order, and `before`: the cursor of older entries, 0 when none is older |
| `GET /chat/sessions/{id}/events`       | `Last-Event-ID`                            | Server-sent events                                                                |
| `GET /chat/sessions/{id}/timeline`     | Nothing                                    | `events`: links, unlinks and created requests, oldest first                       |
| `GET /chat/sessions/{id}/notes`        | Nothing                                    | `notes`: the chat's notes, the lowest on the board first                          |
| `PUT /chat/sessions/{id}/notes`        | `notes`: the whole board                   | `notes` as stored. A board that breaks a limit is refused whole with 400          |
| `GET /chat/tasks/{taskId}`             | Nothing                                    | The person's chat that created the task                                           |
| `GET /chat/claude-sessions`            | Nothing                                    | The person's Claude sessions, last active first                                   |
| `GET /chat/claude-sessions/{id}/turns` | `before`, `limit` (at most 50)             | A page of the session's text, in the shape of a chat's `turns`                    |
| `POST /chat/tools/call`                | `tool`, `arguments`, a turn's bearer token | `text`                                                                            |

Evidence: `internal/server/api/chat_controller.go:84`, `internal/server/api/chat_controller.go:91`, `internal/server/api/chat_controller.go:234`, `internal/server/api/chat_controller.go:113`, `internal/server/api/chat_controller.go:223`, `internal/chat/chat.go:44`, `internal/chat/service.go:21`.

[live] A chat is `id`, `title`, `engine`, `state`, `failure`, `workspace` (`id`, `name`, `linkedBy`), `tasks`, `turns`, `usage`, `transcriptMissing`, `createdAt` and `updatedAt`. `state` is `idle`, `answering`, `interrupted` or `failed`. `failure` is `engine_error`, `no_result` or `timeout`. `linkedBy` is `person` or `agent`. A chat that continues a Claude session also has `origin`: `session`, its id, and `source`. Evidence: `internal/chat/chat.go:17`, `internal/chat/chat.go:31`, `internal/chat/chat.go:47`, `internal/chat/chat.go:78`.

[live] Each entry of `tasks` is `id`, `key`, `gate`, `stage` and `working`. The harness computes all but the `id` on each read. Evidence: `internal/chat/tasks.go:59`, `internal/server/chat_tasks.go:52`.

[live] The entries of a running turn are not in `turns`, because the stream carries that turn from its start. Evidence: `internal/chat/service.go:191`.

[live] A chat belongs to one owner. Another person's chat answers 404. A server without sign-in has one owner, `local`. Evidence: `internal/chat/ports.go:10`, `internal/server/api/chat_controller.go:36`.

## Error Codes
<!-- chunkId: workspace-chat-reference-errors -->
<!-- keywords: turn_running, turn_limit, engine_unavailable, already_linked, not_linked -->

[live] An error body holds `error`, `code` and, where a person can act on it, `recoveryHint`. Evidence: `internal/server/api/chat_controller.go:43`.

| Status | Code                 | When                                                                                                                    |
|--------|----------------------|-------------------------------------------------------------------------------------------------------------------------|
| 400    | `invalid_request`    | An empty or too long message, an unknown workspace, an empty change, wrong tool arguments, a `before` that is no cursor |
| 401    | `unauthorized`       | A tool call without the token of a running turn                                                                         |
| 403    | `forbidden`          | A tool call from another computer                                                                                       |
| 403    | `forbidden`          | The link names a hosted workspace: "a hosted workspace takes no chat action"                                            |
| 403    | `other_workspace`    | A tool read an item of a workspace the chat is not linked to                                                            |
| 403    | `other_chat`         | A tool asked for a task that this chat did not create                                                                   |
| 404    | `not_found`          | No such chat, or a chat of another person                                                                               |
| 404    | `not_found`          | The list of Claude sessions does not hold the id: "no Claude session has this id"                                       |
| 404    | `nothing_found`      | A tool asked for an item, a file, a page or a task that does not exist                                                  |
| 409    | `turn_running`       | The chat still answers                                                                                                  |
| 409    | `turn_limit`         | As many chats answer as the settings allow                                                                              |
| 409    | `already_linked`     | The agent tried to link a chat that has a workspace                                                                     |
| 409    | `not_linked`         | A tool needs a workspace, and the chat has none                                                                         |
| 413    | `request_too_large`  | The body is over 512 KB, or over 128 KB for a tool call                                                                 |
| 500    | `internal`           | Anything else                                                                                                           |
| 503    | `engine_unavailable` | The Claude provider is off, not installed or on a profile that cannot run, or the server is stopping                    |

Evidence: `internal/server/api/chat_controller.go:52`, `internal/server/api/chat_controller.go:250`, `internal/chat/claude_sessions.go:14`, `internal/server/api/chat_controller.go:23`, `internal/server/api/response_helpers.go:34`, `internal/ai/ai_chat_settings.go:51`, `internal/chat/turn.go:55`.

## Claude Session List
<!-- chunkId: workspace-chat-reference-claude-sessions -->
<!-- keywords: entrypoint, procstart, registry, transcript scan, origin source -->

[live] A Claude session is `id`, `title`, `source` (`desktop` or `cli`), `directory`, `parentId`, `workspace` (`id`, `name`), `state` (`working` or `open`), `messages` and `updatedAt`. `parentId`, `workspace` and `state` are absent when there is none. Evidence: `internal/chat/claude_sessions.go:26`.

[live] The server scans every folder under `<config dir>/projects` for transcripts with a UUID as name that changed in the last 14 days, newest file first, until it has 50 sessions. The configuration directory is `CLAUDE_CONFIG_DIR`, else `~/.claude`. A scan is kept per file until its size or time changes. Evidence: `internal/ai/claude_sessions.go:107`, `internal/ai/claude_transcripts.go:82`, `internal/ai/claude_transcripts.go:178`, `internal/ai/claude_transcript_scan.go:27`.

| Field       | Comes from                                                                                                       |
|-------------|------------------------------------------------------------------------------------------------------------------|
| `title`     | The name the person gave in the registry, else the title in the transcript, else the first line the person wrote |
| `source`    | `desktop` when the transcript's `entrypoint` is `claude-desktop`, else `cli`                                     |
| `directory` | The first `cwd` of the transcript                                                                                |
| `workspace` | The workspace whose real path is the directory. A hosted workspace does not count                                |
| `state`     | The registry                                                                                                     |
| `parentId`  | Claude Desktop's record of the session, when the list holds the session that started it                          |
| `messages`  | The text turns of both sides                                                                                     |
| `updatedAt` | The time of the transcript's last line                                                                           |

Evidence: `internal/ai/claude_sessions.go:65`, `internal/ai/claude_transcript_scan.go:52`, `internal/server/chat.go:74`, `internal/chat/claude_sessions.go:68`, `internal/ai/claude_registry.go:68`.

- The scan leaves out a transcript in `<data dir>/chats` or in the harness's worktree root, one that a session record names, one whose `entrypoint` is `sdk-cli`, and one without a message. Clones in the data directory are listed. Evidence: `internal/server/chat.go:96`, `internal/ai/claude_sessions.go:142`, `internal/ai/claude_sessions.go:147`.
- The scan leaves out a session whose record in Claude Desktop has `isArchived` set, before it counts the 50. Its page then answers as for an id that is not listed. Evidence: `internal/ai/claude_sessions.go:142`, `internal/ai/claude_sessions.go:88`.
- When two project folders hold one id, the file that changed last is the session. Evidence: `internal/ai/claude_sessions.go:105`.
- An id never becomes a path. The server looks it up in its own scan. Evidence: `internal/ai/claude_sessions.go:83`.

[live] The **registry** is `<config dir>/sessions/<pid>.json`, one file per live Claude Code process. An entry counts only when the start that `LC_ALL=C TZ=UTC ps -o pid=,lstart=` gives for its process equals its `procStart`, because a killed process leaves its file behind. `busy` gives `working`, and any other status `open`. Kode Stream opens no key file and no socket of the registry. On Windows there is no state. Evidence: `internal/ai/claude_registry.go:78`, `internal/ai/claude_registry.go:58`, `internal/ai/claude_registry.go:110`.

[live] **Claude Desktop's records** are the files `local_<id>.json` under `Claude/claude-code-sessions` in the person's configuration directory, which is `~/Library/Application Support` on macOS. Kode Stream reads four fields of a record: `sessionId`, `cliSessionId`, which is the id of the transcript, `isArchived` and `spawnedFrom.sessionId`. It keeps what a record said until the file's size or time changes, and it writes nothing there. A session whose chain of parents comes back to itself has no parent. Evidence: `internal/ai/claude_desktop.go:14`, `internal/ai/claude_desktop.go:36`, `internal/ai/claude_desktop.go:88`, `internal/ai/claude_desktop.go:144`.

[live] The browser reads the list once, and again when the window becomes visible. It polls every 15 seconds only while the section is open or a session's page is. Evidence: `web/src/features/chat/useClaudeSessions.ts:22`, `web/src/features/chat/useClaudeSessions.ts:33`.

## Stream Events
<!-- chunkId: workspace-chat-reference-events -->
<!-- keywords: sse, last-event-id, started, text, tool -->

[live] One stream serves a page while the chat is open, over all its turns. Each event is `data:` with a JSON object that has a `type`. A keepalive goes out every 15 seconds, and the server ends a stream after 10 minutes, so the browser connects again. Evidence: `internal/server/api/chat_controller.go:259`, `internal/server/api/harness_sse.go:18`.

| Type      | Holds                                                                |
|-----------|----------------------------------------------------------------------|
| `chat`    | The chat when the stream opens. It is always first                   |
| `started` | The person's message                                                 |
| `text`    | The next part of the answer                                          |
| `tool`    | One tool call in words, with the files it names                      |
| `link`    | A change of the link during the turn, with the chat                  |
| `task`    | A request that the agent created in this turn, with the chat         |
| `ended`   | The chat, the turn's usage, and `stopped` or `error` when they apply |

Evidence: `internal/chat/stream.go:17`, `internal/chat/stream.go:34`.

[live] An event's id is `<turn>:<number>`. After a reconnect, `Last-Event-ID` continues a turn that still runs. Events live in memory until the turn ends. After that, the transcript is the only source. Evidence: `internal/chat/stream.go:34`, `internal/chat/stream.go:146`.

[live] The list of chats has no stream. The browser reads it every 3 seconds while a chat works, every 15 seconds otherwise, and when the harness moves. Evidence: `web/src/features/chat/useChats.ts:7`, `web/src/features/chat/useChats.ts:55`.

## Chat Tools
<!-- chunkId: workspace-chat-reference-tools -->
<!-- keywords: mcp, list_workspaces, link_workspace, search_items, read_item -->

[live] The **chat tools** are an MCP server named `kode-stream`. Claude Code starts it for each turn as the command `kode-stream chat-tools`, and it calls `POST /api/chat/tools/call`. The agent sees a refusal as the tool's result. Evidence: `internal/chat/chattools/chattools.go:19`, `internal/chat/chattools/chattools.go:140`, `cmd/kode-stream/main.go:57`.

| Tool              | Takes                   | Does                                                                     | Refuses                                                  |
|-------------------|-------------------------|--------------------------------------------------------------------------|----------------------------------------------------------|
| `list_workspaces` | Nothing                 | Lists each workspace that is not hosted, with its id and folders         | Nothing                                                  |
| `link_workspace`  | `workspaceId`           | Links the chat                                                           | A chat that has a workspace, an unknown id               |
| `search_items`    | `query`                 | Finds at most 20 plans and tasks                                         | A chat without a workspace, a query over 200 characters  |
| `read_item`       | `item`, optional `file` | Reads an item's facts, its file list and one file, by default its README | A chat without a workspace, an item of another workspace |
| `search_wiki`     | `query`                 | Finds at most 20 wiki pages                                              | A chat without a workspace, a query over 200 characters  |
| `read_wiki_page`  | `slug`, optional `root` | Reads one wiki page                                                      | A chat without a workspace                               |
| `create_request`  | `title`, `text`         | Creates a request in the linked workspace                                | A chat without a workspace, a text over 16 KB            |
| `get_task`        | `task`, a key or an id  | Reads a task's run, its waiting gates and its text                       | A task that this chat did not create                     |

Evidence: `internal/chat/tools.go:131`, `internal/chat/tools.go:16`, `internal/chat/tools.go:271`, `internal/chat/tools.go:333`, `internal/chat/tasks.go:98`, `internal/chat/tasks.go:143`, `internal/harness/domain/entities.go:66`.

- Every argument is a text, and an unknown argument is refused. A result is cut at 48 KB, with a line that says so. Evidence: `internal/chat/tools.go:271`, `internal/chat/tools.go:475`.
- The same title and text twice in one turn create one request, because the CLI may repeat a call that got no answer. Evidence: `internal/chat/tasks.go:121`.
- `create_request` and `get_task` are left out on a server whose harness is off. Evidence: `internal/chat/tools.go:208`.
- A search with several words that finds nothing looks for each word alone. Evidence: `internal/server/chat_library.go:85`.

[live] Each turn has a token of 32 random bytes. It names the turn's own chat, so a call names no chat. It lives in memory, reaches the process in its environment only, and stops working when the turn ends. The route also takes calls from this computer only. Evidence: `internal/chat/tools.go:220`, `internal/chat/tools.go:226`, `internal/chat/adapters/claudecode/tools.go:38`, `internal/server/api/chat_controller.go:169`.

[live] A server bound to one address of a network, neither loopback nor every address, gives its chats no chat tools. Such a chat still reads the files of a workspace that a person links. Evidence: `internal/server/chat_library.go:22`, `internal/chat/brief.go:24`.

## The Turn's Arguments
<!-- chunkId: workspace-chat-reference-arguments -->
<!-- keywords: claude, stream-json, setting-sources, dontask, add-dir -->

[live] A turn runs `claude` in the chat's directory. The message goes in on standard input, never as an argument. A message that starts with `/` gets a space before it, so the CLI does not take it as a command. Evidence: `internal/chat/adapters/claudecode/claudecode.go:43`, `internal/chat/adapters/claudecode/claudecode.go:74`, `internal/chat/adapters/claudecode/claudecode.go:100`.

| Argument                                                                     | Why                                                                      |
|------------------------------------------------------------------------------|--------------------------------------------------------------------------|
| `-p --output-format stream-json --verbose --include-partial-messages`        | One process per turn, with the answer as it is written                   |
| `--setting-sources project`                                                  | The person's own settings, hooks and rules stay out                      |
| `--strict-mcp-config`                                                        | No MCP server but the chat tools                                         |
| `--permission-mode dontAsk`                                                  | What is not allowed is refused, with no prompt                           |
| `--tools Read,Grep,Glob`                                                     | No other built-in tool exists for the chat                               |
| `--model <model>`                                                            | Only when the settings name one                                          |
| `--append-system-prompt <brief> --system-prompt-snapshot off`                | The brief of this turn. Without the second, a resume keeps the first one |
| `--add-dir <workspace>`                                                      | Only for a linked chat whose directory exists                            |
| `--mcp-config <chat dir>/chat-tools.json --allowedTools mcp__kode-stream__…` | The chat tools, allowed by name                                          |
| `--session-id <new>`                                                         | The first turn of a chat starts its conversation                         |
| `--resume <session> --fork-session --session-id <new>`                       | The first turn of a chat that continues a Claude session forks it        |
| `--resume <new>`                                                             | Every later turn continues the chat's own conversation                   |

Evidence: `internal/chat/adapters/claudecode/claudecode.go:45`, `internal/chat/adapters/claudecode/claudecode.go:64`, `internal/chat/adapters/claudecode/claudecode.go:67`.

[live] No arguments of a chat resume a Claude session without `--fork-session`, and a test holds that. Only the first turn forks. A chat that loses its own text later starts an empty conversation, not a second fork. Evidence: `internal/chat/adapters/claudecode/claudecode_test.go:75`, `internal/chat/turn.go:161`, `internal/chat/origin_test.go:129`.

[live] No list of allowed tools names `Read`, `Grep` or `Glob`: a bare `Read` there would open every file the server can read. They reach the chat's directory and the added one. Evidence: `internal/chat/adapters/claudecode/claudecode.go:22`, `scripts/chat-engine-facts.sh:581`.

[live] The process gets `PATH`, `HOME`, `USER`, `LANG`, `TMPDIR`, `CLAUDE_CONFIG_DIR`, the proxy variables, `SSL_CERT_FILE`, the Claude provider's profile, the turn's token and `CLAUDE_CODE_DISABLE_FEATURE_FLAGS=1`. It gets nothing else of the server's environment. Evidence: `internal/chat/adapters/claudecode/claudecode.go:27`, `internal/cliprocess/cliprocess.go:18`, `internal/chat/adapters/claudecode/tools.go:60`.

[live] Without that variable, a feature flag of Claude Code can change between two turns and add or remove a line of its system prompt. The next turn then writes the whole conversation to the prompt cache again, at the price of new text. A profile that sets the variable to an empty value turns the flags on again. Evidence: `internal/chat/adapters/claudecode/tools.go:20`, `internal/chat/adapters/claudecode/claudecode_test.go:149`, `scripts/chat-engine-facts.sh:710`.

[live] A change of the link changes the brief, so the next turn writes the conversation to the cache once more. The turns after it read it from there. The first turn of a fork writes the session's history too, because a chat's system prompt is not the session's. Evidence: `internal/chat/brief.go:43`, `internal/chat/adapters/claudecode/claudecode.go:56`.

[live] `chat-tools.json` names the token's variable and never the token. The turn removes the file when it ends. Evidence: `internal/chat/adapters/claudecode/tools.go:38`.

[live] `scripts/chat-engine-facts.sh` checks these facts against the installed Claude Code. It runs real turns, so it costs a few cents and is not part of `make verify`. Evidence: `scripts/chat-engine-facts.sh:16`.

## What A Chat Rests On
<!-- chunkId: workspace-chat-reference-engine-facts -->
<!-- keywords: engine facts, claude code version, cleanupPeriodDays, added directory rules, skills -->

[live] Every chat rests on eight facts about Claude Code, 1 to 7 and 22 of the script. The script proves each one with the real CLI, and all eight hold on Claude Code 2.1.352. A new version of the CLI can change one, and the script then fails that fact. Chats that continue a Claude session rest on more, in the next section.

| Fact                                                            | What makes it hold                        |
|-----------------------------------------------------------------|-------------------------------------------|
| `--resume` continues a conversation after its process ended     | `--session-id` on the first turn          |
| `Read`, `Grep` and `Glob` reach an added directory              | `--add-dir`, `--tools "Read,Grep,Glob"`   |
| A tool outside the list is refused in `-p` mode, with no prompt | `--tools`, `--permission-mode dontAsk`    |
| A file for one turn adds one MCP server and loads no other      | `--mcp-config`, `--strict-mcp-config`     |
| `stream-json` carries text as it is written, and each tool call | `--verbose`, `--include-partial-messages` |
| A resumed conversation takes the new turn's brief               | `--system-prompt-snapshot off`            |
| `${NAME}` in the MCP file comes from the CLI's environment      | `env` of the server in `--mcp-config`     |
| A later turn reads the conversation from the prompt cache       | `CLAUDE_CODE_DISABLE_FEATURE_FLAGS=1`     |

Evidence: `scripts/chat-engine-facts.sh:573`, `scripts/chat-engine-facts.sh:579`, `scripts/chat-engine-facts.sh:585`, `scripts/chat-engine-facts.sh:595`, `scripts/chat-engine-facts.sh:601`, `scripts/chat-engine-facts.sh:610`, `scripts/chat-engine-facts.sh:614`, `scripts/chat-engine-facts.sh:710`.

[live] The script also reports what these facts leave open. Evidence: `scripts/chat-engine-facts.sh:735`.

- Without `--tools`, Claude Code offers `Read` and a shell, and no `Grep` or `Glob`. `--tools` removes every other built-in tool and does not touch MCP tools, so `--allowedTools` names each chat tool.
- A turn can add a directory to a conversation that started without it.
- Claude Code removes a transcript 30 days after its last change. `cleanupPeriodDays` in its settings changes that, and `--settings '{"cleanupPeriodDays":<days>}'` sets it for one process only. A process removes the old transcripts of every project in its configuration directory, by its own setting.
- The `CLAUDE.md` of an added directory does not load, unless `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1` is set. Kode Stream does not set it: a workspace's file is data, and the brief names the guide files for the agent to read.
- The skills of an added directory are listed, but an agent needs the `Skill` tool to use one, and a chat does not have it.

## What A Fork And The List Rest On
<!-- chunkId: workspace-chat-reference-session-facts -->
<!-- keywords: fork-session, registry file, second process, copied transcript, long session -->

[live] Facts 8 to 21 of the script are about Claude sessions. They hold on Claude Code 2.1.352 on macOS. The format of `procStart` on Linux is not proven, and another format costs only the state. Evidence: `scripts/chat-engine-facts.sh:618`.

| Fact                                                                                                                                 | What rests on it                                                        | Check                              |
|--------------------------------------------------------------------------------------------------------------------------------------|-------------------------------------------------------------------------|------------------------------------|
| A fork from another directory has the session's history and leaves the session's transcript as it was                                | **Continue in Kode Stream**                                             | `scripts/chat-engine-facts.sh:618` |
| A later `--resume` from the fork's directory goes on with the fork                                                                   | Every later turn                                                        | `scripts/chat-engine-facts.sh:625` |
| A fork has the caller's tools and permission mode                                                                                    | The chat's rights                                                       | `scripts/chat-engine-facts.sh:629` |
| The fork's transcript holds the earlier turns, with their times                                                                      | The history after the first turn                                        | `scripts/chat-engine-facts.sh:633` |
| A fork works in the middle of the session's turn                                                                                     | **Continue in Kode Stream** on a working session                        | `scripts/chat-engine-facts.sh:642` |
| Nothing refuses a second process on a held session, and the second process's turn is lost                                            | A chat never resumes in place                                           | `scripts/chat-engine-facts.sh:649` |
| A second file with the session's id makes a resume and a fork from another directory fail, and the refused fork leaves no transcript | A chat never copies a transcript, and a refused fork can be tried again | `scripts/chat-engine-facts.sh:657` |
| The registry has a file per live process, with the session's id and `busy` or `idle`                                                 | **Working** and **Open**                                                | `scripts/chat-engine-facts.sh:665` |
| `procStart` is what `ps` says of the process                                                                                         | An entry of a dead process does not count                               | `scripts/chat-engine-facts.sh:669` |
| The file goes when the process ends on SIGTERM, and stays after `kill -9`                                                            | The comparison of the start times                                       | `scripts/chat-engine-facts.sh:675` |
| Each line of a person's turn names `cwd`, `sessionId`, `entrypoint` and `version`                                                    | The directory and the source                                            | `scripts/chat-engine-facts.sh:679` |
| A fork's cost starts with the session's. `model_usage_since_last_result` is the turn's own                                           | The chat's cost                                                         | `scripts/chat-engine-facts.sh:684` |
| A fork's first turn takes the brief, the added directory and the chat tools                                                          | A linked chat from its first message                                    | `scripts/chat-engine-facts.sh:697` |
| A fork whose first turn was cut goes on under its own id, with the history                                                           | A stopped first reply                                                   | `scripts/chat-engine-facts.sh:704` |

[live] With `--long`, the script also forks a session of about 200,000 tokens. Evidence: `scripts/chat-engine-facts.sh:725`. The first turn of a fork reads the whole session, so the session's page shows its size before the person continues.

[open] What does the first turn of a long fork cost on the model of the chat? These numbers are one measurement on Haiku 5.5, and no check holds them. Other models have other prices.

| First turn of a fork           | Session         | Read from the cache | Written to the cache | Cost     |
|--------------------------------|-----------------|---------------------|----------------------|----------|
| Without a brief and chat tools | ~16,900 tokens  | 16,890              | 128                  | $0.00020 |
| With a chat's arguments        | ~16,900 tokens  | 4,512               | 13,666               | $0.00281 |
| Without a brief and chat tools | ~207,000 tokens | 206,664             | Not recorded         | $0.012   |

- A chat's fork costs about as much as a turn without a cache, also right after the session's own turn.
- Haiku 5.5 costs five times as much for a prompt of more than 100,000 tokens.
- The fork of ~207,000 tokens fits a window of 1,000,000, and Claude Code compacts nothing.

[open] Does a fork work on another model than the session's, or for a session that is larger than the model's window? No check covers either. A refusal of Claude Code shows as a failed turn, and the session stays as it was.

[open] Which `entrypoint` does a session in a terminal have? No check has seen one. The source does not depend on it, because every listed value but `claude-desktop` counts as `cli`.

## Tables
<!-- chunkId: workspace-chat-reference-tables -->
<!-- keywords: chats, chat_events, migration, usage, cost -->

[live] Migration 19 creates two tables, and migration 20 adds the origin to `chats`: `origin_conversation` and `origin_source`. Both are empty for a chat that started as a chat. Migration 22 creates `chat_notes`. Evidence: `internal/storage/storage_migrations.go:270`, `internal/storage/storage_migrations.go:284`, `internal/storage/storage_migrations.go:258`, `internal/storage/storage_migrations.go:277`, `internal/storage/storage_migrations.go:262`, `internal/storage/storage_migrations.go:287`.

| Table         | Holds                                                                                                                                                                            |
|---------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `chats`       | Owner, title, workspace and who linked it, origin, engine, conversation id, transcript path, state, failure, number of turns, cost, four token counts, created and updated times |
| `chat_events` | One row per link, unlink and created request: kind, actor, workspace id, task id, time                                                                                           |
| `chat_notes`  | One row per note of a chat: its id, its place in the board's order, x, y, width, height, color and text                                                                          |

[live] A note's `color` is `yellow`, `blue`, `green` or `pink`. Its place is 0 to 10,000 on each axis and its size 80 to 2,000, and the server moves a value outside that range to the nearest one inside. A board holds at most 50 notes, a note at most 16 KB of text, and every note an id of its own. `PUT` replaces every note of the chat in one transaction, and deleting the chat deletes its notes. Evidence: `internal/chat/notes.go:13`, `internal/chat/notes.go:50`, `internal/storage/sqlite_chat_repository.go:247`, `internal/storage/sqlite_chat_repository.go:211`, `internal/server/api/chat_controller.go:152`.

[live] An event of kind `linked` or `unlinked` names its actor. An unlink without an actor is a workspace that was removed. A `task_created` event holds the task's id, and the harness holds the rest. Evidence: `internal/chat/link.go:26`, `internal/storage/sqlite_chat_repository.go:185`.

[live] Claude Code reports the cost of a whole conversation on each turn, so a turn's cost is the difference to the turn before. A stopped turn without a result adds nothing. Evidence: `internal/chat/turn.go:196`.

[live] The first result of a fork states the session's cost and the turn's together. The script proves that on a session whose process has ended. A chat with an origin therefore books the sum of `model_usage_since_last_result` until a result has stated a total, and the difference after that. A first turn that was cut does not change this. Evidence: `internal/chat/turn.go:203`, `internal/chat/adapters/claudecode/stream.go:33`, `internal/chat/origin_test.go:112`, `scripts/chat-engine-facts.sh:684`.

[live] `turns` counts the turns that the transcript holds. A rename and a link do not move a chat in the list, and a turn does. Evidence: `internal/chat/ports.go:55`, `internal/storage/sqlite_chat_repository.go:67`, `internal/storage/sqlite_chat_repository.go:71`.

## Settings And Capability
<!-- chunkId: workspace-chat-reference-settings -->
<!-- keywords: model, turns that run together, ai settings, ks_disable, chat capability -->

[live] Settings → AI tools holds two values for every chat, and a turn reads them when it starts. `GET` and `PUT /api/ai/settings` carry them as `chat`. Evidence: `web/src/pages/SettingsPage.tsx:262`, `internal/ai/ai_chat_settings.go:17`.

| Field           | Default                  | Rule                                                    |
|-----------------|--------------------------|---------------------------------------------------------|
| `model`         | Empty: the CLI's default | At most 128 characters, and it never starts with a dash |
| `turnsTogether` | 3                        | 1 to 20, over all chats                                 |

Evidence: `internal/ai/ai_chat_settings.go:9`, `internal/ai/ai_chat_settings.go:14`, `internal/ai/ai_chat_settings.go:33`.

[live] The capability `chat` is off on every server with sign-in, and `KS_DISABLE=chat` turns it off elsewhere. See [[platform-sign-in-reference]]. Evidence: `internal/common/models/workspace.go:162`, `internal/system/runtime_config.go:58`, `internal/system/runtime_config.go:71`.

## Transcripts
<!-- chunkId: workspace-chat-reference-transcripts -->
<!-- keywords: transcript, 30 days, clean-up, date refresh, missing -->

[live] Every Claude Code process of the person removes a transcript that did not change for 30 days. The server therefore gives each chat's transcript today's date at start and every 24 hours. A server that stays off longer can lose the text of idle chats. Evidence: `internal/chat/service.go:106`, `internal/chat/service.go:25`.

[live] A chat whose transcript is gone reports `transcriptMissing`. Its next message starts a new conversation, and the agent does not know the old one. Evidence: `internal/chat/service.go:186`, `internal/chat/turn.go:95`.

## Start And Stop Of The Server
<!-- chunkId: workspace-chat-reference-shutdown -->
<!-- keywords: shutdown order, interrupted, grace period, sigterm -->

[live] At start, a chat that still says `answering` becomes `interrupted`. Evidence: `internal/chat/service.go:81`.

[live] At a stop signal, the server closes its HTTP connections, then the chats (up to 10 seconds), the harness (up to 10 seconds), the interactive sessions and the store. Closing the chats ends their processes and marks them `interrupted`. Evidence: `internal/server/server.go:430`, `internal/server/server.go:346`, `internal/chat/service.go:121`.

[live] Ending a turn signals its process group and kills it after 5 seconds. Evidence: `internal/cliprocess/cliprocess.go:15`, `internal/cliprocess/cliprocess.go:49`.

[live] The server starts the CLI under `kode-stream guard`, which leads the turn's process group. The guard ends the whole group when the server is gone, also after a kill that cancels nothing: SIGTERM, then SIGKILL after 5 seconds. The harness's engines and checks run under the same guard. Windows has no guard. Evidence: `internal/cliprocess/cliprocess.go:135`, `internal/cliprocess/process_unix.go:29`, `internal/cliprocess/process_unix.go:40`, `internal/chat/adapters/claudecode/claudecode.go:93`, `cmd/kode-stream/main.go:40`.

## What Stays
<!-- chunkId: workspace-chat-reference-what-stays -->
<!-- keywords: delete chat, reset task, remove task, remove workspace -->

| Action                      | Goes                                                                     | Stays                                                                                   |
|-----------------------------|--------------------------------------------------------------------------|-----------------------------------------------------------------------------------------|
| Delete a chat               | Its running turn, its transcripts, its directory, its row and its events | The requests it created. Their cards on the board lose the chat mark                    |
| Reset a task of a chat      | Its runs and gates, also from the conversation                           | The card, with **Start** and a line that the request was reset. It keeps channel `chat` |
| Remove a task of a chat     | The task and its runs                                                    | A card that says the request was removed                                                |
| Remove the linked workspace | The link                                                                 | The chat and its text, in No Workspace                                                  |

Evidence: `internal/chat/service.go:221`, `internal/chat/service.go:266`, `internal/harness/task_lifecycle.go:135`, `web/src/features/chat/TaskCard.tsx:45`, `web/src/features/chat/TaskCard.tsx:93`, `web/src/features/chat/timeline.tsx:93`, `internal/storage/sqlite_chat_repository.go:185`.

## Gates And Starts From A Chat
<!-- chunkId: workspace-chat-reference-gates -->
<!-- keywords: start route, decide route, dashboard channel, approval, gate card -->

[live] The chat page has no route of its own for a task. **Start** on a task card calls `POST /api/harness/tasks/{id}/start`, and a gate card calls `POST /api/harness/approvals/{id}/decide`. The harness records both as the person on channel `dashboard`, as it does for the board. See [[platform-harness-reference]]. Evidence: `internal/server/api/harness_task_handlers.go:116`, `internal/server/api/harness_run_handlers.go:40`.

## Not supported
<!-- chunkId: workspace-chat-reference-not-supported -->
<!-- keywords: second engine, message search, start by api, shared chat, sign-in -->

[live] No route starts a task or decides a gate for a chat: a person does it through the harness routes. No route searches the text of chats, uploads a file or shares a chat. The engine is Claude Code, and no setting chooses another. A server with sign-in serves none of these routes. Evidence: `internal/server/api/gin_routes.go:397`, `internal/server/chat.go:33`, `internal/system/runtime_config.go:58`.

[live] No route writes to a Claude session, renames it or deletes it, and none lists a session of another CLI. Evidence: `internal/server/api/gin_routes.go:410`, `internal/server/api/gin_routes.go:411`.

## Known conflicts
<!-- chunkId: workspace-chat-reference-known-conflicts -->
<!-- keywords: tool list, get_task, hosted workspace, chat capability -->

- "The MCP server lists only the tools a turn may use." It lists all eight. `--allowedTools` leaves the two task tools out where the harness is off. Evidence: `internal/chat/chattools/chattools.go:125`.
- "The route check keeps a chat out of a hosted workspace." That check reads the workspace or the item in a route's path, and a chat's routes name neither. The chat service refuses the link itself, and it treats a hosted link in the store as no link. Evidence: `internal/server/api/auth.go:75`, `internal/chat/link.go:118`, `internal/chat/link.go:197`, `internal/server/chat_library.go:66`.
- "`get_task` reads any task of the workspace." It reads the tasks this chat created, in whatever workspace each was created.
- "The claude-transcripts routes and the claude-sessions routes give one list." They do not. `/api/workspaces/{id}/claude-transcripts` lists one workspace's conversations for the cards and needs `ai`. `/api/chat/claude-sessions` lists every folder's and needs `chat`. Evidence: `internal/server/api/gin_routes.go:349`, `internal/server/api/gin_routes.go:410`.
- "Kode Stream never resumes a Claude session in place." A chat does not. **Continue here** on a card does, in a terminal. See [[workspace-card-agent-sessions-reference]]. Evidence: `internal/ai/ai_embedded_service.go:186`.

## Related pages

See [[workspace-chat]], [[platform-harness-reference]], [[platform-storage-reference]] and [[platform-sign-in-reference]].
