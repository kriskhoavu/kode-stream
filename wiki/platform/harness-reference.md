---
slug: platform-harness-reference
title: Engineering Harness Reference
pageType: REFERENCE
topics: harness, queue, leases, stages, engines, scope
summary: Reference for the harness's storage, queue, state machines, stages, engine adapters, scope rules, and the board's API.
sourceRef: |
  PM-044 (plan retired) | Solution 01 backend
  PM-044 (plan retired) | Implementation plan
  KS-005 (plan retired) | Implementation plan
  KS-006 (plan retired) | Implementation plan
  PM-044 (plan retired) | Model policy
  KS-011 (plan retired) | A chat reads. Changes go through tasks
  KS-012 (plan retired) | The image holds the engines it names
  KS-014 (plan retired) | Headless is started, never talked to
  KS-014 (plan retired) | A ready plan starts at the plan check
lastVerified: 2026-12-26
---

## Package And Ownership
<!-- chunkId: platform-harness-reference-package -->
<!-- keywords: internal/harness, removable, adapters, ports -->

[live] The harness is the `internal/harness` tree. Only the composition root, the HTTP transport and the SQL storage import its service. The CLI, the hosted workspaces, the settings file, the Canvas and the chat import only its `domain` and `profiles` packages, and the chat imports `domain` alone. Evidence: `internal/server/server.go:264`, `internal/storage/storage.go:47`, `internal/canvas/agent_nodes.go:9`, `internal/chat/ports.go:7`.

Adapters depend on ports and the domain. Application packages hold the pure parts: ranking, briefs and reports, scouting, the event feed and webhook payloads. Stage logic lives in the `harness` package, because each step needs the repository, the feed and the settings in one transaction.

## Storage And The Queue
<!-- chunkId: platform-harness-reference-storage -->
<!-- keywords: migration 12, conditional update, lease, write lock -->

[live] Migration 12 adds the core harness tables. Migrations 13, 14, 16, 17 and 18 add the review stage, the cost basis, tasks per workspace, `harness_sequences` and an agent run's profile. Migration 24 clears `maxConcurrentRuns` from the stored workspaces, so each takes the default until a person chooses a number. Evidence: `internal/storage/storage_migrations.go:278`, `internal/storage/storage_migrations.go:230`.

[live] Every change is one conditional update on ID, state and revision. Zero rows means another writer won, and the API returns 409. Evidence: `internal/storage/sql_harness_repository.go:88`.

[live] A task may hold a ready plan: `plan`, with its `path`, its full `commit` and the `branch` that shows it. A reset and a cancel keep it. A run that starts from it has `adoptedPlan: true` and its `planPath` from the start. Evidence: `internal/harness/domain/entities.go:69`, `internal/harness/domain/run.go:46`, `internal/harness/work.go:169`.

[live] A role loop claims the oldest queued agent run of its roles in a transaction that takes the store's write lock when it begins, under a lease it extends every 30 seconds. An expired lease interrupts the agent run and requeues it while attempts remain. Start-up interrupts every running agent run. Evidence: `internal/storage/sql_harness_agent_runs.go:98`, `internal/harness/lifecycle.go:13`.

The harness runs as one replica. Code inside a transaction uses only that transaction's repository: another connection waits for the transaction's write lock.

## Ranking And Sources
<!-- chunkId: platform-harness-reference-ranking -->
<!-- keywords: score, pin, re-ranker, local folder, stale task -->

[live] A task's score is its source priority, label boosts, half a point per waiting day up to five, a manual override, and 1000 when pinned. Each term is a readable reason. An optional model re-ranker may only permute the unpinned tasks among the top N. Evidence: `internal/harness/application/queue/ranker.go:42`, `internal/harness/application/queue/ranker.go:116`.

[live] A source is Jira, GitHub, Bitbucket or a local folder. Evidence: `internal/harness/adapters/scout/local/local.go:41`, `internal/harness/domain/entities.go:12`.

- A local folder holds one Markdown file per task: the file name is the key, the first `# ` heading the title, the rest the body. A relative folder resolves inside the checkout.
- A workspace may read several local folders. Every folder but one has a name, and a named folder's keys read `<name>.<file key>`, so `ops/T-1.md` in the folder named `ops` is task `ops.T-1`. Evidence: `internal/harness/domain/settings.go:93`. Jira, GitHub and Bitbucket stay one source each per workspace.
- A local task belongs to its workspace, so two workspaces may each hold task `T-1`. A tracker ticket is one task across every workspace that finds it. Evidence: `internal/harness/application/scout/poller.go:142`.
- A workspace with a local folder hands off by pushing its branch to origin. It opens no pull request.
- A request is not a source. Its task has kind `request`, which no scout polls, so no poll updates it or marks it stale. Its text is the task's body, and the digest of the caller's idempotency key is its request id. Its `channel` is `webex` or `chat`. `harness_sequences` holds each workspace's next request number. Evidence: `internal/harness/requests.go:76`, `internal/storage/sql_harness_tasks.go:71`.
- A request of channel `chat` starts only when a person asks for it. `autoStart` skips it. Evidence: `internal/harness/work.go:111`.
- A request ends in a draft pull request when its workspace has a GitHub or Bitbucket repository, because the workspace chooses the provider, not the task. Evidence: `internal/harness/stages.go:164`.
- `scripts/harness-sandbox.sh init` builds a sandbox: a tiny Go module with a local bare origin and one task. `next` resets it and adds a new task.

[live] A task its source stops listing goes stale after three successful polls. A done or dismissed task never reopens. A cancelled task stays open, and `POST /api/harness/tasks/{id}/start` queues a new run for it. Evidence: `internal/harness/application/scout/poller.go:18`, `internal/harness/queue.go:198`.

[live] `POST /api/harness/queue/clear` deletes every task no run has touched (discovered, ranked, stale or dismissed) in one workspace or all, and records `task.removed`. The next poll adds back what a source still returns. Evidence: `internal/harness/task_lifecycle.go:158`.

## Settings API
<!-- chunkId: platform-harness-reference-settings -->
<!-- keywords: workspaces entry, workspaceModels, settings file parts -->

[live] `GET /api/harness/settings` returns the defaults plus `workspaces`, one entry per workspace: `enabled`, `autoStart`, `requireReview`, `askQuestions`, `maxConcurrentRuns`, `verificationCommands`, `scope`, `models` and `procedure`. An absent switch follows the default. Evidence: `internal/harness/dashboard_settings.go:26`.

- With `workspaceModels` true, `models` holds every role, and `modelPolicy` is only what a new workspace starts from.
- A save that omits `workspaces` keeps the stored ones.
- `maxConcurrentRuns` is 1 to 8. It is absent until a person chooses a number, and the workspace then holds three runs. A save that omits it keeps the stored number.
- The Test step and the builder's gate run the workspace's test command. With none, Test passes.

[live] `GET /api/workspaces/{id}/settings-file` reads `.kode-stream/settings.yaml`: whether it exists and is valid, its parts, and what an export would write. `POST …/settings-file/export` and `POST …/settings-file/import` take `{parts}` from `provider`, `pipeline`, `tests`, `scope`, `models`, `procedure` and `sources`. Export keeps unnamed parts and refuses to overwrite an invalid file. Import refuses a part the file lacks. Evidence: `internal/server/api/settings_file_controller.go:77`.

## Stages
<!-- chunkId: platform-harness-reference-stages -->
<!-- keywords: review rounds, question gate, clarify gate, draft pr -->

[live] Question gate: a producer report that is `blocked` or lists `open` questions stops its round at a `question` gate. The card and **Needs you** show the questions. The answer sends the same role out again with questions and answer in its brief. A rejection cancels the run. The gate is on unless settings, workspace or task turn it off, and the task wins. Evidence: `internal/harness/pipeline.go:198`, `internal/harness/domain/settings.go:326`.

[live] With the question gate off, `askQuestions: false`, no gate asks anyone. Evidence: `internal/harness/application/brief/brief.go:85`, `internal/harness/pipeline.go:147`, `internal/harness/clarify.go:12`.

- A producing role's brief says that nobody answers, to take the best-fitting option, and to list each choice with its reason in `open`. A reviewer's brief is the same with the gate on or off.
- `open` then holds choices, and they stop nothing. The plan approval's context carries the planner's as `choices`. The Review approval carries the last builder's, then the last fixer's, without repeats. `questions` stays empty.
- A `blocked` report blocks the run with its summary. So does `needs_info`.
- The readiness check adds nothing to a brief, and no `clarify` gate opens.

[live] Clarify gate: a Jira source's `checkReady` (absent means off) and `readyStatuses` (empty means `READY`, any case) appear in the Jira card of a workspace's **Integrations** tab, under **Task intake**, as "Start ready tickets on their own" and "Ready statuses". Evidence: `internal/harness/clarify.go:12`, `internal/harness/domain/settings.go:44`, `web/src/features/integrations/JiraCard.tsx:83`.

- A ticket in a ready status starts on its own, whatever Auto-start says.
- The rest of this list needs the question gate on.
- The planner's brief adds the reporter and latest comments. If the ticket is not plannable, the planner reports `needs_info` with the problem and questions, and writes no plan.
- The run waits at a `clarify` gate. The task sets `waitingFor` to the reporter and `needsYou` false. The gate holds a draft comment that mentions the reporter: `[~accountid:…]` on Jira Cloud, `[~name]` on Jira Server.
- After each poll, a new comment by anyone but the assignee decides the gate on channel `source` and reruns the planner. **Continue anyway** with a note does the same and ends the check. **Dismiss** with a reason cancels the run.
- After three replies the check closes, and further questions use the `question` gate.
- A clarify gate is not listed under **Needs you**.

[live] A plan stage starts at the Planner. In a run with `adoptedPlan` that has had no Planner, it starts at the plan checker, unless the stage carries a blocking finding. Evidence: `internal/harness/pipeline.go:276`, `internal/harness/work.go:152`.

- That checker's report also gives `difficulty`, which the run takes, and a `summary` of the plan. A later plan approval shows the Planner's summary, else the checker's.
- When it approves, the `plan_approval` stage is stored with state `skipped`, a finished state, and the run enters `implement`. No approval is opened. Evidence: `internal/harness/pipeline.go:285`, `internal/harness/domain/transitions.go:115`.
- When it requests changes, the next round starts at the Planner, and the plan approval opens as in any run.
- The Agent Stream shows Plan as skipped while such a run has no Planner. Evidence: `web/src/features/harness/pipeline.ts:167`.

[live] Plan and build each run up to three producer and reviewer rounds. Requested changes carry into the next brief. The last round blocks the run with a resume approval. A failed agent run retries within three attempts. A missing report gets one reminder. Evidence: `internal/harness/pipeline.go:445`, `internal/harness/pipeline.go:134`.

[live] After each builder and tester run, the harness reverts paths outside scope and runs the verification commands. A failure sends the builder back with the end of the log. Evidence: `internal/harness/build.go:59`, `internal/harness/build.go:220`.

[live] QA runs the verification and the runtime smoke check twice. Both must pass, with at most two tester rounds. The draft PR stage pushes `harness/<key>-<run>` as `feature/<key>-<run>`, which matches hooks such as `feature/[A-Z0-9]+-\d+-.+`, and opens a draft pull request on GitHub or Bitbucket, retrying a minute apart. Evidence: `internal/harness/stages.go:77`, `internal/harness/adapters/worktree/gitworktree/gitworktree.go:21`.

[live] Review follows QA while `requireReview` is on. Its `review` gate takes `approve` (hand off), `reject` (back to Build) or `replan` (back to Plan). The last two need a reason. Evidence: `internal/harness/approvals.go:301`, `internal/harness/pipeline.go:294`, `internal/harness/approvals.go:49`.

- Every decision first commits uncommitted worktree changes as `Apply the review of …`.
- A hand-off goes straight to the draft PR when the commit is the one QA last verified (`lastGate.head`). Otherwise a QA stage marked `reviewed` runs first.
- Back to Build or Plan starts that stage with the reason as a blocking finding.
- `POST /api/harness/runs/{id}/review-session` starts the person's embedded session in the worktree, on the run's branch, with intent `harness_review`. Only a run at Review accepts it.

[live] A request sent back at Review or plan approval reaches the next producer as a blocking finding, and every later checker as a request on top of the issue. Evidence: `internal/harness/approvals.go:329`.

[live] A run's worktree lives under `<data dir>/harness/worktrees/`, outside every workspace. `KS_HARNESS_WORKTREE_ROOT` moves it. Evidence: `internal/harness/harness.go:49`.

[live] A passed run's worktree is removed at once. A cancelled or failed run keeps its worktree for `retentionDays`, and its branch after that. Evidence: `internal/harness/stages.go:276`.

## Model Policy
<!-- chunkId: platform-harness-reference-model-policy -->
<!-- keywords: default models, permission mode, allowed tools, turn limit, spending cap -->

[live] Every new workspace copies these defaults. Evidence: `internal/harness/domain/model_policy.go:35`.

| Role            | Engine        | Model                         | Turns | Permission mode |
|-----------------|---------------|-------------------------------|-------|-----------------|
| `planner`       | `claudecode`  | `opus`                        | 60    | `acceptEdits`   |
| `plan_reviewer` | `claudecode`  | `opus`                        | 25    | `plan`          |
| `coder`         | `claudecode`  | `sonnet`, `opus` on hard work | 120   | `acceptEdits`   |
| `code_reviewer` | `claudecode`  | `opus`                        | 40    | `plan`          |
| `qa_fixer`      | the `coder`'s | the `coder`'s Easy model      | 60    | `acceptEdits`   |

- Producers may read, write and edit, and run `git diff`, `git log` and the test commands. Reviewers only read, and `plan` mode lets them edit nothing.
- Every role is refused `git commit`, `git push`, `git checkout`, `git switch`, `git reset` and `rm -rf`. Evidence: `internal/harness/domain/model_policy.go:33`.
- The caps are 200 turns and 25 US dollars per agent run. Claude Code receives the spending limit as `--max-budget-usd`. Evidence: `internal/harness/domain/settings.go:366`, `internal/harness/adapters/engine/claudecode/claudecode.go:77`.

[live] The optional re-ranker posts the top unpinned tasks to `<endpoint>/chat/completions` of an OpenAI-compatible service. It applies only an exact permutation of those tasks, and any other answer keeps the rules' order. Evidence: `internal/harness/adapters/ranker/openai/openai.go:82`.

## Engines And Briefs
<!-- chunkId: platform-harness-reference-engines -->
<!-- keywords: claude code, codex, opencode, process group, task-data -->

[live] Each engine runs in its own process group. Cancel sends SIGTERM, then SIGKILL after five seconds. The lease is the wall-clock limit. Evidence: `internal/cliprocess/cliprocess.go:49`.

[live] The server starts each engine and each verification command under `kode-stream guard`, which leads the process group. The guard ends the group when the server is gone, also after a kill that cancels nothing. Windows has no guard. Evidence: `internal/harness/adapters/engine/process/stream.go:44`, `internal/harness/build.go:135`, `internal/cliprocess/cliprocess.go:135`, `internal/cliprocess/process_unix.go:40`.

[live] Claude Code runs as `claude -p --output-format stream-json`, with model, turn limit, permission mode, tool lists, session ID and spending limit as flags and the brief on stdin. Evidence: `internal/harness/adapters/engine/claudecode/claudecode.go:57`.

Codex runs `codex exec --json`, with its sandbox in place of the permission mode. OpenCode runs `opencode run --format json` with the brief attached as a file. Each engine reports the settings it cannot pass.

[live] A brief has six parts. Outside text sits inside task-data delimiters after a sentence saying it is data. The report is read from `.harness/report.json`, or from a final fenced block that opens with ```` ```json harness-report ````, capped at 64 KB and validated per role. Evidence: `internal/harness/application/brief/compose.go:10`, `internal/harness/application/brief/report.go:19`.

## Engines That Count
<!-- chunkId: platform-harness-reference-held-engines -->
<!-- keywords: KS_ENGINES, refused role, workspaces check, missing cli -->

[live] `KS_ENGINES` lists the engines whose CLI the image holds, separated by commas: `claudecode`, `codex` or `opencode`. The image sets it. Unset, as on a local server, every engine counts. Evidence: `internal/workspace/settingsfile/engines.go:13`, `internal/workspace/settingsfile/engines.go:19`.

| Where a role names an engine that does not count | What happens                                                                               | Evidence                             |
|--------------------------------------------------|--------------------------------------------------------------------------------------------|--------------------------------------|
| The workspaces file, at start                    | The server does not start                                                                  | `internal/server/server.go:304`      |
| `kode-stream workspaces check`                   | The check fails                                                                            | `cmd/kode-stream/main.go:106`        |
| A save of the settings that moves a role there   | The save is refused                                                                        | `internal/harness/harness.go:275`    |
| Settings that had the role there before          | The role stays, so the other settings can be saved. Its runs wait, and the status says why | `internal/harness/credentials.go:42` |

[live] The first three refuse with one text, such as "workspace shop role coder: the image does not hold engine codex, only claudecode". In the workspaces file, a role that names a profile counts as the profile's engine, and a role without a name as the built-in default. A workspace whose harness is off there is not checked. Evidence: `internal/workspace/settingsfile/engines.go:50`, `internal/workspace/hosted/providers.go:32`.

[[platform-application-reference]] has the manifest, the build argument and how to add a CLI.

## Scope
<!-- chunkId: platform-harness-reference-scope -->
<!-- keywords: protected paths, plans folder, revert, advisory finding -->

[live] The planner may change only `plans/`. A builder and a tester may change the workspace's scope plus the plan folder. `.git/`, `.harness/`, `.claude/`, `.kode-stream/` and `.github/workflows/` are never in scope. Reverted paths become an advisory finding. Evidence: `internal/harness/build.go:19`.

## Board API
<!-- chunkId: platform-harness-reference-api -->
<!-- keywords: capability, event stream, last-event-id, transcript -->

[live] Board routes live under `/api/harness`. Reads need the read capability. Changes need the `harness` capability, and the review session needs `terminal`. Evidence: `internal/server/api/gin_routes.go:191`, `internal/server/api/gin_routes.go:196`.

| Route                                                | Behavior                                                                                                                                     |
|------------------------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------|
| `POST /api/harness/tasks/{id}/remove`                | Stops any run, deletes the task with runs, stages, agent runs, approvals, branch sessions and worktrees. Records `task.removed`. Events stay |
| `GET /api/harness/runs/{id}/changes`                 | Files the run changed, with lines added and removed                                                                                          |
| `GET /api/harness/runs/{id}/diff?path=`              | One file's diff, at most 512 KB. An unchanged path is 404                                                                                    |
| `GET /api/harness/runs/{id}/plan`                    | Changed files under `plans/`, at most 40 text files of 256 KB each                                                                           |
| `GET /api/harness/runs/{id}/tree?path=`              | One folder of the run's copy, ignored files left out. Read from its worktree, then its branch                                                |
| `GET /api/harness/runs/{id}/file?path=`              | One file of the run's copy, read only, at most 2 MB. A path the copy lacks is 404                                                            |
| `GET /api/harness/events`                            | Replays events after `Last-Event-ID`, then streams, with a keepalive every 15 s. A slow subscriber gets `reset`                              |
| `GET /api/harness/agent-runs/{id}/transcript?limit=` | Last text turns of the CLI's own transcript. The harness stores only its path                                                                |
| `GET /api/workspaces/{id}/jira/issues/{key}`         | The task's Ticket tab. `?refresh=1` refetches. A task stores only status, priority, assignee and labels                                      |

Changes, diff and plan read the worktree while it exists, else the `harness/*` branch, else the pushed `feature/*` branch, and say which. Evidence: `internal/harness/task_lifecycle.go:31`, `internal/harness/run_inspection.go:70`, `internal/server/api/harness_sse.go:24`, `internal/harness/reads.go:83`, `internal/jira/jira_service.go:109`.

[live] `POST /api/harness/tasks` and `POST /api/harness/tasks/{id}/start` take an optional `plan` with `path` and `commit`. The server checks it before it queues the task, and adds the branch itself. The path must be a plan folder of the task's key that the board shows, on the checkout or on another branch. The commit, 7 to 64 hexadecimal characters, must hold that folder. A start without `plan` keeps the one the task holds, and a start with one replaces it, also on a queued task. Evidence: `internal/server/api/harness_task_handlers.go:107`, `internal/harness/queue.go:297`, `internal/workstream/plan_branches.go:320`.

| Code                 | Status | Meaning                                             |
|----------------------|--------|-----------------------------------------------------|
| `plan_not_found`     | 404    | The path is not a plan folder of the task's key     |
| `plan_not_committed` | 409    | The commit is unknown, or it does not hold the plan |

Evidence: `internal/server/api/harness_controller.go:36`.

[live] Both routes also take an optional `askQuestions`, the task's own choice for Questions. A start saves the choice and the start in one transaction. A call without it leaves the task's choice as it is. Until the person touches the dialog's **Questions**, it shows what the server will use: the task's own choice, then the workspace's, then the one for every task. Evidence: `internal/harness/queue.go:250`, `internal/harness/queue.go:513`, `internal/harness/domain/settings.go:326`, `web/src/features/workstream/RunWithHarnessDialog.tsx:70`.

## Not supported
<!-- chunkId: platform-harness-reference-not-supported -->
<!-- keywords: engine fallback, second replica, installed at start -->

[live] A role on an engine that does not count never falls back to another engine, and the server installs no CLI. Evidence: `internal/harness/credentials.go:52`.

## Known conflicts
<!-- chunkId: platform-harness-reference-known-conflicts -->
<!-- keywords: existing role, lost cli, locked settings -->

- "The server refuses every role on an engine the image lacks." In the settings it refuses only a move to such an engine. A role that was there before stays, and its runs wait. Evidence: `internal/harness/harness.go:275`.

The feature itself is [[platform-harness]].
