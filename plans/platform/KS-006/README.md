# KS-006: An agent that decides alone

## Overview

`askQuestions: false` exists at three levels: the server, a workspace and a task. The Headless settings describe it as
"an agent goes on with its best guess and its questions show on the plan approval". Today it only removes the question
gate. The agent is never told that nobody will answer, so it still writes questions, still reports `blocked` when it
thinks it needs a person, and the Jira readiness check still waits for the reporter.

This ticket makes the setting mean what it says. With questions off, an agent takes the best option where the task
leaves a choice open, records each choice, and a person reads the choices at the gates that remain.

```text
askQuestions: true    agent ──open: questions──▶ question gate ──answer──▶ agent goes on
askQuestions: false   agent ──open: choices───▶ no gate ──▶ plan approval and Review list the choices
```

Plan approval and Review stay a person's decision. This ticket changes neither.

## Motivating Gap

- The brief is the same in both settings. `brief.Input` has no field for the setting, and `deliverable` always says of
  `open`: "a question here stops the work until someone answers it"
  (`internal/harness/application/brief/brief.go:24`, `:142`).
- With questions off, `stopsToAsk` passes the `open` list by, but a `blocked` report still stops the run
  (`internal/harness/pipeline.go:207`). An agent that believes it must ask reports `blocked`.
- The readiness check ignores the setting. `readinessOpen` reads only `ReadyCheck`
  (`internal/harness/clarify.go:12`), so a Jira ticket in a ready status still gets the `needs_info` wording, and a
  planner that uses it opens a clarify gate that waits for the reporter.
- The plan gate already carries the planner's `open` list as `questions` (`internal/harness/pipeline.go:151`). It
  labels a recorded choice as a question that nobody is asked. The Review gate carries nothing from the builder.

## Decisions

### One setting

No new setting. `askQuestions` keeps its three levels and its order: the task, then the workspace, then the server
(`Settings.QuestionGate`). A workspaces file declares it per workspace, and the bot sets it per task.

### What the brief says

`brief.Input` gains the setting as `DecideAlone`. With questions off, the brief of every producing role (planner, builder, fixer)
changes in two places:

- **Constraints** gain one line: nobody answers a question during this run. Where the task, the plan or the code
  leaves a choice open, take the option that fits them best.
- **Deliverable**: `open` holds the choices the agent made, each as the choice and its reason in one line. The brief
  says they do not stop the work, and that a person reads them before the change is accepted.

`blocked` keeps one meaning in both settings: the work cannot go on, and no choice of the agent's would change that. A
missing toolchain, a baseline that does not build and a file outside the scope are blockers. An open choice is not.

With questions on, the brief is unchanged.

### Readiness

With questions off, `readinessOpen` is false. The planner gets no `needs_info` wording, and no clarify gate opens. The
other half of the readiness check is unchanged: a Jira ticket in a ready status still starts on its own
(`internal/harness/work.go:113`).

A planner that reports `needs_info` anyway blocks the run with its summary, as it does today without the readiness
check.

### Choices at the gates

`ApprovalContext` gains `choices`, beside `questions`.

| The run's setting | The plan gate carries             | The Review gate carries                                     |
|-------------------|-----------------------------------|-------------------------------------------------------------|
| Questions on      | `questions`: the planner's `open` | Nothing, as today                                           |
| Questions off     | `choices`: the planner's `open`   | `choices`: the last builder's `open`, then the last fixer's |

`questions` always means "someone is asked". `choices` always means "already decided, here to read". The board and the
webhook carry the same two lists.

A person who disagrees with a choice uses the gate's own decisions: reject the plan with a reason, or **Back to Plan**
and **Back to Build** at Review. Their words reach the agent as a must-fix finding, which outranks its own choice.

## Non-Goals

- No run without a person. Plan approval and Review keep their gates and their settings.
- No new setting, and no change to the default: questions stay on unless a level turns them off.
- No change to what a reviewer role reports. Reviewers report findings, not choices.
- No retry when an agent reports `blocked`. A person resumes the run, as today.

## Glossary

| Term          | Meaning                                                             | Maps To (code)                |
|---------------|---------------------------------------------------------------------|-------------------------------|
| Question      | Something an agent asks a person. It stops the round until answered | `open`, gate `question`       |
| Choice        | A decision an agent took alone where the task left one open         | `open`, `choices`             |
| Question gate | The stop an agent's question opens                                  | `Settings.QuestionGate`       |
| Readiness     | The planner's check that a Jira ticket says enough to plan from     | `readinessOpen`, `needs_info` |
| Blocker       | A reason the work cannot go on that no choice resolves              | report `status: blocked`      |

## Documents

- [Implementation Plan](implementation-plan.md)
