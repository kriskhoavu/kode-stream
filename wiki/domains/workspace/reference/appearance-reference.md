---
slug: workspace-appearance-reference
title: Workspace Appearance Reference
pageType: REFERENCE
topics: appearance, backdrop, lattice, settings, motion
summary: Reference for backdrop variants, route coverage, persistence, and reduced-motion behavior.
sourceRef: |
  PM-041 (plan retired) | Backdrop contract
  PM-041 (plan retired) | Historical validation
lastVerified: 2026-09-12
---

## Variant Contract
<!-- chunkId: workspace-appearance-reference-variant-contract -->
<!-- keywords: lattice, neon, aurora, lanterns, none, default variant -->

[live] Valid variants are `lattice`, `neon`, `aurora`, `lanterns` and `none`. The default is `lattice`, and an invalid stored value becomes the default. One browser-local preference covers Workstream, Canvas and Knowledge. Evidence: `web/src/components/HeaderBackdrop.tsx:25`, `web/src/features/settings/appSettings.ts:8`.

## Geometry And Motion
<!-- chunkId: workspace-appearance-reference-geometry-motion -->
<!-- keywords: field geometry, seeded walk, animation, assistive technology -->

[live] The lattice uses a 1200 × 240 field, a 24-pixel fine grid, a 96-pixel coarse grid, 12 seeded walks and one group animation. Reduced-motion CSS stops the animation. The SVG is hidden from assistive technology. Evidence: `web/src/components/LatticeBackdrop.tsx:24`.

## Animated Components
<!-- chunkId: workspace-appearance-reference-animated-components -->
<!-- keywords: toast, thinking indicator, tool steps, number flow, liquid tabs, file tree, aurora, lanterns, colour tokens -->

[live] Five shared components animate state changes. `ThinkingIndicator` and `ToolSteps` draw an agent's thoughts and tool calls in every transcript. The last unanswered step runs while the agent is live. `ToastProvider` wraps the app, and `useToast` shows a toast at the bottom right that leaves after four seconds. Saving Headless settings, clearing a Task Queue and a storage sync report through it. `NumberFlow` rolls the counts of Needs you, the Task Queue tabs and the plan list groups. `useSlidingMarker` and `SlidingGroup` flow a drop from the old option to the new one in every segmented control, side panel tab bar and file view switch, and each label changes colour where the drop covers it. A side panel's drop is an accent ring over the chosen tab's own fill. File trees draw each file with `FileKindIcon`, coloured by kind from the tokens, and their rows ease in under faint guides as a folder opens. Evidence: `web/src/features/ai-session/TranscriptTurns.tsx:30`, `web/src/App.tsx:87`, `web/src/features/workstream/NeedsYouStrip.tsx:21`, `web/src/components/SlidingMarker.tsx:60`.

[live] The components draw only with the app's colour tokens, so both themes apply. Reduced-motion CSS stops their animation. The `aurora` and `lanterns` header backdrops come from the same source and, like `neon`, use their own hues. Aurora draws with WebGL2 and keeps a still glow without it. All of them are adapted from SenUI under the MIT licence; `THIRD_PARTY_NOTICES.md` holds the notice. Evidence: `web/src/components/senuiPorts.test.tsx`.

## Not supported
<!-- chunkId: workspace-appearance-reference-not-supported -->
<!-- keywords: synchronized preference, route override, custom geometry -->

[live] Server-synchronized preferences, per-route overrides and custom lattice geometry. Evidence: `web/src/components/HeaderBackdrop.tsx:100`.

## Known conflicts
<!-- chunkId: workspace-appearance-reference-known-conflicts -->
<!-- keywords: visual brief, dimensions, walk parameters -->

- "The visual brief's dimensions apply." The source values above are the authority.

## Related pages

See [[workspace-appearance]].
