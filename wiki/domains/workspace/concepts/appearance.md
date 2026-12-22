---
slug: workspace-appearance
title: Workspace Appearance
pageType: CONCEPT
topics: workspace, appearance, theme, backdrop, accessibility, settings
summary: One chosen theme sets the palette, fonts, corners and header band of every screen, in a light and a dark mode.
sourceRef: |
  KS-010 | Theme model
  KS-010 | Token layers
  PM-041 (plan retired) | Appearance model
  PM-041 (plan retired) | Frontend behavior
  PM-041 (plan retired) | Delivery
  PM-041 (plan retired) | Visual brief
  PM-041 (plan retired) | Validation approach
  PM-041 (plan retired) | Historical validation
lastVerified: 2026-12-21
---

## Themes And Modes
<!-- chunkId: workspace-appearance-themes-and-modes -->
<!-- keywords: theme, mode, plain, lattice, neon, aurora, lantern-river, dark mode -->

[live] A theme is one identity in two modes. Settings → Appearance → **Theme** offers `plain`, `lattice` (default), `neon`, `aurora` and `lantern-river`. The theme sets every colour, the corner radius, the heading and label fonts, the focus glow, the canvas texture and the header band. The topbar switch chooses light or dark in every theme. Both choices are browser-local and change presentation only. Evidence: `web/src/app/theme.ts`, `web/src/pages/SettingsPage.tsx`.

[live] Each choice in Settings shows a strip of its canvas, nav, surface and accent in the current mode. The radios share one name, so the arrow keys move between them. Evidence: `web/src/pages/SettingsPage.tsx`, `web/src/app/theme.test.ts`.

## Colour Lives In Tokens
<!-- chunkId: workspace-appearance-colour-lives-in-tokens -->
<!-- keywords: role tokens, palette, contrast, styles/themes -->

[live] Every rule reads role tokens such as `--canvas`, `--surface`, `--accent`, `--focus` and `--success`, never a colour. The `lattice` palette is the two token blocks of `styles/app.css`, and each other theme is one file under `styles/themes/`. A test fails on a colour anywhere else, and another holds every text pair of the ten palettes at 4.5:1 and the focus ring at 3:1. [[workspace-appearance-reference]] lists the tokens. Evidence: `web/src/styles/tokens.test.ts`, `web/src/styles/themes/contrast.test.ts`.

## Shared Header Band
<!-- chunkId: workspace-appearance-shared-header-band -->
<!-- keywords: header backdrop, workspace routes, lattice, lantern-river, variant -->

[live] Workstream, the harness board, Canvas and Knowledge share one decorative header band. The theme chooses it: each theme draws the band of its name, and `plain` draws none. Evidence: `web/src/app/theme.ts`, `web/src/components/HeaderBackdrop.tsx:89`.

## Agent Faces
<!-- chunkId: workspace-appearance-agent-faces -->
<!-- keywords: agent faces, plain status, crew, agents list -->

[live] Agent Space, the Agents list and conversations show each agent as a small face whose expression is its state. **Agent faces** in Settings → Appearance is on by default. Off, the shell carries `plain-agent-status` and only the status badges show. The choice is browser-local. Evidence: `web/src/features/settings/appSettings.ts:14`, `web/src/components/agent-face.css`. See [[workspace-agent-sessions]].

## Lattice Behavior
<!-- chunkId: workspace-appearance-lattice-behavior -->
<!-- keywords: deterministic svg, junction, reduced motion -->

[live] The lattice builds the same network of stars and connectors on every load, so it never shifts between visits. The stars twinkle and light runs along the connectors. Near stars lean to the pointer and link with it, a connector the pointer crosses swings like a string, and a press on the empty band sends light out from the nearest star. Reduced motion draws one still frame and ignores the pointer. Evidence: `web/src/components/LatticeBackdrop.tsx`, `web/src/components/LatticeBackdrop.test.tsx`.

## Not supported
<!-- chunkId: workspace-appearance-not-supported -->
<!-- keywords: per route variant, synchronization, density control -->

[live] A band apart from the theme, per-route themes, synchronization across browsers, and colour or density controls. Evidence: `web/src/features/settings/appSettings.ts:8`.

## Accessibility
<!-- chunkId: workspace-appearance-accessibility -->
<!-- keywords: reduced motion, focus ring, keyboard -->

[live] Reduced motion stops every band and every hover lift. A control without its own focus ring takes the theme's `--focus` outline and `--focus-glow`. The ring was checked by keyboard on the nav, a card and a dialog in `plain` dark and `neon` light. Reduced motion was checked in the styles: the browser pane used could not emulate the media feature. Evidence: `web/src/styles/app.css`.

## Related pages

See [[workspace-appearance-reference]].
