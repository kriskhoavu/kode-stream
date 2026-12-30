---
slug: workspace-appearance-reference
title: Workspace Appearance Reference
pageType: REFERENCE
topics: appearance, theme, tokens, backdrop, settings, motion
summary: Reference for theme ids, stored values, role tokens, backdrop geometry and reduced-motion behavior.
sourceRef: |
  KS-010 (plan retired) | A theme is an identity and a mode
  KS-010 (plan retired) | Three layers of tokens
  KS-010 (plan retired) | A theme changes the look, never the layout
  KS-010 (plan retired) | Accessibility is a test, not a review
  KS-010 (plan retired) | The choice stays browser-local
  KS-010 (plan retired) | The console follows in its own commit
  KS-010 (plan retired) | Palettes
  PM-041 (plan retired) | Backdrop contract
  PM-041 (plan retired) | Historical validation
lastVerified: 2026-12-22
---

## Theme Contract
<!-- chunkId: workspace-appearance-reference-theme-contract -->
<!-- keywords: theme id, stored value, headerBackdrop, data-theme-identity, default theme -->

[live] Valid themes are `plain`, `lattice`, `neon`, `aurora` and `lantern-river`. The default is `lattice`. `AppSettings.theme` holds the choice in `planManager.appSettings`. Settings without a theme take it from a stored `headerBackdrop`: `none` is `plain`, `lanterns` and `river` are `lantern-river`, and any other invalid value is `lattice`. The mode is the separate `theme` preference, `light` or `dark`. Evidence: `web/src/app/theme.ts`, `web/src/features/settings/appSettings.ts`.

[live] `main.tsx` sets `data-theme-identity` and `data-theme` on `<html>` before the first render. The stylesheets select a palette with `:root[data-theme-identity="<theme>"]` and its dark side with `[data-theme="dark"]`. The band is `bandOf(theme)`: the variant of the same name, or `none` for `plain`. Evidence: `web/src/main.tsx`, `web/src/App.tsx`.

## Theme Values
<!-- chunkId: workspace-appearance-reference-theme-values -->
<!-- keywords: corner scale, heading font, label font, glow, texture -->

[live] Each theme sets these values beside its two palettes. The palettes themselves are in the stylesheets. Evidence: `web/src/styles/app.css`, `web/src/styles/themes/`.

| Theme           | `--radius-scale` | Headings      | Labels         | `--focus-glow`     | Canvas texture | Band            |
|-----------------|------------------|---------------|----------------|--------------------|----------------|-----------------|
| `plain`         | 1                | Inter         | Inter          | None               | None           | None            |
| `lattice`       | 0.5              | Space Grotesk | JetBrains Mono | None               | 24 px grid     | `lattice`       |
| `neon`          | 1.2              | Sora          | Sora           | 3 px ring and glow | None           | `neon`          |
| `aurora`        | 1.5              | Manrope       | Manrope        | 4 px ring          | None           | `aurora`        |
| `lantern-river` | 1.35             | Fraunces      | Fraunces       | 4 px ring          | None           | `lantern-river` |

[live] The scale multiplies the corner radius of cards, controls and panels. Pills, circles, floating sheets and corners that differ on one element keep their own radius. Headings are `h1` and `h2`. Labels are table headers, settings group labels and nav section labels. The `lattice` grid is the accent at 4%. Evidence: `web/src/styles/app.css`.

## Tokens
<!-- chunkId: workspace-appearance-reference-tokens -->
<!-- keywords: role tokens, component tokens, radius scale, fonts, terminal -->

[live] Surfaces: `--canvas`, `--surface`, `--surface-2`, `--raised`, `--line`, `--line-strong`, `--nav-bg`, `--nav-active`, `--nav-text`, `--nav-muted`. Text: `--text`, `--muted`. Accent: `--accent`, `--accent-hover`, `--on-accent`, `--accent-text`, `--accent-soft`, `--accent-2`, `--selection`. Status: `--info`, `--on-info`, `--success`, `--warning`, `--danger`. Focus: `--focus`, `--focus-glow`. Shape and type: `--radius-scale`, `--font-display`, `--font-label`, `--canvas-texture`. Ink for mixes: `--shadow-ink`, `--highlight-ink`. Overlay: `--scrim`. Tabs: `--tab-selected-text`, `--tab-selected-mark`. Search match: `--match`, `--on-match`. Document preview: `--document-paper`. Shadows and sheets: `--shadow`, `--shadow-soft`, `--shadow-lg`, `--sheet-shadow`, `--sheet-radius`, `--sheet-gap`. Bands: `--aurora-1` to `--aurora-4`, `--aurora-sky`, `--aurora-rock`, `--aurora-snow`, `--aurora-ice`, `--aurora-edge`, `--lantern-*`, and `--lattice-ink` and `--lattice-core`, which come from `--accent-text`. No rule reads `--label-case` or `--label-tracking`. The terminal reads `--terminal-*` and reads them again when the theme or mode changes. Evidence: `web/src/styles/app.css`, `web/src/features/ai-session/terminalTheme.ts`.

[live] A theme file sets the surface, text, accent, status, focus, shape and type tokens, `--shadow-ink` and `--terminal-background`. The search match, the document paper, the terminal's 16 ANSI colours, the shadows and the band colours come from `app.css` alone, so they are the same in every theme. A theme's dark block lies on top of its light block, so it lists only what changes. Evidence: `web/src/styles/themes/`.

[live] `tokens.test.ts` reads every stylesheet under `web/src` and fails on a hex, `rgb()`, `hsl()` or named colour outside the token blocks and `styles/themes/`. It allows a colour in a comment and in a mask. `contrast.test.ts` checks 19 text pairs at 4.5:1 and `--focus` on `--surface` at 3:1, per theme and mode, and names the failing pair and its ratio. `theme.test.ts` holds the Settings previews equal to the stylesheets. Evidence: `web/src/styles/tokens.test.ts`, `web/src/styles/themes/contrast.test.ts`, `web/src/app/theme.test.ts`.

[live] The themes bundle their fonts from Fontsource: Space Grotesk and JetBrains Mono for `lattice`, Sora for `neon`, Manrope for `aurora` and Fraunces for `lantern-river`. Each stylesheet imports only the Latin files of the weights it uses, and the browser downloads a file only when a theme draws with it. `plain` uses Inter. `THIRD_PARTY_NOTICES.md` holds the SIL Open Font License. Evidence: `web/src/styles/app.css`, `web/src/styles/themes/`.

[live] The console of the `frontend` repository vendors the token blocks of `app.css`, so it draws in the `lattice` palette. It vendors no font, so its headings and labels use the next font of each stack. It offers no theme and keeps its own backdrop choice. A change to the token blocks or to a band needs a new sync there. Evidence: `frontend/scripts/sync-ui.sh`, `frontend/package.json`.

## Geometry And Motion
<!-- chunkId: workspace-appearance-reference-geometry-motion -->
<!-- keywords: field geometry, seeded walk, animation, assistive technology -->

[live] The lattice builds its network in a 1200 × 240 field with a 24-unit fine grid, a 96-unit coarse grid and 12 seeded walks, and draws it on a 2D canvas scaled to cover the band. The pointer reaches 150 pixels. A press on a control does not start a wave. The colours come from `--lattice-ink` and `--lattice-core`. `lattice-sweep` (14 s) is the one CSS animation. Without a 2D canvas only the sweep shows. The band is hidden from assistive technology. Evidence: `web/src/components/LatticeBackdrop.tsx`, `web/src/components/lattice-backdrop.css`.

[live] `lantern-river` draws lotus lanterns on a 2D canvas over the band's water gradient, from the content column's left edge, so the sidebar stays clear. Lanterns drift downstream and their candle reflections break on the water. A pointer over the band sends ripples and pushes lanterns within 90 pixels aside. Every colour comes from the stylesheet's tokens. Paper sky lanterns rise from below the band, shrink as they climb and cast a faint broken light on the water. Reduced motion draws one still frame and ignores the pointer. Without a 2D canvas the water gradient stays alone. Evidence: `web/src/components/RiverBackdrop.tsx`, `web/src/components/RiverBackdrop.test.tsx`.

[live] `aurora` draws a polar night on a 2D canvas over the band's sky gradient, from the content column's left edge. Up to 260 stars stand in the upper part of the band. Three curtains of light are painted at half size as thin columns, each with a bright foot and rays that fade before the top edge. The lights cover one another in light mode and add up in dark mode. The large mountains stand at even steps, one for each 1.55 band heights of width and between 3 and 14, the highest at the two ends. A small mountain stands before each gap. The face of a mountain toward the middle of the band is in the light. The light leans toward a pointer within about 150 pixels, and the two ranges shift by up to 3 and 6 pixels. A press on the band starts a shooting star and a wave that runs at 520 pixels per second for 1.6 seconds. A press on a control starts neither. Every colour comes from the `--aurora-*` tokens and `--canvas`. Reduced motion draws one still frame and ignores the pointer. Without a 2D canvas the sky gradient stays alone. Evidence: `web/src/components/AuroraBackdrop.tsx`, `web/src/components/aurora-backdrop.css`, `web/src/components/AuroraBackdrop.test.tsx`.

## Animated Components
<!-- chunkId: workspace-appearance-reference-animated-components -->
<!-- keywords: toast, thinking indicator, number flow, sliding marker, colour tokens -->

[live] Five shared components animate state changes. `ThinkingIndicator` and `ToolSteps` draw an agent's thoughts and tool calls in every transcript. The last unanswered step runs while the agent is live. `ToastProvider` wraps the app, and `useToast` shows a toast at the bottom right that leaves after four seconds. Saving Headless settings and clearing a Task Queue report through it. `NumberFlow` rolls the counts of Needs you, the Task Queue tabs and the plan list groups. `useSlidingMarker` and `SlidingGroup` flow a drop from the old option to the new one in every segmented control, side panel tab bar and file view switch, and each label changes colour where the drop covers it. A side panel's drop is an accent ring over the chosen tab's own fill. A drop at rest jumps to its option when its group changes size, and one on its way keeps flowing there. The card drawer's Work Item panel eases to a wider column on the Agents tab, and the drawer keeps room for its scrollbar (`web/src/features/workstream/agents.css:83`). File trees draw each file with `FileKindIcon`, coloured by kind from the tokens, and their rows ease in under faint guides as a folder opens. Evidence: `web/src/features/ai-session/TranscriptTurns.tsx:178`, `web/src/App.tsx:161`, `web/src/features/workstream/NeedsYouStrip.tsx:21`, `web/src/components/SlidingMarker.tsx:60`.

[live] The components draw only with the app's colour tokens, so every theme and mode applies. Reduced-motion CSS stops their animation. The sky lanterns of `lantern-river` come from the same source. All of them are adapted from SenUI under the MIT licence; `THIRD_PARTY_NOTICES.md` holds the notice. Evidence: `web/src/components/senuiPorts.test.tsx`.

## Not supported
<!-- chunkId: workspace-appearance-reference-not-supported -->
<!-- keywords: synchronized preference, route override, custom geometry -->

[live] Server-synchronized preferences, per-route themes, a user-made theme and custom lattice geometry. Evidence: `web/src/app/theme.ts`, `web/src/components/HeaderBackdrop.tsx`.

## Known conflicts
<!-- chunkId: workspace-appearance-reference-known-conflicts -->
<!-- keywords: visual brief, dimensions, walk parameters -->

- "The visual brief's dimensions apply." The source values above are the authority.

## Related pages

See [[workspace-appearance]].
