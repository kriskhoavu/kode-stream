# Implementation Plan: KS-014 - A chat that works, in one window

## Overview

Six phases, one commit each, prefix `KS-014:`. Every phase passes `make verify`, keeps the application usable at its
end and leaves no second way to do what it replaces. A phase that changes a rule the wiki states changes the page in
the same commit. The first commit sets `plan.yaml` to `in-progress`, and P5 retires the plan.

P0 and P2 call the installed Claude Code with real turns. Each needs the owner's go-ahead before it runs.

## Execution Flow

```text
P0 the facts ───────────────▶ P2 a chat that may edit ──▶ P3 the chat in the window ──┐
                                                          ▲                           ├──▶ P5 wiki and runbook
P1 one window (terminals) ────────────────────────────────┘                           │
                                                                                      │
P4a a ready plan starts at the plan check ───────────────▶ P4b Run headless in a chat ┘
```

P1 and P4a depend on nothing and may land first, in either order. P0 gates P2. P4b needs P3.

## Phases Summary

| Phase | Name                                  | Changes                 | Status | Verification                  |
|-------|---------------------------------------|-------------------------|--------|-------------------------------|
| P0    | The facts                             | the facts script        | Done   | the script's checks pass      |
| P1    | One window                            | web                     | Done   | `make verify`, a browser pass |
| P2    | A chat that may edit                  | server, storage         | Done   | `make verify`, one real turn  |
| P3    | The chat in the window                | web, the session record | Done   | `make verify`, a browser pass |
| P4    | A ready plan starts at the plan check | harness, git, web       | Done   | `make verify`, one run        |
| P5    | Wiki and runbook                      | wiki, `plans/`          | Done   | `make verify`                 |

## Terminology Lock

- **Chat**, **level**, **question**, **window**, **row**, **ready plan**: as the README's glossary defines them.
- The four levels in the interface: **Read only**, **Ask before edits**, **Edit**, **Plan**. In code: `read`, `ask`,
  `edit`, `plan`.
- The chat's new state is `asking`. Never "pending", "blocked" or "waiting for permission".
- A question's answers: **Allow**, **Allow in this chat**, **Deny**.
- "Dock" stays a name in code (`EmbeddedTerminalDock`) until P1 renames the component. The interface says "window".
- **Run headless** is the one name of the start, on the card and in the chat. Never "hand off" or "delegate".

---

## Phase P0 — The facts

Nothing in the application changes. The phase proves what P2 builds on, with the installed Claude Code.

### Deliverables

- [x] `scripts/chat-engine-facts.sh` gains checks, each with a title in the script's own style:
  - a turn with `--input-format stream-json` takes its message as one line and writes `result` while its input is
    still open, and the process ends when the input closes;
  - with `--permission-prompts host` and `--permission-mode manual`, an Edit makes the process write a question
    as a line, and the turn waits. The check records the line's exact shape;
  - an answer line that allows lets the edit happen, and one that denies leaves the file as it was and the turn
    goes on;
  - `--permission-mode acceptEdits` edits a file with no question and still asks for a Bash command;
  - `--permission-mode plan` changes no file;
  - a turn started in the checkout resumes from the checkout, and a terminal `--resume` of the same conversation
    shows the chat's turns.
- [x] Not needed, because the second check passes. The fallback is checked only if it fails: `--permission-prompt-tool` with a tool of one MCP
      server gets the same question, and the tool's result decides it.
- [x] The README's risk about the protocol is replaced by what the checks found.

### Stop Point

If neither the host nor the tool gets the question in `-p` mode, P2 and P3 stop. P1 and P4a still land.

---

## Phase P1 — One window

Terminals only. No chat changes. At its end a live terminal is drawn in the window and nowhere else on the
Workstream page, the item page and Agent Space's Sessions.

### Deliverables

- [x] `web/src/features/ai-session/terminalSessions.ts`: one store of the sessions the window holds, in place of the
      dock's own list. `showSessionWindow(record)` adds the session if it is absent, makes it the active tab,
      restores a minimized window and marks it for one pulse. `handOffToDock` goes.
- [x] `EmbeddedTerminalDock.tsx` becomes `SessionWindow.tsx`. Mode, place, size and width persist in
      `localStorage` and are clamped to the viewport on load. The pulse stops under `prefers-reduced-motion`.
- [x] Docked, the window sets a width on the page that `PlanPreviewDrawer` reads, so the drawer stands beside it.
      A viewport too narrow for both keeps today's fallback to maximized (`EmbeddedTerminalDock.tsx:172`).
- [x] `SessionRow`, one component for a live interactive session: face, name, state, what it does now, where its
      window is, and **Needs you** (unused until P3). A click calls `showSessionWindow`.
- [x] The drawer: `AgentPane` no longer draws a live terminal. A live session's chip and row show its window, and
      the document stays (`PlanPreviewDrawer.tsx:274`). **Back to document** and **Pop out to dock** go. An ended
      session opens its transcript in the pane, as today.
- [x] A session started from the drawer or the item page opens in the window (`PlanPreviewDrawer.tsx:358`,
      `web/src/features/item-workspace/ItemAgentsView.tsx:83`).
- [x] The item page's Agents tab and `SessionBrowser.tsx:326`: a live interactive session's detail is its
      `SessionRow` with its facts. Neither mounts `SessionTerminal` for it. The hand-over on unmount
      (`SessionBrowser.tsx:254`) goes with the terminals it handed over.
- [x] **Changes** is a tab of the window (`web/src/features/sessions/SessionChangesPanel.tsx:64`), and leaves the
      three places above.
- [x] `SessionTerminal` stays for a canvas node and the run's Review step, the two non-goals.
- [x] Tests: the six dock tests move to the window and gain persistence and the pulse. The three
      `WorkstreamPage.agents.test.tsx` tests are rewritten for the row. `SessionBrowser.test.tsx:125` is rewritten.
      A new test proves one mounted terminal when the drawer, the item page and the window show one session.

### Verification

`make verify`. In a browser on the sandbox workspace: start a terminal from a card, close the drawer, open the item
page, open Agent Space, reload. The session shows once at every step, and the window is where it was.

---

## Phase P2 — A chat that may edit

Server and storage. The page keeps working at **Read only** until P3, so the phase changes nothing a person sees
except through the API.

### Deliverables

- [x] Migration 23 (`internal/storage/storage_migrations.go`): `chats` gains `level` (default `read`), `item_key`,
      `work_dir` and `allowed_tools`, which holds **Allow in this chat**. `sqlite_chat_repository.go` reads and
      writes them.
- [x] `internal/chat/chat.go`: the type `Level` and the state `asking`. `internal/chat/ports.go`: `Invocation`
      gains `Level`, and the engine's contract gains a question: an event out, and a function the turn calls to
      wait for its answer.
- [x] `internal/chat/adapters/claudecode/claudecode.go`: `Args` takes the level. `read` keeps today's exact
      arguments, which the three argument tests pin. The other levels add `--input-format stream-json`,
      `--permission-prompts host`, `--permission-prompt-tool stdio` and their permission mode (`manual`,
      `acceptEdits`, `plan`), and name their tools: the read tools with `Edit`, `Write` and `Bash`, or the read
      tools alone at **Plan**. The message is written as a line, and the input closes after `result`.
- [x] `stream.go` of the adapter reads the question line P0 recorded and emits it. A tool event gains the tool's id,
      so a question names the call it belongs to. The answers are the lines P0 recorded: allow, allow with a session
      rule that the server builds, and deny. At **Plan** the server denies every question of an edit and of
      `ExitPlanMode`. A chat tool is allowed at every level without a question.
- [x] `internal/chat/stream.go`: event kinds `question` and `answered`. `internal/chat/turn.go`: a question moves
      the chat to `asking`, stops the turn's clock and frees its slot. An answer restores both. A question
      unanswered after thirty minutes is denied. `Stop` and `Close` end an asking turn as they end an answering one.
- [x] Route `POST /api/chat/sessions/:id/questions/:question` with `allow`, `allow_chat` or `deny`, under `chat` and
      `ai`. `allow_chat` is kept for the chat's later turns as the rule `Edit(./**)`, which holds for the
      checkout's files. Route
      `PUT /api/chat/sessions/:id/level`, refused above `read` without `ai`, without a workspace, for a hosted
      workspace and while a turn runs. `POST /api/chat/sessions` takes an optional `workspaceId`, `level` and
      `itemKey`. The route count test moves from 16 to 18.
- [x] The working directory: a chat created with a workspace and a level above `read` starts in the checkout, and
      `work_dir` records it. A chat raised later forks once into the checkout.
      `internal/chat/brief.go` states the level in place of "you never edit".
- [x] `internal/server/chat.go` wires the capability check, and leaves the chats out of both lists of Claude
      conversations by their transcripts.
- [x] Tests: the arguments of each level, a turn that asks and is allowed, one that is denied, one that times out,
      a stop while asking, a server close while asking, the level route's refusals, and a chat on a server with
      sign-in that stays `read`. The fake engine gains a script line that asks.

### Verification

`make verify`. With the owner's go-ahead, one real turn on the sandbox workspace through the API: an edit that is
asked, allowed and written, and a second that is denied.

---

## Phase P3 — The chat in the window

### Deliverables

- [x] `web/src/lib/types/chat.ts` and `features/chat/conversation.ts`: the level, `asking`, `question` and
      `answered`. `chatApi.ts`: `answerQuestion` and `setChatLevel`.
- [x] `QuestionCard` in the timeline (`features/chat/timeline.tsx:69`): the tool, the file or the command, **Show
      the change** for an edit, and the three answers. It keeps its answer after it is given.
- [x] `ChatComposer.tsx`: the level picker, with the reason when a level is not offered. The "reads only" texts
      (`ChatComposer.tsx:48`, `ChatWorkspaceChip.tsx:45`, `ChatPage.tsx:163`) state the chat's level.
- [x] `ChatWindow`: the conversation, the question card and the composer at the window's width, from the parts the
      Chat page uses. The window holds chats and terminals as tabs. **Open as the Chat page** replaces maximize for
      a chat, and the window does not show the chat the Chat page shows.
- [x] A chat on a card: **New session** in the drawer and on the item page offers **Chat** for Claude Code and
      **Terminal** for every engine (`AISessionLaunchControl`). A chat takes the card's context as its first
      message, as a terminal takes it as its prompt. `POST /api/chat/sessions` takes `itemKey` and `level`.
- [x] `internal/chat` writes the session record of a chat that holds a key: id `chat-<chat id>`, the plan reference,
      `running` while it answers or asks. The lists that read session records show it with `SessionRow`, and
      **Needs you** comes from `asking`.
- [x] The sidebar's chat list marks a chat that answers and one that asks (`ChatHistory.tsx`).
- [x] **Open in terminal** in the composer's menu, offered between turns. While that terminal is live the chat has
      no composer and names the terminal's window. `internal/chat/turn.go` refuses a turn for a conversation with
      a live embedded session.
- [x] Tests: the card, the picker's refusals, a chat and a terminal as two tabs, the Chat page hiding its chat's
      window, the row's **Needs you**, and the locked composer.

### Verification

`make verify`. In a browser: start a chat from a card, answer a question in the window, dock the window, open the
chat as a page, open it in a terminal and come back.

---

## Phase P4 — A ready plan starts at the plan check

P4a is the harness and the dialog. P4b is the chat's button, and needs P3.

### Deliverables — P4a

- [x] `internal/harness/queue.go`: `CreateTask` and `StartTask` take an optional plan, its path and commit. The task
      holds it. `internal/harness/work.go`: `planStart` prefers it to `PlanOnBranch`, the worktree is cut from its
      commit, and `startRun` queues the plan check with `run.PlanPath` set and `run.AdoptedPlan` true.
- [x] The server checks the plan before it takes the start: the path is a plan folder of the task's key, and the
      commit holds it. It refuses with `plan_not_committed` or `plan_not_found`.
- [x] `internal/harness/application/brief/brief.go`: the plan check of an adopted plan also reports the difficulty
      and the approval's summary. `pipeline.go` takes both from that report when no Planner ran (`:364`).
- [x] `pipeline.go`: an adopted plan that passes its first check with no Planner round skips the approval. One that
      the Planner changed waits at it. `internal/harness/domain`: a stage state for skipped, in place of the web's
      own inference.
- [x] `internal/git/git_mutations.go`: `CommitContext` commits the paths it was given and no other staged file.
      A test stages a second file and proves it stays staged.
- [x] `RunWithHarnessDialog.tsx`: for a key with a plan on the checkout, it lists the steps with **Plan** skipped,
      names the branch and the commit, lists the plan's uncommitted files, and commits them on start with a message
      the person may change. Without `git` it says what to commit and keeps Start off.
- [x] `web/src/features/harness/pipeline.ts:57`: **Plan** is skipped for an adopted plan with no Planner run, and
      working again if the check sends the plan back.
- [x] Tests: a run from a ready plan reaches the build with no Planner run, a refused check queues the Planner and
      then waits at the approval, a start whose commit lacks the plan is refused, and `plan_start_test.go` keeps
      both of its cases.

### Deliverables — P4b

- [x] The chat's bar, for a chat that holds a key: what **Run headless** will do, from the same facts the card's
      tile reads (`ItemAgentsView.tsx:162`), and the button. Off while a turn runs.
- [x] A run started there is written to the chat's events as `task_created`, so `useChatTasks.ts:26` and the Agent
      Stream panel find it.
- [x] Tests: the bar's states, and the panel showing the run.

### Verification

`make verify`. On the sandbox workspace with the fake engine: one run from a ready plan to hand-off, and one whose
check is refused.

---

## Phase P5 — Wiki and runbook

### Deliverables

- [x] `chat.md` and `chat-reference.md`: the levels, the question, the working directory, the capability rule and
      the terminal view, with evidence. The "reads and never edits" claims go.
- [x] `card-agent-sessions.md`, `ai-session-launch.md`, `agent-sessions.md` and their reference pages: the window,
      the row, and chat or terminal at launch.
- [x] `harness.md` and `harness-reference.md`: the ready plan, the skipped Planner, the approval rule and the
      commit before a start.
- [x] `docs/architecture/overview.md:230`.
- [x] A runbook under `wiki/e2e-testing/workspace/` for the window and a chat that edits.
- [x] `plan.yaml`: `wiki_enriched: true`.
- [ ] The last commit retires the plan.

## Stop Points

- **After P0**: the protocol is proven, or the fallback is, or the chat phases stop.
- **After P1**: the owner uses the window for a day before chats move into it.
- **After P2's real turn**: the owner sees the question and its answer in the API before the interface is built.
- **Before P4a's approval rule**: the owner confirms that a plan the check passes unchanged needs no approval.
