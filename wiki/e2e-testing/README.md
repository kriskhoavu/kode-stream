---
slug: e2e-testing-index
title: Browser Journey Index
pageType: REFERENCE
topics: e2e, browser, journeys, coverage
summary: Canonical provider-neutral browser journeys maintained by implemented feature plans.
sourceRef: |
  wiki/e2e-testing/README.md
lastVerified: never
---

## Execution Policy
<!-- chunkId: e2e-testing-index-policy -->
<!-- keywords: playwright, fresh context, fixtures, secrets -->

[open] Have these journeys passed against a supplied disposable runtime? None has been run since it was written.

Run each journey with Playwright MCP in a fresh browser context, against non-production fixtures supplied at run time. Keep credentials and environment secrets out of the wiki and the evidence. Chrome DevTools may diagnose a failed step but never runs the journey.

## Pages
<!-- chunkId: e2e-testing-index-pages -->
<!-- keywords: journey list, session window, conversations, integrations, canvas -->

- [[e2e-testing-workspace-other-branch-checkout]]: a read-only plan on another branch, and checkout.
- [[e2e-testing-workspace-session-window-chat]]: one terminal in the session window, a chat that asks before it edits, and a headless run from a ready plan.
- [[e2e-testing-workspace-conversations-panes]]: the list of conversations, the page **All conversations**, up to three panes on the Chat page, and **Continue here**.
- [[e2e-testing-workspace-integrations]]: the Integrations tab, a local task folder that goes on and off, and the one save bar.
- [[e2e-testing-workspace-terminal-canvas]]: Canvas, launch safety, verification freshness and Focus.
- [[e2e-testing-quality-coverage]]: E2E coverage, results, evidence and agent handoff.

Behavior and reference pages: [[workspace-index]].

## Not written yet
<!-- chunkId: e2e-testing-index-not-written -->
<!-- keywords: harness gates, journey gaps, sign-in coverage -->

[open] Which features still need a reusable browser journey, such as the harness's gates or a Claude session that works?

## Open questions
<!-- chunkId: e2e-testing-index-open-questions -->
<!-- keywords: runtime fixtures, execution evidence, validation date -->

[open] Who supplies the disposable runtime and fixtures for a scheduled run?
