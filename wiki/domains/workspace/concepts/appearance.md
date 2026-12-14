---
slug: workspace-appearance
title: Workspace Appearance
pageType: CONCEPT
topics: workspace, appearance, backdrop, accessibility, settings
summary: Workspace routes share a decorative header band whose treatment is user-selectable and motion-aware.
sourceRef: |
  PM-041 (plan retired) | Appearance model
  PM-041 (plan retired) | Frontend behavior
  PM-041 (plan retired) | Delivery
  PM-041 (plan retired) | Visual brief
  PM-041 (plan retired) | Validation approach
  PM-041 (plan retired) | Historical validation
lastVerified: 2026-09-12
---

## Shared Header Band
<!-- chunkId: workspace-appearance-shared-header-band -->
<!-- keywords: header backdrop, workspace routes, lattice, neon, aurora, lantern-river -->

[live] Workstream, Canvas and Knowledge share one decorative header band: `lattice` (default), `neon`, `aurora`, `lantern-river` or `none`. A stored `lanterns` or `river` reads as `lantern-river`, and any other invalid value falls back to `lattice`. The choice is browser-local and changes presentation only. Evidence: `web/src/components/HeaderBackdrop.tsx:25`.

## Agent Faces
<!-- chunkId: workspace-appearance-agent-faces -->
<!-- keywords: agent faces, plain status, crew, agents list -->

[live] Agent Space, the Agents list and conversations show each agent as a small face whose expression is its state. **Agent faces** in Settings → Appearance is on by default. Off, the shell carries `plain-agent-status` and only the status badges show. The choice is browser-local. Evidence: `web/src/features/settings/appSettings.ts:12`, `web/src/components/agent-face.css`. See [[workspace-agent-sessions]].

## Lattice Behavior
<!-- chunkId: workspace-appearance-lattice-behavior -->
<!-- keywords: deterministic svg, junction, reduced motion -->

[live] The lattice is a deterministic SVG band, 240 pixels high, built once per module load and animated as one group. Reduced motion stops the animation. Evidence: `web/src/components/LatticeBackdrop.tsx:24`, `web/src/components/lattice-backdrop.css:134`.

## Not supported
<!-- chunkId: workspace-appearance-not-supported -->
<!-- keywords: per route variant, synchronization, density control -->

[live] Per-route variants, synchronization across browsers, and lattice color or density controls. Evidence: `web/src/features/settings/appSettings.ts:8`.

## Known conflicts
<!-- chunkId: workspace-appearance-known-conflicts -->
<!-- keywords: media emulation, radio keys, runtime check -->

[open] Has reduced motion been checked with browser media emulation, and have the radio keys been exercised? Only the styles were inspected.

## Related pages

See [[workspace-appearance-reference]].
