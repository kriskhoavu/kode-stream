---
slug: platform-harness
title: Engineering Harness
pageType: CONCEPT
topics: harness, agents, orchestration, approvals, queue, coding cli
summary: The harness finds issues, ranks them, and runs coding CLIs in worktrees from plan to draft pull request, with a person deciding each gate.
sourceRef: |
  PM-044 (plan retired) | Overview
  PM-044 (plan retired) | Solution 01 backend
  PM-044 (plan retired) | Solution 03 bot contract
  KS-001 (plan retired) | Harness on a server
  KS-003 (plan retired) | Cloud is headless
  KS-004 (plan retired) | One board, one item page
  KS-005 (plan retired) | Overview
  KS-006 (plan retired) | Overview
  KS-008 (plan retired) | Provider profiles
  KS-009 | A server with sign-in keeps its limits
  KS-011 (plan retired) | A chat reads. Changes go through tasks
  KS-012 (plan retired) | The image holds the engines it names
  KS-014 plan | Headless is started, never talked to
lastVerified: 2027-01-01
---

## What It Does
<!-- chunkId: platform-harness-what-it-does -->
<!-- keywords: planner, builder, reviewer, draft pull request -->

[live] The harness turns issues into draft pull requests. Scouts fill a ranked queue. A person starts a task. An orchestrator moves its run through plan, plan approval, build, test, review and draft pull request. A run from a **ready plan** starts at the plan check, and a plan that passes it goes to the build. Evidence: `internal/harness/domain/transitions.go:122`, `internal/harness/work.go:68`.

[live] A task comes from a source the workspace declares, or as a **request**: text that a chat bot sends or that an agent writes in a [[workspace-chat]], which the harness keeps in the task. Every workspace takes requests, with no setting. A request's key is `REQ-<n>`, the workspace's next number. Evidence: `internal/harness/requests.go:42`, `internal/storage/sql_harness_tasks.go:96`.

Each role is a coding CLI run headless in the run's own git worktree: planner, plan checker, builder, code checker and tester. Claude Code is the default. Codex and OpenCode run the same roles through the same port. The harness has no model runtime of its own.

## A Repository's Own Procedure
<!-- chunkId: platform-harness-repository-procedure -->
<!-- keywords: role skills, track, skill file, brief -->

[live] A workspace can name the skill, and an optional track, that each role follows: `planner`, `plan_reviewer`, `coder` or `code_reviewer`. Set it in the role's row under Roles on the workspace's **Harness** tab. Evidence: `internal/harness/build.go:253`, `internal/harness/application/brief/brief.go:125`.

[live] A person sets one Builder. The fixer of a failed test, `qa_fixer`, takes the Builder's engine, profile, Easy model, skill and track each time settings are saved, and keeps only its own turns. Evidence: `internal/harness/domain/settings_normalize.go:117`.

- The brief tells the role to follow that skill and track, or to read `.claude/skills/<skill>/SKILL.md` where the CLI cannot load skills.
- The brief's scope, constraints, report and verification still win over the skill.
- A question the skill would ask the user goes into the report's `open` list.
- A role without a skill keeps the built-in instructions.
- Saving refuses a skill or track with characters outside the allowed set.

## Defaults And A Workspace's Own Choices
<!-- chunkId: platform-harness-workspace-settings -->
<!-- keywords: workspace override, per-workspace models, readiness check -->

[live] The harness switches under Settings are defaults. A workspace may override them, and it owns its models. Role pauses and slots are set once, under Settings. The intervals and the retention have no screen and no route, so they keep the defaults of the code. The harness has no setting for tool permissions. [[workspace-settings]] has the full split. Evidence: `internal/harness/domain/settings.go:198`, `internal/harness/dashboard_settings.go:48`, `internal/harness/domain/settings.go:379`, `web/src/features/harness/HarnessSettings.tsx:196`.

[live] With the readiness check on, a Jira ticket in a ready status starts on its own. The Planner first checks that the ticket says enough to plan from. If not, the task waits for the ticket's reporter: the card reads "Waiting for <reporter>", and the panel holds the problem, the questions and a comment to copy onto the ticket. Kode Stream posts nothing to Jira. A reply on the ticket sends the Planner on. **Continue anyway** or **Dismiss** decide without the reporter. Evidence: `internal/harness/clarify.go:12`, `web/src/features/harness/GateCard.tsx:19`.

## Who Decides
<!-- chunkId: platform-harness-who-decides -->
<!-- keywords: approval gate, start, resume, hand off -->

[live] Work starts only on **Start**, unless `autoStart` is on. A request from a chat always waits for **Start**, also with `autoStart` on, because an agent wrote it. A plan a Planner wrote or changed reaches the builder only after a person approves it. A blocked run resumes only on a person's approval. Evidence: `internal/harness/work.go:109`, `internal/harness/approvals.go:40`.

[live] A person who starts a run from a ready plan has chosen that plan, so the run asks for no plan approval while the plan stays as it was. The plan check reads it first, and rates the work and sums the plan up in the Planner's place. Evidence: `internal/harness/pipeline.go:270`, `internal/harness/pipeline.go:285`, `internal/harness/application/brief/brief.go:109`.

- A plan that passes goes to the build. The run records its plan approval as `skipped`.
- A plan that the check sends back goes to the Planner. The changed plan then waits at the plan approval, as any plan does.
- **Back to Plan** at Review also sends the plan to the Planner, and then to the approval.

[live] **Run headless** is on a card, on its item page and in a chat of the card. For a key whose plan is on the checkout it starts from that plan. The dialog names the branch and the commit, and lists the plan's files that are not committed. Start then commits the plan's folder alone, as the person, with a message they may change. Without the `git` capability the dialog says what to commit and keeps Start off. When a start fails, the dialog stays open and says why. A second try goes on from the commit that the first one made. Evidence: `web/src/features/workstream/RunWithHarnessDialog.tsx:57`, `web/src/features/workstream/useReadyPlan.ts:50`, `internal/git/git_mutations.go:49`.

[live] A run whose tests pass waits at Review while `requireReview` is on, the default. The person opens a session in the run's worktree from the Review step in Agent Space, tries the change and edits it. Evidence: `internal/harness/pipeline.go:339`.

[live] Opening that session needs the `terminal` capability. A server with sign-in turns it off for everyone, so its Review step reads "Sessions are off on this server" and keeps the three decisions below. `KS_DISABLE=terminal` does the same on any server. To edit by hand, a person checks the `harness/*` branch out on their own machine. Evidence: `internal/server/api/gin_routes.go:196`, `internal/system/runtime_config.go:51`, `web/src/features/sessions/HarnessReviewPanel.tsx:111`.

- **Hand off** commits the person's changes and opens the draft pull request. It reruns the tests first if anything changed since they passed.
- **Back to Build** and **Back to Plan** send the person's words to the Builder or Planner as a must-fix finding. The run returns to Review once its tests pass.

[live] An agent that cannot decide alone stops its round and asks, while `askQuestions` is on, the default. With `askQuestions` off, nobody is asked. Evidence: `internal/harness/application/brief/compose.go:147`, `internal/harness/pipeline.go:147`.

- The Planner, Builder and Fixer take the option that fits the task, the plan and the code best, and record each choice with its reason.
- The plan approval lists the Planner's choices, and Review lists the Builder's and the Fixer's, under "Choices the agent made". They need no answer. To change one, ask for changes and say which.
- A ready Jira ticket still starts on its own, and its reporter is not asked.
- An agent reports a blocker only when no choice would help: a missing toolchain, a baseline that does not build, or a needed file outside the scope. The run then blocks and waits for a person.

A gate can be decided on the Workstream board, in a chat that holds the task, or from Webex through the bot. The decision records its channel and actor. A decision in a chat is a person's decision in the browser, so it has channel `dashboard`. See [[platform-harness-bot-contract]].

[live] A **channel** says where a request or a decision came from: `dashboard`, `webex`, `api`, `source` or `chat`. Only a request has channel `chat`, never a decision. A task keeps its channel through a reset. Evidence: `internal/harness/domain/approval.go:18`, `internal/harness/task_lifecycle.go:149`.

## Where It Runs
<!-- chunkId: platform-harness-where-it-runs -->
<!-- keywords: sign-in, hosted workspace, service identity, provider profile, providers file -->

[live] The harness runs coding CLIs on the machine that serves Kode Stream. It runs on every server, with or without sign-in. Evidence: `internal/harness/lifecycle.go:13`, `internal/server/server.go:254`.

[live] A server with sign-in runs the harness as one service identity. Its workspaces are hosted: `KS_WORKSPACES_FILE` declares them, an admin adds more from `KS_ALLOWED_REMOTES`, and the server clones each one into its data directory at start, or fetches it. A server without sign-in clones the declared workspaces beside the ones people register in the browser. A workspace that fails to clone is reported unready, and the rest start. Evidence: `internal/workspace/hosted/sync.go:43`, `internal/server/server.go:294`.

- The file's harness settings apply at every start. The board shows them, and saving a change to one returns 409 `declared`.
- Each run fetches the workspace's default branch before it cuts its worktree.
- A decision on the board records the signed-in person who made it, with channel `dashboard`.

[live] An engine reaches a model through a provider profile: one file of the catalog in `internal/harness/profiles/`, with its engine, its billing and its fields. The providers file, `KS_PROVIDERS_FILE`, gives each profile's values, keyed by profile id. `deploy/headless-harness.md` lists the catalog, the file's format and the profile states. Evidence: `internal/harness/profiles/catalog.go:24`, `internal/harness/profiles/set.go:128`.

[live] A role runs only on an engine whose CLI the server's image holds, by default Claude Code alone. The server refuses to move a role to another engine, and the runs of a role that was there before wait. A local server limits nothing. Evidence: `internal/harness/harness.go:275`, `internal/harness/credentials.go:42`. See [[platform-harness-reference]].

[live] A role names a profile (`harness.models.<role>.profile`) or an engine, never both. A role that names an engine runs on that engine's one configured profile. Evidence: `internal/harness/credentials.go:51`, `internal/harness/profiles/set.go:128`.

- On a server nobody signs in to, an engine with no configured profile runs on the CLI's own sign-in. An engine with several stops, and **Needs you** names the profiles to choose from, never a value.
- On a server with sign-in, an engine with no configured profile also stops. A role of the workspaces file on an unknown, not configured or stopped profile, or on an engine with none or several, stops start. Evidence: `internal/harness/credentials.go:60`, `internal/server/server.go:308`, `internal/workspace/hosted/providers.go:72`.
- `kode-stream workspaces check <file> --providers <file>` applies the start rule of a server with sign-in before an install.

[live] A server reads the providers file once, at start. A server with sign-in reads it before it seals its environment, and refuses to start while a profile's variable, such as `ANTHROPIC_API_KEY`, is in its own environment. An engine's process receives the variables of its run's profile and of no other profile. Evidence: `internal/server/profiles.go:20`, `internal/harness/work_execute.go:112`.

[live] A profile field declared as a file is written once under `<data dir>/profiles/`, with mode 0600, and never overwritten, because a CLI refreshes its own sign-in file. A profile's configuration files, such as OpenCode's, are written again before each run. Evidence: `internal/harness/profiles/set.go:259`, `internal/harness/profiles/set.go:275`, `internal/server/profiles.go:29`.

[live] On a server with sign-in, an agent run whose output shows a refused credential stops its profile, not its engine: a run on another profile of the same engine still starts. No run starts on that profile until a restart, and the chat bot receives `engine.unavailable`. A server nobody signs in to stops nothing. Evidence: `internal/harness/credentials.go:160`.

[live] Settings list every profile of the catalog with its engine, its billing, its state and the fields the providers file gives, never a value. A role's editor offers the profiles of its engine. Evidence: `web/src/features/harness/HarnessSettings.tsx:106`.

## What It Will Not Do
<!-- chunkId: platform-harness-boundaries -->
<!-- keywords: never commit, transcript, budget -->

[live] Agents never commit, push or switch branches. The harness commits on `harness/*` branches only, after a plan that was approved or was ready, an approved build, passing tests and a Review decision. Evidence: `internal/harness/adapters/worktree/gitworktree/gitworktree.go:66`.

[live] A run starts its worktree from the baseline. A run from a ready plan starts from the commit the task holds. When the task holds no plan and the key's plan is on a branch other than the checkout, such as `feature/<KEY>`, the run starts from that plan's commit instead, after a fetch of `origin`. The Planner's brief then names the plan folder and asks it to continue the plan in place. The run still cuts and pushes its own branch and never pushes to the branch it started from. Evidence: `internal/harness/work.go:219`, `internal/workstream/plan_branches.go:346`.

[live] No prompt, brief or transcript is stored. An agent run keeps its usage, cost, bounded report and the path of the CLI's transcript. Evidence: `internal/harness/domain/agent_run.go:61`.

[live] Cost is recorded per agent run and summed per day, run, role and model. Each agent run records whether its cost is billed, when its profile is `billed`, or estimated, on a subscription profile or the CLI's own sign-in. `KS_HARNESS_DAILY_BUDGET_USD` stops new agent runs once the day's billed cost reaches it. Running agents finish, and **Needs you** says why nothing starts. Each CLI's own spending limit stays the limit per agent run. Evidence: `internal/harness/credentials.go:140`, `internal/harness/work.go:258`.

## Where It Shows
<!-- chunkId: platform-harness-where-it-shows -->
<!-- keywords: workstream board, needs you, task queue, run link -->

[live] The harness has no page of its own. The Workstream board shows one card per key. The key joins three layers without case: the ticket from the harness's task source, the plan in `plans/<scope>/<KEY>/` on one branch, and the run. Evidence: `web/src/features/workstream/harnessJoin.ts:208`, `web/src/pages/WorkstreamPage.tsx:83`.

- A card opens with its kind and key: "Plan · key", "Task · key" for a ticket from a tracker, "Local task · key" for one from the workspace's task folder, or "Request · key" for a request. The tooltip and the item page name the tracker. A plan off the checkout names its branch on the card.
- A card with a run shows who works on it, its stage and progress. It rings amber when it waits on a person. A plan's stripe is in the accent colour and a task's in the working colour.
- While an agent works, and while the run waits at a person's approval or review, the card shows the run as a rail: a line of the pipeline's steps, with the run's clock and cost. The step in work says what the agent does now, and a light crosses the progress bar while an agent works. A Plan or Build that a checker sent back forks the line and shows its round. In a run from a ready plan, Plan and the approval show as skipped until the plan check sends the plan back. The rail shows three steps, and its arrow shows all eight. The card itself stands still. A step behind the current stage shows its round, and that the Planner changed a ready plan, only once the run's drawer has loaded the run. Evidence: `web/src/features/workstream/cardRail.ts:46`, `web/src/features/workstream/HarnessCardRail.tsx:25`.
- A card is the task's for as long as a task holds its key. A run commits its plan on its own branch when a person approves it, before it records the decision (`internal/harness/approvals.go:114`). The board reads the plans again when a run of the workspace changes its stage, and the same card turns from a task into a plan in place: its stripe changes colour. Evidence: `web/src/features/workstream/harnessJoin.ts:195`.
- A card that changes its column flies there, and the cards it leaves and joins slide to their places. A card a person drags tilts by two degrees in the hand, and stays where it is dropped. A person who asks for less motion sees the browser's own drag picture (`web/src/features/workstream/cardCarry.ts:17`). A board that changes as a whole, such as another checkout or a filter, does not move. The flying card passes under an open drawer. A card that moves again before it lands flies on from where it is, as one card. A hidden page plays no move, and a card that slides outside the window is not animated. The keyboard's place stays on a card that moved. Evidence: `web/src/features/workstream/cardMotion.ts:38`, `web/src/features/workstream/BoardMotion.tsx:19`.
- **Needs you**, above the board, lists what waits on a person. "Worked by" is a facet.

The columns are To do, Draft, In Progress, Review and Done. Evidence: `web/src/features/workstream/harnessJoin.ts:173`, `web/src/shared/api/statusLabels.ts:3`.

| The key has                | Column                                                     |
|----------------------------|------------------------------------------------------------|
| A ticket only              | To do                                                      |
| A plan                     | The plan's `status`, Draft when `plan.yaml` has none       |
| A run that is not finished | Draft until the plan is approved, In Progress, then Review |
| A finished task            | Done, until its plan is on the checkout                    |

- A finished task is one that is done, whose run passed, or that was finished outside the harness. Its card stays in Done while it has no plan or its plan is on another branch: nobody can move that card by hand, and the plan there holds the status its planner wrote. A plan on the checkout is placed by its own `status`. Evidence: `web/src/features/workstream/harnessJoin.ts:202`.
- A plan whose `status` the board does not know shows in Draft, with a warning on the card.
- Dragging a card with an unstarted task from To do to Draft starts it. The card reads Starting until the harness makes the run. It then reads "Waits for the Planner", or "Waits for the Checker" for a ready plan, until that role takes the run. Evidence: `web/src/features/harness/vocabulary.ts:27`, `web/src/features/workstream/harnessJoin.ts:92`.
- A workspace holds a set number of runs at once, three by default and eight at most (`maxConcurrentRuns`). A person sets the number in **Runs at once** on the workspace's **Harness** tab, and the harness uses it from its next look at the queue. A lower number stops no run. A started task whose workspace is full reads "After" and the key of the oldest run ahead, with "+N" for the other runs ahead, and its tooltip says how many runs must end first. Evidence: `internal/harness/work.go:91`, `internal/harness/domain/settings_normalize.go:159`, `web/src/features/workstream/harnessJoin.ts:68`, `web/src/features/workstream/HarnessCardChips.tsx:49`.
- A run in state `running` holds its place, also at a question, a plan approval and a Review. A blocked run frees its place. A resume takes the run back with no check of the limit, so a workspace can then hold more runs than its number. Evidence: `internal/harness/work.go:73`, `internal/harness/pipeline.go:138`, `internal/harness/approvals.go:190`.
- A role's own limit, **At once** under Settings, is one by default and eight at most. It holds for every workspace together, so three runs still build one after another while the Builder has one place. A run whose agent is queued reads "Waits for the" and the role, with no spinner and no clock, on the card, on the run tab and in Chat. The agent stays queued while its role has no place, is paused, or has no budget left for the day. A queued fixer reads "Waits for the Builder", and a Test step that is not taken reads "Waits for the Tester". Evidence: `internal/harness/domain/settings.go:378`, `internal/harness/work.go:254`, `web/src/features/workstream/harnessJoin.ts:92`, `web/src/features/harness/vocabulary.ts:90`.
- The builder's check and the Test step take turns at the test commands of one workspace. The commands of two runs never overlap, because they may share a port or a database. A run that waits for its turn renews its lease. The Test step takes one run at a time on the machine, and a hand-off does not wait for it. Evidence: `internal/harness/testing_turns.go:33`, `internal/harness/testing_turns.go:41`, `internal/harness/stages.go:32`.
- Dragging a card without an active run writes its plan's `status`, only when the plan is on the checkout. While a run is active, the harness owns the column and the card does not drag.
- The List layout shows the Task Queue, the tasks in the order the harness takes them, and then the plans without a task. A task row and a plan row have the same six cells in the same columns: a lead mark, the key, the title, the score or the owner, the state, and the actions. On a window of 900 px or less a row is three lines: the key and the state, the title, then the score or the owner and the actions. Evidence: `web/src/features/workstream/workList.css:3`, `web/src/features/workstream/workList.css:93`, `web/src/features/harness/QueueList.tsx:65`, `web/src/features/workstream/PlanListView.tsx:58`.
- **Run headless** on a plan card without a task creates the task (`POST /api/harness/tasks`).
- **Refresh** fetches `origin` with `--prune`, then re-indexes. A registered workspace then fast-forwards its current branch with `git pull --ff-only`, unless the branch has no upstream. A hosted workspace resets its baseline branch to `origin`, because nobody edits that clone. A failed pull is a warning, and the scan runs on what is on disk. With the harness on, Refresh also polls the workspace's sources (`POST /api/harness/scout/poll`). Evidence: `internal/workstream/workstream_service.go:98`.

[live] The board reads plans on every plan branch. It shows only the checkout's plans until a person picks All branches in the checkout menu, a choice the browser keeps. The card of a key with a task shows under either choice, because a task is on no branch: a run writes its plan on its own branch, and its card stays on the board and names that branch. The checkout label names the choice. Each Workstream source has branch patterns, `planBranches`, by default `harness/*` and `feature/*`, and each pattern also matches the same name on `origin`. The scan reads a matching branch from its Git tree, without a checkout, and reads it again only after a new commit on the branch or the checkout. A branch shows only the plan folders it changed since its merge base with the checkout. A merged branch shows nothing, so a plan the checkout retired stays gone. An unmerged branch shows the plans it works on, even when it is behind the checkout. A plan folder that the checkout held with the same content after the merge base is not shown either, because a squash merge lands a branch without a merge commit. A plan folder that the checkout held after the merge base and has since removed is retired, and a branch that only edited it does not show it. For one key, the checkout's plan wins, then the plan on the branch with the newest commit. A plan off the checkout is read only. Evidence: `internal/workstream/plan_branches.go:77`.

**Configure workspace**, in the board's toolbar, holds two sections. **Configure source items** beside To do opens it on Sources. Evidence: `web/src/features/workstream/ConfigureWorkspaceDialog.tsx:23`.

- **Sources**: each source's plan branches and how its folders split into board items.
- **Harness**, on one page: the workspace's own provider, harness switches, models and role skills.
- A hosted workspace's sources and declared harness settings are read only.

Task actions:

- **Stop**, after a confirmation, stops a run. The task stays as Stopped, with **Start again** for a new run.
- **Reset**, after a confirmation, deletes every run with its stages, conversations, worktree and local `harness/` branch, and puts the task back in the queue. It keeps the pin, priority and questions setting (`POST /api/harness/tasks/{id}/reset`). Evidence: `web/src/features/harness/ResetTaskButton.tsx:17`.
- **Remove**, after a warning, stops any run and deletes the task with its runs, conversations, sessions, worktree and local branch (`POST /api/harness/tasks/{id}/remove`). If its issue still matches the Finder's search, the Finder adds it back. A removed request is gone for good, because no source lists it, and its number is never given again. Evidence: `web/src/features/harness/RemoveTaskButton.tsx:12`.
- Reset and Remove keep a pushed branch and a pull request at the remote.

[live] Each key has one item page. Its header holds the checkout branch picker, the plan's branch when it is off the checkout, and the pull request. Its Work Item panel has four tabs: **Info**, the ticket, **Quality** and **Agents**. **Agents** counts the key's working agents. It puts the chosen agent in the middle and the agent list in the panel, and the other three give the middle back to the file. The panels stay as they are across a change of tab, and an agent once shown stays drawn behind the file. Folded, the panel shows one icon for each tab, and an icon opens the panel on its tab. The ticket opens from the Jira tab, and the harness row there shows no branch or run state: the header and the Agent Stream already show them. A key without a plan on the checkout opens the plan page with an empty plan folder: **Plan** is rooted where the run wrote the plan or where it will go, and **Explorer** and **Git** are the checkout's. A request's ticket panel shows who sent it and its text, as plain text and read only. Evidence: `web/src/features/item-workspace/PlanWorkspace.tsx:55`, `web/src/features/item-workspace/PlanWorkspace.tsx:189`, `web/src/features/item-workspace/PlanWorkspace.tsx:211`, `web/src/features/item-workspace/ItemAgentsView.tsx:72`, `web/src/features/item-workspace/TaskPlanView.tsx:54`, `web/src/features/harness/runTabs.tsx:30`, `web/src/features/item-workspace/TicketKeyView.tsx:18`.

| The key has                           | Opens on        | The Agents tab                                                 |
|---------------------------------------|-----------------|----------------------------------------------------------------|
| A run that waits on you or is running | Agents          | The run: its gates, its steps and the chosen step              |
| A plan, no run                        | Info            | **Headless** opens **Run headless**                            |
| A run, no plan                        | Agents          | The run. The ticket tab reads the run's plan beside the ticket |
| A plan off the checkout               | Info, read only | Lists its agents. Starting one asks you to switch the checkout |

A plan off the checkout opens in the plan page's own panels, read only. The panels read the plan's folder at its commit, and a line over the tree names the plan's branch. They stay on **Plan**: **Explorer** and **Git** are off, because the checkout holds none of that branch. The Work Item panel has **Info** and **Agents** alone. A headless agent chosen on **Agents** hands the panels its own copy, as on any plan. Evidence: `web/src/pages/ItemWorkspacePage.tsx:71`, `web/src/pages/ItemWorkspacePage.tsx:632`, `web/src/features/item-workspace/snapshotExplorerSource.ts:7`, `web/src/features/item-workspace/PlanWorkspace.tsx:64`.

- The Agents tab keeps the plan page's explorer on the left, the chosen agent in the middle and this key's agents in the Work Item panel: its interactive sessions, the Claude Code conversations that name it, and its harness run. A file opened from the explorer takes the middle, and **Agents** again gives it back to the agent. The files panel's fold button and resize handle open no file, so they leave the agent in the middle. For a request from a chat, a row above names that chat and opens it. [[workspace-agent-sessions]] describes the panels and how they read the run's own copy. Evidence: `web/src/features/item-workspace/ItemAgentsView.tsx:32`, `web/src/features/item-workspace/PlanWorkspace.tsx:84`, `web/src/features/item-workspace/PlanWorkspace.tsx:90`, `web/src/features/item-workspace/TaskChatRow.tsx:11`.
- **New agent** offers **Interactive**, a terminal or a chat that opens in the session window, and **Headless**. Each opens a dialog before anything starts: **Interactive** opens the session's settings, and **Headless** opens **Run headless**, which starts the key's queued task or hands its plan to the harness. Once a session choice is saved, a play button on **Interactive** starts with it in one click. Each says why when it cannot start: the harness is off, already works on the key or has finished it, or the plan is on another branch. A ticket without a plan starts headless only. A chat of the key gives the same reasons, as [[workspace-chat]] describes. Evidence: `web/src/features/workstream/headlessStart.ts:11`.
- The harness row shows the gates waiting for a person, the steps, then the chosen step, as [[workspace-agent-sessions]] describes. **Your review** opens the review panel. A run has no page of its own: its link opens the card's page on the Agents tab. A step's **Plan** tab reads the run's plan files, each on a tab, as a preview, as source or as a diff. Evidence: `web/src/App.tsx:86`, `web/src/features/harness/RunWorkbench.tsx:13`, `web/src/features/harness/workbench/WorkbenchReader.tsx:20`.
- A run's steps show as its **Agent Stream**, on the item page, the task's drawer and beside a chat. Each group of steps is a card that names the step, who does it and what it does now or made. A checker and the fixer hang under the step they serve, on a branch. An agent's card shows its face and its round out of the limit as pips. A person's step, the project's tests and the hand-off show a mark of their own. The stream runs sideways on a page, where an arrow leads from each group to the next. It runs top to bottom in the drawer and beside a chat, where the groups stand on a line with a node for each. The line's colour says how far the work came: done, in play, waiting on a person, or not reached. The step that just got the work lights once, and a light runs along the line into the step at work. Motion stops when the system asks for reduced motion. Evidence: `web/src/features/harness/AgentStream.tsx:37`, `web/src/features/harness/pipeline.ts:65`, `web/src/features/harness/styles/stream.css:1`, `web/src/features/harness/styles/motion.css:4`.
- The plan a run writes is readable before the merge. A step's **Plan** tab reads the run's plan folder from its worktree, uncommitted work included, then from its branch.
- `/harness/runs/{id}` opens the key's item page on the Agents tab, and so does an old `?view=run` link. Every other `/harness` path opens the board. Evidence: `web/src/App.tsx:87`, `web/src/app/router.ts:65`.

Each harness agent round is a **harness session**. [[workspace-agent-sessions]] explains how Agent Space lists them beside interactive sessions.

## Not supported
<!-- chunkId: platform-harness-not-supported -->
<!-- keywords: profile fallback, stopped profile, waiting runs -->

[live] A run never falls back from one profile to another. A stopped profile still resolves, so its runs wait. Evidence: `internal/harness/profiles/set.go:128`.

## Known conflicts
<!-- chunkId: platform-harness-known-conflicts -->
<!-- keywords: one run per workspace, blocked run, resume over the limit, interval setting, tool permissions -->

- "A workspace runs one task at a time." A workspace holds three runs at once by default, and a person sets one to eight. Checked on 2027-01-01. Evidence: `internal/harness/work.go:91`.
- "A run keeps its place while it waits on a person." A run at a question, a plan approval or a Review does. A blocked run frees its place, and its resume does not check the limit. The hint of **Runs at once** still says that a run keeps its place while it waits. Checked on 2027-01-01. Evidence: `internal/harness/approvals.go:190`, `web/src/features/harness/HarnessSettings.tsx:139`.
- "Settings sets the intervals, the retention and the tool permissions." No screen and no route changes the intervals or the retention, and the harness has no setting for tool permissions. Checked on 2027-01-01. Evidence: `internal/harness/dashboard_settings.go:48`.
- "The card reads Starting until a Planner takes it." It reads Starting only until the run exists. Checked on 2027-01-01.

Details: [[platform-harness-reference]].
