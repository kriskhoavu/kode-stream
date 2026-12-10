# Implementation Plan: KS-006 - An agent that decides alone

## Overview

Four phases, one commit each, prefix `KS-006:`. Each passes `make verify`, plus `make test-postgres` for phases that
touch storage. The commit of a phase marks it in `plan.yaml` (`in_progress` after the first, `done` after the last).

## Execution Flow

```text
D1 the brief ──▶ D2 readiness and gates ──▶ D3 board ──▶ D4 docs and wiki
```

## Phases Summary

| Phase | Name                | Track    | Status  | Verification                        |
|-------|---------------------|----------|---------|-------------------------------------|
| D1    | The brief           | Backend  | Done    | `make verify`                       |
| D2    | Readiness and gates | Backend  | Done    | `make verify`, `make test-postgres` |
| D3    | Board               | Frontend | Pending | `make verify`                       |
| D4    | Docs and wiki       | Docs     | Pending | `make verify`, a Cloud stack run    |

## Terminology Lock

- **Question**: asked of a person, stops the round. **Choice**: taken by the agent, recorded. Never "assumption",
  "guess" or "open item" in a brief, a label or a page.
- **Blocker**: the only reason for `status: blocked`.
- Setting `askQuestions`. Field `choices` beside `questions`.

---

## Phase D1 — The brief

### Deliverables

- [x] `brief.Input` gains `DecideAlone`, false by default so a brief built without it is today's.
      `Service.briefInput` sets it when `settings.QuestionGate(task)` is false.
- [x] `writeConstraints`: with questions off and a producing role, one line that nobody answers during the run and that
      the agent takes the option that best fits the task, the plan and the code.
- [x] `deliverable`: with questions off, `open` is described as the choices made, one line each with its reason, and
      as not stopping the work. `status: blocked` is described as a blocker only, with the three examples of the
      README.
- [x] A role skill's rule ("where the skill says to ask the user, put the question in `open`") reads, with questions
      off, that the agent decides and records the choice.
- [x] With questions on, `Compose` returns the text it returns today, byte for byte.
- [x] Tests: `Compose` for planner, builder and fixer in both settings; a reviewer's brief is the same in both.

## Phase D2 — Readiness and gates

### Deliverables

- [x] `readinessOpen` returns false when `settings.QuestionGate(task)` is false. The start rule in `work.go` that
      reads `ReadyCheck` is untouched.
- [x] `domain.ApprovalContext` gains `Choices`. `step.request` fills `Questions` for the plan gate with questions on,
      and `Choices` with questions off.
- [x] The Review gate carries `Choices` with questions off: the last builder's `open`, then the last fixer's, without
      repeats and at most `MaxQuestions`.
- [x] `DashboardApprovalContext` and the webhook's `ApprovalRef` carry `choices`.
- [x] Stored approvals without `choices` read as before.
- [x] Tests: a ready Jira ticket with questions off gets no `needs_info` wording and opens no clarify gate, and still
      starts on its own; a `needs_info` report with questions off blocks with its summary; the plan and Review gates in
      both settings; the webhook body.

## Phase D3 — Board

### Deliverables

- [ ] `GateCard` and the run page show `choices` under "Choices the agent made", read only, with no answer field.
      `questions` keep their present place and wording.
- [ ] The two hints of "Let an agent stop and ask you" in `HarnessSettings.tsx` say that the agent's choices show at
      plan approval and at Review.
- [ ] Tests: a plan gate with choices; a Review gate with choices; a gate with neither renders as today.

## Phase D4 — Docs and wiki

### Deliverables

- [ ] `wiki/platform/harness.md`, "Who Decides": what an agent does with questions off, and where its choices show.
- [ ] `wiki/platform/harness-reference.md`: the `askQuestions` levels and the readiness rule.
- [ ] `wiki/platform/harness-bot-contract.md`: `choices` on the webhook's `approval`, and that a bot shows them without
      asking for an answer.
- [ ] `deploy/headless-harness.md`: `askQuestions: false` in the workspaces file example, with one sentence on it.
- [ ] A local Cloud stack run with `askQuestions: false` on the sandbox: the run reaches plan approval with no question
      gate, and the approval lists the fake engine's choices.
