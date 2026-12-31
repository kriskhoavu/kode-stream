---
slug: workspace-appearance
title: Workspace Appearance
pageType: CONCEPT
topics: workspace, appearance, theme, backdrop, accessibility, settings
summary: One chosen theme sets the palette, fonts, corners and header band of every screen, in a light and a dark mode.
sourceRef: |
  KS-010 (plan retired) | A theme is an identity and a mode
  KS-010 (plan retired) | Three layers of tokens
  KS-010 (plan retired) | A theme changes the look, never the layout
  KS-010 (plan retired) | Accessibility is a test, not a review
  KS-010 (plan retired) | Non-Goals
  PM-041 (plan retired) | Appearance model
  PM-041 (plan retired) | Frontend behavior
  PM-041 (plan retired) | Delivery
  PM-041 (plan retired) | Visual brief
  PM-041 (plan retired) | Validation approach
  PM-041 (plan retired) | Historical validation
lastVerified: 2027-01-01
---

## Themes And Modes
<!-- chunkId: workspace-appearance-themes-and-modes -->
<!-- keywords: theme, mode, lattice, lantern-river, dark mode -->

[live] A theme is one identity in two modes. Settings → Appearance → **Theme** offers `plain`, `lattice` (default), `neon`, `aurora` and `lantern-river`. The theme sets every colour, the corner radius, the heading and label fonts, the focus glow, the canvas texture and the header band. The topbar switch chooses light or dark in every theme. Both choices are browser-local and change presentation only. Evidence: `web/src/app/theme.ts`, `web/src/pages/SettingsPage.tsx`.

[live] Each choice in Settings shows a strip of its canvas, nav, surface and accent in the current mode. The radios share one name, so the arrow keys move between them. Evidence: `web/src/pages/SettingsPage.tsx`, `web/src/app/theme.test.ts`.

[live] Settings → Appearance is one column of three sections, in this order: **Board View**, **Theme** and **Agents**. Evidence: `web/src/pages/SettingsPage.tsx:83`, `web/src/pages/SettingsPage.tsx:111`, `web/src/pages/SettingsPage.tsx:142`.

## Look, Never Layout
<!-- chunkId: workspace-appearance-look-never-layout -->
<!-- keywords: spacing, corner radius, display font, line height, identity -->

[live] A theme changes values, never rules. A theme file sets colours, the corner scale, the heading and label fonts, the focus glow and the canvas texture. It sets no spacing, size or grid, so a page keeps its layout when the theme changes. Body text is Inter in every theme. Evidence: `web/src/styles/themes/`, `web/src/styles/app.css`.

## Colour Lives In Tokens
<!-- chunkId: workspace-appearance-colour-lives-in-tokens -->
<!-- keywords: role tokens, palette, contrast, styles/themes -->

[live] Every rule reads role tokens such as `--canvas`, `--surface`, `--accent`, `--focus` and `--success`, never a colour. A role token is named for what it does, so a theme sets one value per role and the whole application follows. A component token, such as `--terminal-*` or `--lattice-ink`, exists only where one component needs its own value. The `lattice` palette is the two token blocks of `styles/app.css`, and each other theme is one file under `styles/themes/`. A test fails on a colour anywhere else, and another holds every text pair of the ten palettes at 4.5:1 and the focus ring at 3:1. [[workspace-appearance-reference]] lists the tokens. Evidence: `web/src/styles/tokens.test.ts`, `web/src/styles/themes/contrast.test.ts`.

[live] Surfaces that a library draws follow the theme too. The terminal reads its colours from the tokens, and the code highlighter and the Knowledge graph take theirs from the stylesheets. The terminal stays dark in every theme and mode, and a document preview stays on white paper. Evidence: `web/src/features/ai-session/terminalTheme.ts`, `web/src/features/content-viewer/content-viewer.css`, `web/src/features/knowledge/knowledge.css`.

[live] `docs/development.md` holds the steps to add a theme.

## Shared Header Band
<!-- chunkId: workspace-appearance-shared-header-band -->
<!-- keywords: header backdrop, workspace routes, lattice, lantern-river, variant -->

[live] Workstream, Agent Space, Knowledge and Chat share one decorative header band. The theme chooses it: each theme draws the band of its name, and `plain` draws none. Evidence: `web/src/app/theme.ts`, `web/src/components/HeaderBackdrop.tsx:89`.

## Agent Faces
<!-- chunkId: workspace-appearance-agent-faces -->
<!-- keywords: agent faces, plain status, crew, agents list -->

[live] Agent Space, the Agents list and conversations show each agent as a small face whose expression is its state. **Agent faces** in Settings → Appearance is on by default. Off, the shell carries `plain-agent-status` and only the status badges show. The choice is browser-local. Evidence: `web/src/features/settings/appSettings.ts:15`, `web/src/components/agent-face.css:127`. See [[workspace-agent-sessions]].

## Lattice Behavior
<!-- chunkId: workspace-appearance-lattice-behavior -->
<!-- keywords: deterministic svg, junction, reduced motion -->

[live] The lattice builds the same network of stars and connectors on every load, so it never shifts between visits. The stars twinkle and light runs along the connectors. Near stars lean to the pointer and link with it, a connector the pointer crosses swings like a string, and a press on the empty band sends light out from the nearest star. Reduced motion draws one still frame and ignores the pointer. Evidence: `web/src/components/LatticeBackdrop.tsx`, `web/src/components/LatticeBackdrop.test.tsx`.

[live] The `aurora` band is a polar night. Three curtains of green and blue light drift over stars and a few snow mountains. The light leans toward the pointer, and the stars near it brighten. A press on the empty band sends one shooting star and a wave through the light. Reduced motion draws one still frame and ignores the pointer. Evidence: `web/src/components/AuroraBackdrop.tsx`, `web/src/components/AuroraBackdrop.test.tsx`.

## Not supported
<!-- chunkId: workspace-appearance-not-supported -->
<!-- keywords: per route variant, synchronization, density control -->

[live] A band apart from the theme, a theme per route, workspace or person, a theme stored on the server or synchronized across browsers, a high-contrast theme, a theme editor, and colour or density controls. Evidence: `web/src/app/theme.ts`, `web/src/features/settings/appSettings.ts`.

## Accessibility
<!-- chunkId: workspace-appearance-accessibility -->
<!-- keywords: reduced motion, focus ring, keyboard -->

[live] Reduced motion stops every band. It also stops the hover lift of a plan card, a save button, an AI launch option, the minimized terminal and a run stage. The agent chip on a card still lifts by one pixel. On a card's rail it stops the spinner, the light on the progress bar, the light on the agent's line and that line's entrance. On the board it stops a card's flight to another column, the slide of the cards around it: the card is at once in its new place. Evidence: `web/src/styles/app.css`, `web/src/features/workstream/agents.css`, `web/src/features/workstream/harnessCards.css:368`, `web/src/features/workstream/cardMotion.ts:89`.

[live] A control without its own focus ring takes the theme's `--focus` outline and `--focus-glow`. An element that only script focuses (`tabindex="-1"`) takes none. The ring was checked by keyboard on the nav, a card and a dialog in `plain` dark and `neon` light. Reduced motion was checked in the styles: the browser pane used could not emulate the media feature. Evidence: `web/src/styles/app.css`, `web/src/styles/focusRing.test.ts`.

[live] A card that a person drags shows a copy of itself under the pointer, tilted by 2 degrees, and the card in its column fades. Under reduced motion the browser's own drag picture stays. A card that a person dropped does not fly to its column afterwards. Evidence: `web/src/features/workstream/cardCarry.ts:7`, `web/src/features/workstream/cardCarry.ts:20`, `web/src/features/workstream/cardMotion.ts:55`. See [[workspace-appearance-reference]].

## Known conflicts
<!-- chunkId: workspace-appearance-known-conflicts -->
<!-- keywords: misreading, hover, mode versus theme -->

- "Reduced motion stops every hover lift." The agent chip on a card still lifts. Evidence: `web/src/features/workstream/agents.css`.
- "The stored `theme` preference is the theme." It is the mode, `light` or `dark`. The theme is a field of the app settings. See [[workspace-appearance-reference]].

## Related pages

See [[workspace-appearance-reference]].
