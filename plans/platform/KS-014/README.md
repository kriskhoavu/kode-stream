# KS-014: A chat that works, in one window

## Overview

A chat becomes the way a person works with Claude Code on a checkout. It may edit files, and Claude Code's permission
questions come back to the page as buttons. A session shows live in one window, and every other place shows a row
that points to it. A headless run is started, never talked to, and a run that starts from a ready plan starts at the
plan check.

```text
today                                              after KS-014
chat         headless turn, reads only      ──▶    chat       the person steers it, level by level:
interactive  a terminal, three places              read only | ask before edits | edit | plan
headless     a run, always from the Planner ──▶    terminal   the same conversation, or Codex and OpenCode
                                                   headless   a run, from the Planner or from a ready plan

one session: drawer pane + dock + Live row  ──▶    one window (floating, docked, minimized) + rows
```

The mockup is `prototypes/ks-interactive-chat.html` in the workspace root, outside this repository.

## Motivating Gap

- A chat reads and never edits. Its turn runs with `--permission-mode dontAsk` and three read tools
  (`internal/chat/adapters/claudecode/claudecode.go:24`, `:49`), in `<data dir>/chats/<id>` and not on the checkout
  (`internal/server/chat.go:92`). A person who has talked a plan through in a chat must open a terminal to write it.
- An interactive session needs a terminal for no technical reason. Claude Code takes messages on standard input with
  `--input-format stream-json` and sends a permission question to its host with `--permission-prompt-tool stdio`.
  Facts 23 to 29 of `scripts/chat-engine-facts.sh` prove both. See [The permission question](#the-permission-question).
- A chat cannot see an interactive session, and a session cannot be read as a chat. The Claude sessions list leaves
  out every conversation with a session record (`internal/ai/claude_sessions.go:144`).
- One session shows in up to three places on the Workstream page: the drawer's pane, which takes the document's
  place (`web/src/features/workstream/plan-drawer/PlanPreviewDrawer.tsx:274`), the dock
  (`web/src/features/ai-session/EmbeddedTerminalDock.tsx:140`) and the Live row
  (`web/src/features/workstream/AgentsPanel.tsx:90`). The server sends a terminal's output to every subscriber
  (`internal/ai/ai_terminal_repository.go:384`), so two of them can be live at once. **Pop out to dock** exists only
  because there are two holders.
- The dock keeps its mode, place and width in component state (`EmbeddedTerminalDock.tsx:28`), so a reload loses
  them. Docked, it covers the drawer.
- A run always starts at the Planner (`internal/harness/work.go:166`). A plan on the checkout is not found at all:
  `PlanOnBranch` skips checkout plans (`internal/workstream/plan_branches.go:347`), so the run starts from the
  baseline without the plan. The plan check takes its plan path, the difficulty and the approval summary only from
  the Planner's report (`internal/harness/pipeline.go:364`, `:367`).
- The one commit on a checkout stages the chosen paths and then commits the whole index
  (`internal/git/git_mutations.go:51`), so a file staged before goes with it.

## Decisions

### A chat is the interactive session

A chat has a **level**, and the level is the only thing that separates today's chat from a working session.

| Level            | Claude Code                                       | What the person sees                                                    |
|------------------|---------------------------------------------------|-------------------------------------------------------------------------|
| Read only        | `dontAsk`, the read tools                         | Today's chat                                                            |
| Ask before edits | `manual`, the read tools, `Edit`, `Write`, `Bash` | A card for each edit, and for each command that needs one               |
| Edit             | `acceptEdits`, the same tools                     | A card for a command that needs one and for a file outside the checkout |
| Plan             | `plan`, the read tools                            | The agent proposes, and changes nothing                                 |

- A new chat on a workspace opens at **Ask before edits**. A chat without a workspace is **Read only**: it has no
  checkout to change.
- `bypassPermissions` is never offered.
- **Allow in this chat** holds for edits of the checkout's files. A command and a file outside the checkout never offer
  it. A choice of a level takes it back.
- A chat that is linked to another workspace, or loses its link, goes back to **Read only** and loses its card's key.
- **Plan** has no tool that writes, so there is no plan file. The agent writes its plan as the text of its answer, and
  Kode Stream denies its wish to leave the plan mode without a card.
- The person changes the level between turns, in the composer. A turn runs at the level it started with.
- The chat tools stay at every level: workspaces, items, the wiki, a request and a task.

### A chat may edit where a terminal may start

The level above **Read only** needs the `ai` capability, the one that gates an embedded session's start
(`internal/server/api/gin_routes.go:181`), and a workspace that is not hosted.

- A server with sign-in has `chat`, `ai` and `terminal` off for every role (`internal/system/runtime_config.go:50`),
  so nothing changes there.
- A hosted workspace cannot be linked to a chat today (`internal/chat/link.go:118`). That stays.
- A paired remote browser is the owner (`internal/server/api/gin_routes.go:66`). It reaches the `ai` and `chat`
  families today, so it may raise a chat's level and answer a question. This is the one place where the reach of
  remote access grows: a paired browser already starts a terminal, and now it also works without one.

### One process for each turn, open until the turn ends

A turn stays one process, as today (`internal/chat/turn.go:23`). What changes is its input: the turn's standard input
stays open, the server writes the message as one `stream-json` line, answers each permission question on the same
pipe, and closes it after the `result` line.

- No process lives between turns. The reservation, the stop, the tool token and the per-turn MCP file keep their
  lifetimes. A later turn resumes the conversation and reads it from the prompt cache (fact 22 of the facts script).
- A turn that waits for an answer is in a new state, `asking`. Its thirty-minute limit (`internal/chat/service.go:23`)
  does not run while it waits, and it holds none of the `TurnsTogether` slots: the limit is for work, not for
  waiting. A question unanswered after thirty minutes is answered **Deny**, and the turn goes on.
- A server that stops marks an asking chat `interrupted`, as it does an answering one.
- `asking` is a fact of the running turn, not of the store. The store says `answering`, so a server that was killed
  leaves the chat `interrupted` too.
- An answered turn goes on at once, also when other turns took its slot in between: its process already runs.

The host gets the question on the turn's own pipes, so no MCP tool stands between the two.
[The permission question](#the-permission-question) holds the lines.

### A chat that may edit runs on the checkout

Its process starts in the checkout, as a terminal's does. That makes the conversation resumable in a terminal in
place, and loads the checkout's own `CLAUDE.md` and project settings.

- Claude Code keeps a conversation with the folder it started in, so a conversation changes its folder only by a fork.
- A chat that started outside the checkout and is raised above **Read only** forks once into the checkout, with the
  arguments **Continue in Kode Stream** uses today (`internal/chat/adapters/claudecode/claudecode.go:67`).
- The conversation stays in the checkout when the level goes back to **Read only**, and forks back into the chat's own
  directory when the workspace goes. The earlier transcript is deleted when the fork's first turn finished.
- Its process gets the checkout's real path. Claude Code compares paths as they are written, so an edit through a link
  would ask each time.
- Both lists of Claude conversations leave out the chats by the transcripts that the store names, so a chat on the
  checkout shows in neither (`internal/ai/claude_transcripts.go:270`).

### A chat on a card has a session record

A chat started from a card holds the card's key. It writes a session record with that plan reference
(`internal/ai/session_record.go:20`), so the card's chip, the Agents tab, Agent Space and Crew count it with the
lists they already read. Its row is live while the chat answers or asks.

### Chat and terminal are two views of one conversation

- **Open in terminal** starts `claude --resume <conversation>` as an embedded session on the checkout
  (`internal/ai/ai_embedded_service.go:180`). It is offered only between turns.
- While that session is live, the chat shows the conversation and no composer: a second process on a held
  conversation loses its turn (fact 13). The chat's next turn is possible when the terminal has ended.
- Codex and OpenCode stay terminals. Kode Stream reads no conversation of theirs.

### One session, one window

A live interactive session, chat or terminal, is drawn in one place: the **window**, which is today's dock.

- The window is floating, docked on the right or minimized. Its mode, place and width persist in the browser.
- Docked, it stands beside the card's drawer and does not cover it.
- For a chat, the fourth mode is the Chat page: **Open as the Chat page** replaces maximize. On the Chat page the
  chat is the page, and the window does not show it. A terminal keeps maximize.
- The drawer's pane, the item page's Agents tab and Agent Space's Sessions show a live session as a **row**: its
  name, what it does now, **Needs you** when it asks, and where its window is. A click shows the window. None of
  them draws the terminal or the conversation of a live session.
- An ended session keeps its transcript where it is read today.
- **Changes** moves into the window, beside the conversation.
- Closing a chat's window closes the view. Closing a terminal's window stops its process, after the confirmation
  it asks for today.
- On a narrow screen a row opens the Chat page, and a terminal opens maximized, as today.

### Headless is started, never talked to

- The chat's agent may write a request, as today. It never starts one (`internal/harness/work.go:108`).
- **Run headless** is on the card's Agents tab and in a chat that holds a card's key. It opens the dialog both
  places use today (`web/src/features/workstream/RunWithHarnessDialog.tsx:53`). It is off while a turn runs.
- A run that the person starts from a chat is written to the chat's timeline as a created task, so the Agent Stream
  beside the chat finds it the way it finds a request's run (`web/src/features/chat/useChatTasks.ts:26`).

### A ready plan starts at the plan check

A start names a plan when the key has one on the checkout: its path and the commit that holds it.

- The run's worktree is cut from that commit. The dialog names the branch and the commit before the person starts.
- The plan check is the run's first agent. Its brief asks for the difficulty and the summary the approval shows,
  which only the Planner's report gives today.
- The Planner works only when the check asks for changes, by the path a refused plan takes today
  (`internal/harness/pipeline.go:406`).
- A plan that the check passes unchanged needs no approval: the person started the run on that plan. A plan the
  Planner changed waits at the approval, as today.
- The Agent Stream draws **Plan** as skipped, with the words it uses for a step that was not needed
  (`web/src/features/harness/AgentStream.tsx:279`).
- A key without a plan, and a request, start at the Planner as today.

### The plan is committed before the run starts

A run cannot see a file that is only in the working tree. The dialog says so, lists the plan's uncommitted files and
commits them when the person starts: the plan folder alone, with a message the person may change.

- The commit names its paths, so nothing staged before goes with it. That corrects `CommitContext` for its one
  caller too.
- It needs the `git` capability. Without it the dialog says what to commit and does not start.

## The permission question

Proven on Claude Code 2.1.352 by facts 23 to 29 of `scripts/chat-engine-facts.sh`, except where a line says "observed":
that was seen in a single run and no check covers it.

A turn that asks needs these flags beside its permission mode:

```text
-p --output-format stream-json --verbose --input-format stream-json
--permission-prompts host --permission-prompt-tool stdio
```

`--permission-prompt-tool stdio` is the flag that brings the question to the host. `--permission-prompts host` is the
default. Observed: with it alone, also after an `initialize` request, the process asks nobody. It writes a `system` line
with the subtype `permission_denied`, and the edit fails.

The message is one line on standard input. The process writes `result` while the input is open, waits for a next
message, and ends with exit 0 about a second after the pipe closes. Only a pipe does that: a fifo that closes does not
end the process.

```json
{"type":"user","message":{"role":"user","content":"Change red to blue in 1.txt."}}
```

**The question** is one line on standard output. `tool_use_id` is the `id` of the `tool_use` block in the `assistant`
line before it. The call has no result until the answer arrives.

```json
{"type":"control_request","request_id":"39fda6b9-…","request":{"subtype":"can_use_tool","tool_name":"Edit","display_name":"Edit","input":{"file_path":"/…/1.txt","old_string":"color: red","new_string":"color: blue","replace_all":false},"description":"1.txt","permission_suggestions":[{"type":"setMode","mode":"acceptEdits","destination":"session"}],"tool_use_id":"toolu_01MaeE…"}}
```

A Bash command has the same shape, with two more fields and a rule as its suggestion:

```json
{"type":"control_request","request_id":"9d39e313-…","request":{"subtype":"can_use_tool","tool_name":"Bash","display_name":"Bash","input":{"command":"sh a.sh","description":"Run a.sh script"},"description":"Run a.sh script","permission_suggestions":[{"type":"addRules","rules":[{"toolName":"Bash","ruleContent":"sh a.sh"}],"behavior":"allow","destination":"localSettings"}],"decision_reason":"This command requires approval","decision_reason_type":"other","tool_use_id":"toolu_01Hes8…"}}
```

**Allow** is one line on standard input. It repeats the `request_id` and hands the question's `input` back as
`updatedInput`:

```json
{"type":"control_response","response":{"subtype":"success","request_id":"39fda6b9-…","response":{"behavior":"allow","updatedInput":{"file_path":"/…/1.txt","old_string":"color: red","new_string":"color: blue","replace_all":false}}}}
```

**Deny** gives the agent a reason. The `message` is the text of the call's result, and the turn goes on:

```json
{"type":"control_response","response":{"subtype":"success","request_id":"dc76f975-…","response":{"behavior":"deny","message":"The person said no."}}}
```

**Allow for the rest of the session** is an allow with `updatedPermissions`. After it, the tool's next calls ask nothing:

```json
{"type":"control_response","response":{"subtype":"success","request_id":"66515cb2-…","response":{"behavior":"allow","updatedInput":{"file_path":"/…/2.txt","old_string":"color: red","new_string":"color: blue","replace_all":false},"updatedPermissions":[{"type":"addRules","rules":[{"toolName":"Edit"}],"behavior":"allow","destination":"session"}]}}}
```

What the chat must do about it:

- **The session ends with the process.** A resumed turn asks again, so **Allow in this chat** must give the later turns
  the rule as an argument.
- **Never send a suggestion back unread.** The one for an edit turns on `acceptEdits` for every file. The one for a
  command names `localSettings`, the checkout's own settings file. Build the rule with the destination `session`.
- **Plan is not read only by itself.** An Edit in the plan mode comes to the host as a question. `ExitPlanMode` does
  too, with `plan` and `planFilePath` in its `input` and `"requires_user_interaction":true`. Observed: an allow of it
  ends the plan mode, and the agent then edits, with a question for each edit. At **Plan** the server must deny every
  question, and the turn has no `ExitPlanMode`.
- **The agent in plan mode writes its plan** as a file in `~/.claude/plans`, with no question. The checkout does not
  change. Claude Code ran these turns on Sonnet although the argument named Haiku.
- **Two calls in one message asked one after the other.** Observed with two Bash commands: the second question came
  after the first command had run. Match an answer by `request_id` all the same.
- **The default tool set reaches further than the checkout.** Without `--tools` it also holds `SendMessage`,
  `ListAgents`, `CronCreate` and `RemoteTrigger`. Name the tools of a level.
- **The plan mode asks for a chat tool too**, although `--allowedTools` names it. The server allows it without a card.
  Observed on real turns: the searches and a read of an item then ran.
- **`ExitPlanMode` has an empty `input` when the turn has no `Write`**, because Claude Code reads the plan from the plan
  file.
- **Text before a call can come as a thinking block.** Observed: the agent wrote before `ExitPlanMode`, and that text
  came as `thinking`. A chat's events leave it out, and a reloaded page folds it away. The answer then said only "The
  plan is above".
- **At Plan the plan is the last message of the answer.** The turn has the read tools and the chat tools alone, and the
  brief asks for the whole plan after the last call. Observed on the same message: the whole plan came as text, in the
  events and in the turns after a restart of the server. Told to leave the plan mode and edit, the agent refused and
  named the level. No file of the repository changed, no plan file was written, and the chat went back to `idle`.
- **A rule and a permission mode compare paths as they are written.** With the checkout reached through a link, an edit
  asks at `acceptEdits` and under `Edit(./**)`. With the real path it does not.
- **`acceptEdits` runs simple file commands** on the checkout, such as `touch`, without a question.

Not proven: the picture that a terminal's `--resume` draws. The checkout's transcript holds both turns of the chat under
its id, and that is the file a terminal reads. Also not proven: what an allow of an Edit does while the plan mode is on.

## Non-Goals

- A chat on Codex or OpenCode.
- A terminal in a canvas node, and the session a person opens at a run's Review step. Both keep their embedded
  terminal.
- A process that lives between turns.
- A chat that edits on a server with sign-in or in a hosted workspace.
- A headless run that takes a message while it works.
- A change to requests, to the gates after the plan, or to who may start a run.

## Risks

- **The permission protocol is not in the help text.** The value `stdio` is not documented there, and a new Claude Code
  may change the lines. `scripts/chat-engine-facts.sh --questions` proves them again, with four turns.
- **A chat that edits the checkout while a person edits it.** This is the terminal's risk today. **Changes** shows
  what moved since the chat's first turn.
- **A run cut from the checkout's commit carries that branch's other commits** into its draft pull request. The
  dialog names the branch and the commit. A plan already in the baseline starts from the baseline.
- **The checkout's project settings load in a chat.** Its hooks run, as they do in a terminal. A chat at
  **Read only** keeps today's folder and loads none.
- **Remote access gains a way to edit without a terminal.** It is the owner's paired browser, and it reaches the
  terminal already.

## Glossary

- **Chat**: a conversation with Claude Code that the person steers turn by turn. Never "headless chat".
- **Level**: what a chat may do without asking: read only, ask before edits, edit or plan.
- **Question**: a permission request of Claude Code that waits for the person.
- **Window**: the one place a live session is drawn outside the Chat page. Never "dock" in the interface.
- **Row**: a session's line in a list, which points to its window.
- **Ready plan**: a plan on the checkout that a start names by path and commit.

## Documents

- `implementation-plan.md`: the phases, their deliverables and the stop points.
- `wiki/domains/workspace/concepts/chat.md` and `reference/chat-reference.md`: the chat pages this ticket rewrites.
- `wiki/domains/workspace/concepts/card-agent-sessions.md`, `ai-session-launch.md` and `agent-sessions.md`: the
  session pages.
- `wiki/platform/harness.md` and `harness-reference.md`: the start rules and the step order.
