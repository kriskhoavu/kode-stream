# Implementation Plan: KS-008 - Provider profiles

## Overview

Six phases, one commit per repository each, prefix `KS-008:`. A phase passes `make verify` in each repository it
changes, and the tenant repository's verify script where it changes that repository. A phase that removes a path
removes it whole: no second way to give a credential stays. The Kode Stream commit of a phase marks it in `plan.yaml`
(`in-progress` after the first, `done` after the last).

## Execution Flow

```text
P1 the catalog ──▶ P2 the providers file ──▶ P3 roles, check and Settings ──▶ P4 the engines' other setups
                                                      │
                                                      ├──▶ P5 the terminal
                                                      └──▶ P6 the chart, the tenant and the docs
```

## Phases Summary

| Phase | Name                       | Repository                      | Status  | Verification                         |
|-------|----------------------------|---------------------------------|---------|--------------------------------------|
| P1    | The catalog                | Kode Stream                     | Done    | `make verify`                        |
| P2    | The providers file         | Kode Stream                     | Done    | `make verify`, `make image-check`    |
| P3    | Roles, check and Settings  | Kode Stream                     | Done    | `make verify`, the local Cloud stack |
| P4    | The engines' other setups  | Kode Stream                     | Partial | One proof per profile, listed below  |
| P5    | The terminal               | Kode Stream                     | Done    | `make verify`, one terminal in Local |
| P6    | The chart, tenant and docs | deployment, tenant, Kode Stream | Partial | `make verify`, the tenant's verify   |

## Terminology Lock

- **Provider profile**, or **profile**: one file of the catalog. Never "preset", "config" or "provider" alone.
- **Engine**: `claudecode`, `codex` or `opencode`. A profile has one engine. An engine has many profiles.
- **Providers file**: what `KODE_STREAM_PROVIDERS_FILE` names. **Field**: one key of an entry.
- **Available**, **not configured**, **stopped**: the three states of a profile.
- Secret `kode-stream-providers`. Chart value `secrets.providers`.

---

## Phase P1 — The catalog

### Deliverables

- [ ] `internal/harness/profiles/`: the embedded files of the README's table, and a loader that returns each
      profile's engine, billing, fields, fixed variables and files.
- [x] The loader refuses an unknown key, an engine the server does not register, a field without a variable or a
      file, and two profiles that share an id.
- [x] Tests: every embedded file loads, every engine has a profile, and a field marked `secret` never appears in a
      log line or an API response.

## Phase P2 — The providers file

### Deliverables

- [x] `KODE_STREAM_PROVIDERS_FILE`: a loader with the workspaces file's strictness. It reads the file once, before
      the server seals its environment, and keeps the values in memory.
- [x] `EngineCredentials`, `subscriptionCredentials` and the engines' `DefaultEnv` credential names go. An engine's
      process receives its profile's variables from the server, under the engine's own names.
- [x] A field declared as a file is written under the engine's state directory with mode 0600, only when absent.
- [x] A Cloud server fails start when its environment holds a credential variable of any profile, naming it.
- [x] Local mode without a providers file runs each engine on the CLI's own sign-in.
- [x] Tests: a child receives one profile's variables and no other's, an unknown profile fails start, a missing entry
      leaves the profile not configured.
- [x] The local Cloud stack mounts a providers file for its fake engine in place of the placeholder variable.

## Phase P3 — Roles, check and Settings

### Deliverables

- [x] `harness.models.<role>.profile` in the settings file and the workspaces file. `engine` resolves to the one
      available profile of that engine, and fails with the profiles to choose from when there are several.
- [x] `kode-stream workspaces check <file> --providers <file>` refuses a role on an unknown or not configured
      profile.
- [x] A refused credential stops its profile. `engine.unavailable` names the profile, and the other profiles of the
      engine keep running.
- [x] The daily budget counts a run when its profile is `billed`.
- [x] Settings list the catalog with each profile's state, and a role's editor offers the available profiles.
- [x] Tests for each rule, and the board's **Needs you** text for a stopped and a not configured profile.

## Phase P4 — The engines' other setups

Each profile ships only with its proof. A profile without one stays out of the catalog.

### Deliverables

- [x] `claude-gateway` and `codex-gateway`: a run against a local stand-in endpoint that records the address and the
      credential header it received.
- [ ] `codex-chatgpt`: a spike first. It answers whether a headless Codex refreshes a seeded sign-in file and how
      long a file lasts. The profile ships if a run works a day after the seed. Waits for the owner: the spike needs
      a real sign-in, and the provider's terms need the owner's confirmation.
- [x] `opencode-compatible`: the profile writes OpenCode's configuration file with the endpoint and the model. Proof:
      a run against a local stand-in endpoint. A run against a local model waits for the owner's yes.
- [ ] `claude-bedrock` and `claude-vertex`: the fields the CLI documents. Proof where an account exists, else the
      profile waits. Waits: no account.
- [x] `deploy/headless-harness.md`: one table of profiles, their fields and their billing.

## Phase P5 — The terminal

### Deliverables

- [x] A provider entry of the AI settings gains `profile`. The launch wrapper exports that profile's variables for
      its terminal. Empty keeps the CLI's own sign-in.
- [x] The provider editor offers the available profiles of the entry's engine.
- [x] Cloud mode still serves no terminal route.
- [x] Tests: the wrapper holds the profile's variables and no other's, and no value reaches the terminal's log.

## Phase P6 — The chart, the tenant and the docs

### Deliverables

- [x] deployment: `secrets.providers` renders the Secret `kode-stream-providers`, mounted read only, and
      `KODE_STREAM_PROVIDERS_FILE` names it. The chart refuses a credential variable in `secrets.runtime` and an
      empty `secrets.providers`. The render checks cover both.
- [x] tenant: the `.sops.yaml` rule names `providers`, and the deploy script passes the rendered providers file to
      `kode-stream workspaces check`.
- [ ] tenant: the environment's encrypted file gains `kode-stream.secrets.providers`. Only the owner enters a value.
- [x] Kode Stream: `deploy/headless-harness.md`, `deploy/cloud-deployment.md` and the wiki's harness and Cloud pages
      state the profiles, the providers file and the states.
- [x] The workspace's `CLAUDE.md`: one line under **Traps**.
- [ ] Mark the plan done.

## Stop Points

- Never read, print or commit a real credential. Tests and the local stack use made-up values.
- Never start a run on a real provider without the owner's yes: it spends the owner's tokens.
- Stop before P4's `codex-chatgpt` and `claude-subscription` on a shared server until the owner confirms the
  provider's terms allow it.
- Never push, run Jenkins or touch a cluster without the owner's yes, one step at a time.
- Stop and ask if a phase needs a decision the README does not settle.
