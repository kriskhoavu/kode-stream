---
slug: workspace-appearance-reference
title: Workspace Appearance Reference
pageType: REFERENCE
topics: appearance, theme, tokens, backdrop, lattice, settings, motion
summary: Reference for theme ids, stored values, role tokens, backdrop geometry and reduced-motion behavior.
sourceRef: |
  KS-010 | Theme model
  KS-010 | Palettes
  PM-041 (plan retired) | Backdrop contract
  PM-041 (plan retired) | Historical validation
lastVerified: 2026-12-21
---

## Theme Contract
<!-- chunkId: workspace-appearance-reference-theme-contract -->
<!-- keywords: theme id, stored value, headerBackdrop, data-theme-identity, default theme -->

[live] Valid themes are `plain`, `lattice`, `neon`, `aurora` and `lantern-river`. The default is `lattice`. `AppSettings.theme` holds the choice in `planManager.appSettings`. Settings without a theme take it from a stored `headerBackdrop`: `none` is `plain`, `lanterns` and `river` are `lantern-river`, and any other invalid value is `lattice`. The mode is the separate `theme` preference, `light` or `dark`. Evidence: `web/src/app/theme.ts`, `web/src/features/settings/appSettings.ts`.

[live] `main.tsx` sets `data-theme-identity` and `data-theme` on `<html>` before the first render. The stylesheets select a palette with `:root[data-theme-identity="<theme>"]` and its dark side with `[data-theme="dark"]`. The band is `bandOf(theme)`: the variant of the same name, or `none` for `plain`. Evidence: `web/src/main.tsx`, `web/src/App.tsx`.

## Tokens
<!-- chunkId: workspace-appearance-reference-tokens -->
<!-- keywords: role tokens, component tokens, radius scale, fonts, terminal -->

[live] Surfaces: `--canvas`, `--surface`, `--surface-2`, `--raised`, `--line`, `--line-strong`, `--nav-bg`, `--nav-active`, `--nav-text`, `--nav-muted`. Text: `--text`, `--muted`. Accent: `--accent`, `--accent-hover`, `--on-accent`, `--accent-text`, `--accent-soft`, `--accent-2`, `--selection`. Status: `--info`, `--on-info`, `--success`, `--warning`, `--danger`. Focus: `--focus`, `--focus-glow`. Shape and type: `--radius-scale`, `--font-display`, `--font-label`, `--canvas-texture`. Ink for mixes: `--shadow-ink`, `--highlight-ink`. The terminal reads `--terminal-*` and reads them again when the theme or mode changes. Evidence: `web/src/styles/app.css`, `web/src/features/ai-session/terminalTheme.ts`.

[live] The themes bundle their fonts from Fontsource: Space Grotesk and JetBrains Mono for `lattice`, Sora for `neon`, Manrope for `aurora` and Fraunces for `lantern-river`. Each stylesheet imports only the Latin files of the weights it uses, and the browser downloads a file only when a theme draws with it. `plain` uses Inter. `THIRD_PARTY_NOTICES.md` holds the SIL Open Font License. Evidence: `web/src/styles/app.css`, `web/src/styles/themes/`.

[live] The console of the `frontend` repository vendors the token blocks of `app.css`, so it draws as `lattice`. It offers no theme and keeps its own backdrop choice. Evidence: `frontend/scripts/sync-ui.sh`.

## Geometry And Motion
<!-- chunkId: workspace-appearance-reference-geometry-motion -->
<!-- keywords: field geometry, seeded walk, animation, assistive technology -->

[live] The lattice builds its network in a 1200 × 240 field with a 24-unit fine grid, a 96-unit coarse grid and 12 seeded walks, and draws it on a 2D canvas scaled to cover the band. The pointer reaches 150 pixels. A press on a control does not start a wave. The colours come from `--lattice-ink` and `--lattice-core`. `lattice-sweep` (14 s) is the one CSS animation. Without a 2D canvas only the sweep shows. The band is hidden from assistive technology. Evidence: `web/src/components/LatticeBackdrop.tsx`, `web/src/components/lattice-backdrop.css`.

[live] `lantern-river` draws lotus lanterns on a 2D canvas over the band's water gradient, from the content column's left edge, so the sidebar stays clear. Lanterns drift downstream and their candle reflections break on the water. A pointer over the band sends ripples and pushes lanterns within 90 pixels aside. Every colour comes from the stylesheet's tokens. Paper sky lanterns rise from below the band, shrink as they climb and cast a faint broken light on the water. Reduced motion draws one still frame and ignores the pointer. Without a 2D canvas the water gradient stays alone. Evidence: `web/src/components/RiverBackdrop.tsx`, `web/src/components/RiverBackdrop.test.tsx`.

## Animated Components
<!-- chunkId: workspace-appearance-reference-animated-components -->
<!-- keywords: toast, thinking indicator, number flow, sliding marker, colour tokens -->

[live] Five shared components animate state changes. `ThinkingIndicator` and `ToolSteps` draw an agent's thoughts and tool calls in every transcript. The last unanswered step runs while the agent is live. `ToastProvider` wraps the app, and `useToast` shows a toast at the bottom right that leaves after four seconds. Saving Headless settings and clearing a Task Queue report through it. `NumberFlow` rolls the counts of Needs you, the Task Queue tabs and the plan list groups. `useSlidingMarker` and `SlidingGroup` flow a drop from the old option to the new one in every segmented control, side panel tab bar and file view switch, and each label changes colour where the drop covers it. A side panel's drop is an accent ring over the chosen tab's own fill. File trees draw each file with `FileKindIcon`, coloured by kind from the tokens, and their rows ease in under faint guides as a folder opens. Evidence: `web/src/features/ai-session/TranscriptTurns.tsx:84`, `web/src/App.tsx:89`, `web/src/features/workstream/NeedsYouStrip.tsx:21`, `web/src/components/SlidingMarker.tsx:60`.

[live] The components draw only with the app's colour tokens, so every theme and mode applies. Reduced-motion CSS stops their animation. The `aurora` header backdrop and the sky lanterns of `lantern-river` come from the same source. Aurora, like `neon`, uses its own hues: SenUI's Dusk palette of amber, rose and violet, in one thin band at 0.4 brightness, drifting at 0.7 speed. Aurora draws with WebGL2 and keeps a still glow without it. All of them are adapted from SenUI under the MIT licence; `THIRD_PARTY_NOTICES.md` holds the notice. Evidence: `web/src/components/senuiPorts.test.tsx`.

## Not supported
<!-- chunkId: workspace-appearance-reference-not-supported -->
<!-- keywords: synchronized preference, route override, custom geometry -->

[live] Server-synchronized preferences, per-route themes, a user-made theme and custom lattice geometry. Evidence: `web/src/components/HeaderBackdrop.tsx:100`.

## Known conflicts
<!-- chunkId: workspace-appearance-reference-known-conflicts -->
<!-- keywords: visual brief, dimensions, walk parameters -->

- "The visual brief's dimensions apply." The source values above are the authority.

## Related pages

See [[workspace-appearance]].
