# KS-012: Claude sessions in Chat, read and continued from Kode Stream

## Overview

A person talks to Claude Code in three places: a terminal, Claude Desktop's Code tab and Kode Stream's Chat. The Chat
page lists only the third. This ticket lists the other two beside the chats, in a section of their own, lets a person
read one, and lets a person continue one in Kode Stream.

```text
today                                              after KS-012
the Chat page lists Kode Stream's chats      ──▶   it also lists Claude sessions, in a section of their own
a CLI or Desktop conversation is not there   ──▶   open it and read it, also while it runs
to go on with it, go back to that app        ──▶   Continue in Kode Stream: a chat that starts with its history
```

**Continue** makes a fork. The new chat holds the whole history of the Claude session and goes on from there. The
Claude session itself is not changed, and its app does not see the chat's turns. The Engine Facts below say why a
fork is the only safe way.

The ticket also changes what the server image holds. The image installs the coding CLIs that its build names, and
by default that is Claude Code alone. A local server is not changed: it starts every CLI the person has.

## Motivating Gap

- The Chat page reads only the transcripts of its own chats (`internal/server/chat.go:49`).
- Kode Stream already lists Claude Code transcripts, but only per workspace, only for the `ai` capability and only
  where a session card shows them (`internal/ai/claude_transcripts.go:135`, `internal/server/api/gin_routes.go:256`).
  A conversation in a folder that is no workspace is listed nowhere.
- A conversation that started in Claude Desktop can be continued only there. A person on a phone, or on the Chat
  page with a request in mind, starts again from nothing.

## Decisions

### A Claude session is listed, not owned

A **Claude session** is a Claude Code conversation that Kode Stream did not start. Kode Stream reads it from the
CLI's own files and stores nothing about it: no row, no title, no text. The list is built at each request from the
transcript files, as the per-workspace list is today.

Kode Stream leaves out what it started itself: the transcripts of its chats' directory (`<data dir>/chats`), the
conversations of its session records, and the harness's sessions. The data directory also holds the clones of
workspaces, and a person's session in a clone is listed. Kode Stream also leaves out a transcript whose `entrypoint` is
`sdk-cli`: a tool ran that conversation, not a person.

A transcript is listed when it changed in the last 14 days. The list holds at most 50 sessions, newest first, which
are the bounds of the per-workspace list (`internal/ai/claude_transcripts.go:24`). When two project folders hold a file
with one id, the list shows one session, from the file that changed last.

### Where a Claude session shows

The left nav gets a section **Claude sessions** under **Chats**. It is collapsed at first and shows its count. Open,
it groups the sessions as the chats are grouped: by workspace, with **Other folders** for a session whose directory
is no local workspace. A session belongs to a workspace when its directory is the workspace's path.

Each row shows the title, a source mark (**Desktop** or **CLI**) and, for a session that runs, a state: **Working**
or **Open**. The source is **Desktop** when the transcript's `entrypoint` is `claude-desktop`, and **CLI** for every
other value that is listed. The section never uses the green dot of an answering chat.

The search of the Chat history also finds Claude sessions by title.

### A person reads a Claude session on the Chat page

Opening a Claude session shows its conversation with the Chat page's own timeline, read only. The page has no
composer. In its place is one line with the session's source and directory, and the button **Continue in Kode
Stream**. While the session runs, the page reads the transcript again every few seconds.

The page shows what the chat timeline shows: the person's messages, the answers and one line per tool call. It shows
no tool result and no thinking.

### Continue makes a fork

**Continue in Kode Stream** creates a chat. The chat's first turn runs `claude --resume <session> --fork-session
--session-id <new>` in the chat's own directory. Every later turn resumes `<new>`. From then on the chat is a chat
like any other: one process per turn, the read tools, the chat tools, requests through the harness.

- The chat is linked to the workspace of the session's directory, when that is a local workspace. Otherwise it is in
  No Workspace, and the person or the agent links one.
- The chat's title is the session's title.
- The chat's header says **Continued from a Claude session** with the source. The store keeps the session's id and
  source on the chat, and nothing else of it.
- A person may continue the same session more than once. Each time is a new chat.
- A fork works while the session runs, also in the middle of its turn. It reads what the transcript holds then.

### A fork has the chat's rights, not the session's

A Claude session often has a shell and file writes in a checkout. Its fork has neither. The fork runs with the chat's
flags, so its agent reads the linked workspace and changes it only through a request. What the session's agent did
before stays in the history as text.

### Kode Stream never writes to a Claude session

Kode Stream opens a Claude session's files for reading only. A chat never resumes a Claude session without
`--fork-session`, never copies its transcript, and never sends a message to its process. No part of Kode Stream reads a
registry key or socket.

The rule is about Chat, which runs headless turns for the person. **Continue here** on a session card is a person's own
interactive terminal: it runs `claude --resume <id>`, so the conversation goes on in place.

- **No resume in place.** A process that holds the session does not see a turn that another process adds, and the
  next turn of the holder cuts that turn off the conversation. Claude Desktop keeps a process for each session it
  has open, also while the session waits.
- **No copy.** A second file with the session's id, in any project folder, makes the id impossible to resume from
  another directory.
- **No message to the process.** Each live session has a socket and a key file beside its registry entry. They are
  the apps' own interface, with no document. Kode Stream reads neither.

### Whether a session runs is a hint

Claude Code keeps one file per live process, `<config dir>/sessions/<pid>.json`, with the session's id, its `status`
(`busy` or `idle`), its `entrypoint` and its `name`. Kode Stream reads these files to show **Working** and **Open**
and to take a title that the person gave.

The file has no document, and a killed process leaves it behind. So Kode Stream trusts an entry only when the
process with that `pid` is alive and started at the entry's `procStart`. Nothing but the two marks depends on the
registry: **Continue** is a fork in every state.

### A fork chat counts its own cost

The engine's first result for a fork states the cost of the Claude session and of the turn together, when the session's
process has ended. While that process is open, the result can lack the session's part. The chat books the turn's part
only, in both cases. Its cost and its tokens start at zero, as for any chat.

The turn's part is in the same result: the sum of `costUSD` over the models of `model_usage_since_last_result`. A first
turn that is cut states no cost, and the result of the next turn still starts with the session's. So the chat books the
turn's part until a result has stated a total. After that it books the difference between two totals, as every chat
does.

### The capability

Claude sessions belong to the capability `chat`, which is off on every server with sign-in. The server reads the
files of the person who runs it, so there is no second person to hide them from.

### What the store keeps

Two columns on `chats`: `origin_conversation` and `origin_source`. Both are empty for a chat that started as a chat.
One migration adds them.

### The image holds the engines it names

The image installs both Claude Code and Codex in one command today, and a cluster whose one provider is Claude
carries a CLI that nothing starts. The code of every engine stays. The image decides what is installed.

- **The manifest** is `deploy/docker/image/kode-stream/engines`: one line per CLI, with its engine id, command,
  package and version. A new CLI version is a commit to this file.
- **`ENGINES`** is a build argument, a list of engine ids, by default `claudecode`. The image installs those lines.
- **`KS_ENGINES`** is set by the image to the same list. Unset, as on a local server, every engine of the code counts.
- **`image-check`** reads the manifest. It probes each installed CLI, and it fails when a CLI that `ENGINES` does not
  name is in the image.
- A build that names an id outside the manifest fails.
- `kode-stream workspaces check` refuses a role whose engine `KS_ENGINES` does not name. The deploy job runs the
  check in the image before the rollout, so a preset that names a missing CLI stops there.
- The server refuses to move a role to such an engine where it validates a workspace's settings, with the same words. A
  role that was there before stays, and its runs wait. Settings → AI tools says of such a provider that the image does
  not hold it.
- A later CLI for the cluster is one manifest line and one id in `ENGINES`, in the build job's arguments.
- The image moves to the Claude Code version that the Engine Facts ran on.

### Where the code lives

- `deploy/docker/image/kode-stream`: the manifest and the script that installs from it.
- `internal/workspace/settingsfile`: the engines that count, from `KS_ENGINES`.
- `internal/ai`: the scan of every project folder and the registry reader, beside the transcript code they extend.
- `internal/chat`: the origin of a chat and the first turn that forks.
- `internal/chat/adapters/claudecode`: the fork's two flags.
- `internal/server/api`: three routes under `/api/chat`.
- `web/src/features/chat`: the nav section and the read-only page.

## Engine Facts

`scripts/chat-engine-facts.sh` proves these on Claude Code 2.1.352 with Haiku 5.5 on macOS, each in a temporary
directory. Two rows come from elsewhere. The `uuid` was compared by hand. `claude-desktop` is what the registry names
for the sessions of Claude Desktop that are open.

| Fact                                                                                                    | Result |
|---------------------------------------------------------------------------------------------------------|--------|
| A fork started in another directory finds the session and answers from its history                      | Holds  |
| The fork's transcript is filed under the directory it was started in, with the id the caller chose      | Holds  |
| A fork leaves the session's transcript byte for byte as it was                                          | Holds  |
| A later `--resume <fork id>` from the fork's directory goes on with the fork                            | Holds  |
| A fork works in the middle of the session's turn                                                        | Holds  |
| A fork runs with the caller's tools and permission mode, not the session's                              | Holds  |
| A fork's transcript holds the earlier turns as lines                                                    | Holds  |
| Those lines keep their `uuid` and `timestamp`, and take the fork's `sessionId` and `cwd`                | Holds  |
| A fork's `total_cost_usd` starts with the cost of the session, when the session's process has ended     | Holds  |
| `model_usage_since_last_result` in a fork's result holds the turn's own cost                            | Holds  |
| A fork's first turn takes the brief, the added directory and the chat tools together                    | Holds  |
| A fork whose first turn was cut holds the session's history, and its next turn goes on under its id     | Holds  |
| A later turn with a chat's arguments reads the conversation from the prompt cache                       | Holds  |
| A fork of a session of about 200,000 tokens fits a model with a window of 1,000,000                     | Holds  |
| `--resume <id>` from another directory appends to the session's own transcript                          | Holds  |
| A second process may resume a session that a first process holds, and nothing refuses it                | Holds  |
| The holder never sees that turn, and the holder's next turn cuts it off for every later resume          | Holds  |
| A second file with the session's id in another project folder: "No conversation found", also for a fork | Holds  |
| A fork that the engine refuses leaves no transcript                                                     | Holds  |
| Every transcript line of a person's turn names `cwd`, `sessionId`, `entrypoint` and `version`           | Holds  |
| `entrypoint` is `claude-desktop` for Claude Desktop and `sdk-cli` for a headless run                    | Holds  |
| A live process has `<config dir>/sessions/<pid>.json` with `sessionId`, `status` and `procStart`        | Holds  |
| `status` is `busy` during a turn and `idle` between turns                                               | Holds  |
| `procStart` is the output of `LC_ALL=C TZ=UTC ps -o lstart= -p <pid>`, without the spaces at its end    | Holds  |
| The file goes when the process ends on a signal it can handle                                           | Holds  |
| The file stays after `kill -9`                                                                          | Holds  |

### How to tell a live entry from a dead one

An entry counts when both hold:

1. `ps` finds a process with the entry's `pid`.
2. The output of `LC_ALL=C TZ=UTC ps -o lstart= -p <pid>`, without the spaces at its end, equals `procStart`.

`procStart` has whole seconds and looks like `Tue Dec 22 18:18:04 2026`. The process's own time zone and language do not
change it. The rule is proven on macOS only. An entry that does not match shows no state, so another format on Linux
costs the two marks and nothing else.

### What a long fork costs

The check makes a session of about 207,000 tokens in one turn and forks it at once, both on Haiku 5.5. This fork has no
brief, so it is not a chat's fork.

| Turn                               | Tokens read | From the cache | Cost   |
|------------------------------------|-------------|----------------|--------|
| The session's turn, with no cache  | ~207,000    | Almost none    | $0.201 |
| The first turn of a fork, no brief | 208,536     | 206,664        | $0.012 |

A chat's fork has a brief. These are the first turns of two forks of one session of about 16,900 tokens, on Haiku 5.5:

| Fork                           | Read from the cache | Written to the cache | Cost     |
|--------------------------------|---------------------|----------------------|----------|
| Without a brief and chat tools | 16,890              | 128                  | $0.00020 |
| With a chat's arguments        | 4,512               | 13,666               | $0.00281 |

- The long fork fits. The CLI compacts nothing, and the turn takes 4 seconds.
- A chat's fork has its own system prompt, so its first turn writes the session's whole history to the cache once. It
  costs about as much as a turn with no cache, also right after the session's own turn. Its later turns read the history
  from the cache.
- Only a fork without a brief reads the session's cache, on the same model and while the cache lives, which is an hour
  here.
- A chat's turns run with `CLAUDE_CODE_DISABLE_FEATURE_FLAGS=1` (`internal/chat/adapters/claudecode/tools.go`). A flag
  that changes between two turns changes the system prompt, and the next turn then writes the conversation again.
- Haiku 5.5 costs five times as much for a prompt of more than 100,000 tokens. Other models have other prices.

### Not proven

- The `entrypoint` of a session in a terminal. The registry holds no such session, and the CLI's trust question is the
  owner's to answer. The source rule does not depend on the value.
- A fork on another model than the session's, and a fork of a session that is larger than the model's window.
- The format of `procStart` on Linux.

## Non-Goals

- No conversation of Claude Desktop's Chat tab. Those are on Anthropic's servers, not in a file.
- No turn in a Claude session itself, and no message to its process.
- No Claude session on a server with sign-in.
- No session of Codex or OpenCode.
- No delete, rename or archive of a Claude session from Kode Stream.
- No tool result and no thinking on the read-only page.
- No link from a board card to a Claude session beyond what the session cards show today.
- No engine leaves the code. A local server starts Claude Code, Codex and OpenCode as before.
- No chart value for the engines. The image is the one place that says what it holds.
- No tree of a session's subagents, and no chat of Kode Stream that starts another chat. The list shows only which
  session of Claude Desktop started which.

## Risks

- **The registry and the transcript fields have no document.** A CLI update may move them. The list then shows
  every session without a state, or no source mark, and **Continue** still works. P1's script fails loudly.
- **A fork pays for the whole history once.** The first turn of a chat's fork writes the session's whole context to the
  prompt cache, also when the session ran a moment ago. The page states the session's size before the person continues.
- **A fork's cost can start with the session's.** The engine's first result for a fork states the cost of an ended
  Claude session and of the turn together. The chat must not count the first part as its own.
- **A fork in the middle of a turn shows a running tool call as finished.** Its history holds the call without a result,
  and the page marks a call as running only in the chat's own answer.
- **A copied transcript blocks Continue.** When two project folders hold the session's id, the fork fails with "No
  conversation found".
- **A fork may not fit.** A session that ran on a model with a larger context may not fit the chat's model. The
  engine's error then shows as the turn's failure, and the Claude session is untouched.
- **A session's text may hold what a tool printed.** The fork's transcript is a second place for it, under the data
  directory of the same person on the same machine.
- **A local Docker stack loses Codex.** The stacks under `deploy/docker/local` build the same image. One that needs
  Codex builds with `ENGINES=claudecode,codex`.
- **The list reads many files.** The scan keeps the existing cache by file size and time, and its two bounds.

## Glossary

| Term           | Meaning                                                                                      |
|----------------|----------------------------------------------------------------------------------------------|
| Claude session | A Claude Code conversation that Kode Stream did not start, from a terminal or Claude Desktop |
| Source         | Where a Claude session ran: **Desktop** or **CLI**                                           |
| Continue       | Create a chat that is a fork of a Claude session                                             |
| Fork           | A new conversation that starts with another one's history and leaves that one unchanged      |
| Registry       | Claude Code's files of its live processes, `<config dir>/sessions/<pid>.json`                |
| Working, Open  | A Claude session whose process is in a turn, or waits for the person                         |
| Manifest       | The image's list of the CLIs it can install, one line per engine                             |

## Documents

- [implementation-plan.md](implementation-plan.md)
