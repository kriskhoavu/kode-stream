# Implementation Plan: KS-007 - Kode Stream in the platform release

## Overview

Five phases, one commit per repository each, prefix `KS-007:`. A phase passes `make verify` in each repository it
changes, and the tenant repository's verify script where it changes that repository. Run `git pull` in the deployment
repository first. Commit in the tenant repository only on a feature branch. The Kode Stream commit of a phase marks it
in `plan.yaml` (`in-progress` after the first, `done` after the last).

## Execution Flow

```text
P1 the preset check ──▶ P2 the chart ──▶ P3 the tenant's release ──▶ P4 docs ──▶ P5 the first install
```

## Phases Summary

| Phase | Name                 | Repository              | Status  | Verification                                 |
|-------|----------------------|-------------------------|---------|----------------------------------------------|
| P1    | The preset check     | Kode Stream             | Done    | `make verify`                                |
| P2    | The chart            | deployment              | Pending | `make verify`                                |
| P3    | The tenant's release | tenant                  | Pending | The tenant's verify script                   |
| P4    | Docs                 | Kode Stream, deployment | Pending | `make verify` in each                        |
| P5    | The first install    | None                    | Pending | The board, the engines and one source's poll |

## Terminology Lock

- **Workspace preset**: the `kode-stream.workspaces` values. **Workspaces file**: what the server reads. Never
  "config", "profile" or "template" for either.
- Chart `kode-stream`. Deployment `kode-stream`. Containers `kode-stream` and `oauth2-proxy`. StatefulSet
  `kode-stream-postgres`.
- Secrets `kode-stream-runtime`, `kode-stream-proxy`, `kode-stream-postgres`, `kode-stream-workspaces`. Claim
  `kode-stream-data`.
- **Site fact**: a host, a project or a person of one site. It lives under `site`, encrypted.

---

## Phase P1 — The preset check

### Deliverables

- [x] `kode-stream workspaces check <file>` loads the file with `hosted.Load`. It prints one line per workspace: the
      id, the default branch, the folders, whether a Jira connection and Knowledge are declared, and the declared
      parts. It contacts no remote and needs no database.
- [x] It exits 0 on a file the server would accept, and non-zero with the loader's message otherwise.
- [x] It also fails when a `jira` source has no `jira` connection, which the server accepts and then never polls.
- [x] Tests: a valid file, an unknown key, a URL that holds a token, a `jira` source without a connection.
- [x] `deploy/headless-harness.md` names the command where it describes the workspaces file.

## Phase P2 — The chart

### Deliverables

- [ ] `helm/kode-stream/`: `Chart.yaml`, `values.yaml`, `README.md`, a copy of `_fen.tpl`, and one folder per app with
      one file per kind, as the other charts have.
- [ ] `server/`: the Deployment with both containers, one replica, `Recreate`, uid 10001 with `fsGroup` 10001, and the
      file's checksum as an annotation. The Service, on the proxy's port only. The Ingress. The data claim, mounted at
      `/var/lib/kode-stream` and, with sub-path `home`, at `/home/kode-stream`. The NetworkPolicy.
- [ ] Probes on `GET /api/health`, port 4317: a startup probe that allows 20 minutes, then readiness and liveness.
- [ ] `postgres/`: the StatefulSet, its Service, claim and NetworkPolicy, after the context-cellar chart's.
- [ ] `shared/`: the ServiceAccount, and the four Secrets. `kode-stream-runtime` is the container's environment. The
      chart refuses a key it sets itself and fails on an empty or missing required key, as the etl-plane chart does.
- [ ] `shared/workspaces.yaml`: the workspaces file rendered from `workspaces` and `site`, with the five render
      failures of the README.
- [ ] The proxy's settings: the Keycloak OIDC provider with `site.oidcIssuer`, the redirect URL from `publicUrl`, the
      skipped routes, and no `--pass-authorization-header`.
- [ ] The proxy image as `{name, group: "", digest}`. Resolve the digest of an image the pull registry serves and
      record its version beside it.
- [ ] `scripts/ci/images.sh`: `kode-stream` joins `FEN_CHARTS`.
- [ ] `test/values/kode-stream.yaml`, `test/fixtures/kode-stream/`, `scripts/verify/render/kode-stream.sh`: the render
      with fixtures, each render failure, the Service without port 4317, and the app's trusted range.
- [ ] `scripts/verify/quota-covers-claims.py` and `render/release.sh` count the new chart, workloads and claims.

## Phase P3 — The tenant's release

### Deliverables

- [ ] The umbrella chart gains the dependency `kode-stream`, version `0.0.0`, with `condition: kode-stream.enabled`.
- [ ] The environment's values gain the section `kode-stream`: `enabled`, `publicUrl`, `ingress`, the sizes, and the
      workspace preset for the tenant's repositories. The preset mirrors the settings the owner runs in Local mode.
- [ ] The namespace quota in the same values grows by the chart's limits and claims.
- [ ] The environment's encrypted file gains `kode-stream.site` and `kode-stream.secrets`. The owner enters each value
      with `sops`. No value is typed into a command line, printed or decrypted by an agent.
- [ ] The tenant's Keycloak chart creates the confidential client `kode-stream` in the platform's realm, with its
      redirect URL and its secret.
- [ ] The deploy script renders the workspaces file and runs `kode-stream workspaces check` on it, in the
      `fen-kode-stream` image of the tag, before `helm upgrade`. `RENDER_ONLY=1` keeps working without Docker when
      `FEN_CHARTS` is set.
- [ ] The verify script and its fake secrets cover the new section, and its memory check counts the new workloads.
- [ ] The tenant's `README.md` and `credentials.md` describe the section and each credential.

## Phase P4 — Docs

### Deliverables

- [ ] Kode Stream `deploy/cloud-deployment.md`: a section on the chart, with the pod's shape and the trusted range.
- [ ] Kode Stream `wiki/platform/cloud-runtime-reference.md`: the preset check, with evidence.
- [ ] Deployment `README.md`: the chart in **Layout** and **Charts**, and the workspace preset beside **Tenant packs**.
- [ ] The workspace's `CLAUDE.md`: Kode Stream in the release, as one line under **Traps**.
- [ ] Mark the plan done after P5.

## Phase P5 — The first install

Every step here needs the owner's yes. An agent runs none of them on its own.

### Deliverables

- [ ] Kode Stream's `master` is on GitHub, so `fen-build` builds the commits of P1.
- [ ] The deployment repository and the tenant's feature branch are pushed.
- [ ] `fen-build` runs, then `fen-deploy` for the environment.
- [ ] The board lists every preset workspace as ready, and each engine a preset names reports ready.
- [ ] A Jira source of the preset shows a poll time and no error.
- [ ] A hosted clone and one fetch succeed with the site's Git token.

## Stop Points

- Never push, run Jenkins or touch a cluster without the owner's yes, one step at a time.
- Never decrypt or print a secret. Never commit in the tenant repository's default branch.
- Stop before P3 until the owner names: the environment, the engine and its credential, and the public host.
- Stop if the namespace quota cannot grow by the chart's limits and claims.
- Stop if the pull registry serves no proxy image, or if the site's Git server refuses the token as P5 uses it.
- Stop and ask if a phase needs a decision the README does not settle.
