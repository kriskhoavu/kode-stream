---
slug: e2e-testing-workspace-other-branch-checkout
title: Read A Plan On Another Branch And Activate The Branch
pageType: HOW_TO
topics: plan branches, checkout, canvas, knowledge
summary: Provider-neutral browser journey for a read-only plan on another branch, guarded checkout, and cross-page synchronization.
sourceRef: |
  PM-038 (plan retired) | Browser journey
lastVerified: never
---

## Goal And Preconditions
<!-- chunkId: e2e-testing-workspace-other-branch-checkout-goal -->
<!-- keywords: disposable workspace, branch fixtures, marker, safe writes -->

[open] Can the current build complete this journey? It has not run against a supplied runtime.

This journey checks [[workspace-other-branch-workflows]] on a non-production server where the Git and write capabilities are on, in a registered workspace. Supply a base URL, an authentication reference and a disposable Git workspace:

- Branch A is the checkout and holds a known, reversible uncommitted marker.
- Branch B matches a plan-branch pattern, such as `feature/*`, and holds a unique committed structured plan.

The checkout switch is an approved safe write for this fixture only. Follow the [[e2e-testing-index]] execution policy.

## Read Without Changing Checkout
<!-- chunkId: e2e-testing-workspace-other-branch-checkout-read -->
<!-- keywords: read-only plan, pinned commit, all branches -->

Read-only steps:

1. Open Workstream. Assert branch A is labeled **Checkout** and its plans show.
2. Open the checkout menu and choose **All branches**. Assert the unique plan's card shows and names branch B.
3. Open the card. Assert the plan page shows the plan's files and one file's content, read only.
4. Assert edit and status controls are absent, and that an interactive agent is off.
5. Visit Canvas and Knowledge, then return to the plan page. Assert both pages still use branch A.

Capture the checkout label, the card and the file preview.

## Activate And Synchronize
<!-- chunkId: e2e-testing-workspace-other-branch-checkout-activate -->
<!-- keywords: guarded checkout, dirty confirmation, synchronization -->

1. In Workstream, pick branch B in **Select checkout branch**.
2. When the dirty-tree prompt appears, check its branch and change context, then confirm.
3. Wait for Workstream. Assert branch B is labeled **Checkout** with its plans, and that the unique plan's page now offers its controls.
4. Open Canvas and Knowledge. Assert neither shows branch A or a remembered snapshot.

Stop at the first failed branch assertion.

## Cleanup, Evidence, And Limits
<!-- chunkId: e2e-testing-workspace-other-branch-checkout-cleanup -->
<!-- keywords: cleanup, evidence, result, coverage limit -->

Capture Workstream before and after the switch, the read-only plan page and the synchronized Canvas. Restore the disposable workspace through its normal cleanup and stop only processes this run started. Record passed, failed, blocked and not-run sections in the ticket-local result.

The journey does not cover a merge of branch B. See [[workspace-branch-context-reference]].
