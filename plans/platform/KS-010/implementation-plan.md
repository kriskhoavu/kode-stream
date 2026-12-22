# Implementation Plan: KS-010 - One theme for the whole application

## Overview

Five phases, prefix `KS-010:`. Each phase is one Kode Stream commit that passes `make verify`. A phase that changes a
file the console vendors is followed by one `frontend` commit that re-runs `scripts/sync-ui.sh` and passes
`make verify` and `sync-ui.sh --check`. The Kode Stream commit of a phase marks it in `plan.yaml` (`in-progress` after
the first, `done` after the last).

P1 and P2 change no pixel in the `lattice` theme. The new look arrives in P3, and the setting in P4.

## Execution Flow

```text
P1 role tokens ──▶ P2 no colour outside tokens ──▶ P3 ten palettes ──▶ P4 the Theme setting ──▶ P5 docs and console
   (no visual change)   (no visual change)            (new look)          (person can choose)
        │                       │                          │                      │
        └── frontend sync ──────┴──── frontend sync ───────┴──── frontend sync ───┘
```

## Phases Summary

| Phase | Name                       | Repository            | Status  | Verification                                     |
|-------|----------------------------|-----------------------|---------|--------------------------------------------------|
| P1    | Role tokens                | Kode Stream, frontend | Done    | `make verify`, screenshots unchanged             |
| P2    | No colour outside tokens   | Kode Stream, frontend | Done    | `make verify`, the literal test, screenshots     |
| P3    | Ten palettes               | Kode Stream, frontend | Done    | `make verify`, the contrast test, ten palettes   |
| P4    | The Theme setting          | Kode Stream, frontend | Done    | `make verify`, the migration test, keyboard pass |
| P5    | Docs, wiki and the console | Kode Stream, frontend | Done    | `make verify`, `sync-ui.sh --check`              |

## Terminology Lock

- **Theme**: one of `plain`, `lattice`, `neon`, `aurora`, `lantern-river`. Never "skin", "backdrop" or "variant"
  after P4.
- **Mode**: light or dark. Never "theme" in new code or docs. The stored preference key `theme` keeps its name, so a
  person's mode survives.
- **Role token**, **component token**, **palette**: as in the README's glossary.
- **Band**: the decoration behind the topbar. It belongs to a theme. `BackdropVariant` stays the band's type.

## Screenshots

There is no browser test runner in this repository, and this plan adds none. A phase that must not change pixels is
checked by hand: before the change, capture Workstream, an item, Knowledge, Agent Space, Workspaces, Settings, the
Add workspace dialog and a terminal, in light and dark, from `make up`. After the change, capture the same and compare.
The phase's commit body states what was compared.

---

## Phase P1 — Role tokens

No visual change.

### Deliverables

- [x] `web/src/styles/app.css`: the `:root` and `:root[data-theme="dark"]` blocks define the role tokens of the
      README, with today's values. Today's names become aliases of role tokens (`--panel: var(--surface)`).
- [x] Every rule reads a role token, not an alias: `--bg` → `--canvas`, `--panel` → `--surface`, `--panel-soft` →
      `--surface-2`, `--nav` → `--nav-bg`, `--nav-soft` → `--nav-active`, `--button-accent` → `--accent`,
      `--accent-contrast` → `--on-accent`, `--green` → `--success`, `--selection-accent` → `--selection`,
      `--purple` → `--accent-2`.
- [x] `--blue` becomes `--focus` on a focus or outline rule and `--info` elsewhere. Both hold today's value of
      `--blue`, so nothing moves. P3 gives each its own value per theme.
- [x] `--orange` becomes `--accent-text`. This is the one change a person can see: the orange of a selected Canvas
      node and of a few marks moves to the accent text's orange (`#c2410c` → `#b4501d` light, `#f9b98c` →
      `#f2894a` dark).
- [x] Corner radii scale with one token: every `border-radius` of 3px to 16px becomes
      `calc(<n>px * var(--radius-scale))`. `--radius-scale` is 1, so nothing moves. A pill (`999px`) and a circle
      stay literal.
- [x] `h1` and `h2` read `--font-display` (Inter in P1) with the line height they have today.
- [x] `frontend`: re-run the sync. The console's token block changes and its screens do not.

## Phase P2 — No colour outside tokens

When this phase ends, a theme file can reach every colour. A few colours move to the nearest role token, which a
person can see: the commit body lists them.

### Deliverables

- [x] The hex, `rgb()`, `rgba()`, `hsl()` and named colours in `web/src/**/*.css` become role tokens, or component
      tokens defined from them. A translucent colour becomes `color-mix(in srgb, var(--role) N%, transparent)`.
      Shadows read `--shadow-ink`, a gloss reads `--highlight-ink`, and a scrim reads `--scrim`.
- [x] New tokens for what no role covered: `--on-info`, `--match` and `--on-match` (a search match),
      `--document-paper` (a document preview), and the aurora band's `--aurora-1` to `--aurora-3`.
- [x] A dark-mode rule that only repeated its light rule's token goes (the status badges and the tree state icons).
      A dark-mode rule that sets a different strength or a different token stays: it reads tokens only.
- [x] The harness's status tokens (`--hx-done`, `--hx-running`, `--hx-waiting`, `--hx-idle`) read `--success`,
      `--info`, `--warning` and `--muted`.
- [x] The terminal reads its colours from `--terminal-background`, `--terminal-foreground`, `--terminal-cursor`,
      `--terminal-selection` and the 16 ANSI tokens (`--terminal-ansi-0` … `--terminal-ansi-15`)
      (`web/src/features/ai-session/terminalTheme.ts`), and reads them again when `data-theme` or
      `data-theme-identity` changes. The values are xterm's own defaults on today's background.
- [x] The backdrops read only tokens: `--lattice-ink` comes from `--accent-text`, the aurora's three colours are
      tokens, and the river already read roles. The neon's hue stays per icon.
- [x] The aliases from P1 go.
- [x] A Vitest test (`web/src/styles/tokens.test.ts`) reads every CSS file under `web/src` and fails on a colour
      outside `web/src/styles/themes/` and the two token blocks of `app.css`. A comment and a mask are allowed.
- [x] `frontend`: re-run the sync, and rename the old token names in the console's own rules, because the aliases are
      gone.

## Phase P3 — Ten palettes

The new look. The default theme, `lattice`, changes from today's colours to the calmer palette of the canvas.

### Deliverables

- [x] The token blocks of `app.css` hold the `lattice` palette, so a page without `data-theme-identity` draws as
      `lattice`, and the console's vendored tokens stay one extraction.
- [x] `web/src/styles/themes/plain.css`, `neon.css`, `aurora.css` and `lantern-river.css`. Each sets the role tokens of
      the README's palette tables, light on `:root[data-theme-identity="<theme>"]` and dark on
      `:root[data-theme-identity="<theme>"][data-theme="dark"]`, plus `--accent-2`, `--on-info`, `--focus-glow`,
      `--shadow-ink`, `--radius-scale`, `--font-display`, `--font-label`, `--canvas-texture` and
      `--terminal-background`. `app.css` imports them.
- [x] The canvas draws `--canvas-texture` over `--canvas`: the `lattice` grid at 4% of the accent, `none` elsewhere.
- [x] Table headers, settings group labels and nav section labels read `--font-label`.
- [x] Fonts: Space Grotesk, JetBrains Mono, Sora, Manrope and Fraunces come from `@fontsource`. Each theme's
      stylesheet imports the Latin files of its weights, and `THIRD_PARTY_NOTICES.md` names them under the SIL OFL 1.1.
- [x] A Vitest test (`web/src/styles/themes/contrast.test.ts`) reads the default blocks and the four theme files and
      checks the README's pairs in both modes: 4.5:1 for text pairs, 3:1 for focus on the surface. It fails with the
      theme, the mode, the pair and the ratio.
- [x] Checked by hand on Workstream in `plain` light, `neon` dark, `aurora` light and `lantern-river` dark, by setting
      `data-theme-identity` and `data-theme` in the browser. Every surface follows the theme. The band still draws
      `lattice` until P4.
- [x] `frontend`: re-run the sync. The console takes the new `lattice` palette as its look.

## Phase P4 — The Theme setting

### Deliverables

- [x] `web/src/features/settings/appSettings.ts`: `AppSettings.theme: ThemeId` replaces `headerBackdrop`. `toThemeId`
      reads a stored `theme`, else a stored `headerBackdrop` (`none` → `plain`), else `lattice`. A test covers each
      stored shape.
- [x] `web/src/app/theme.ts` owns the five ids, their order, their names, their band, their default and the preview
      swatches. `plain` has no band. `theme.test.ts` holds the swatches equal to the stylesheets.
      `HeaderBackdrop.tsx` keeps its variants, because the console still offers them.
- [x] `web/src/main.tsx` sets `data-theme-identity` and `data-theme` on `<html>` before the first render, from the
      stored settings. `App.tsx` and `useAppState` keep both in step after a change.
- [x] `App.tsx` reads the band from the theme (`bandClasses(route.name, bandOf(appSettings.theme))`).
- [x] `web/src/pages/SettingsPage.tsx`: "Header backdrop" is now "Theme". Each choice is a radio with its name, one
      line on its identity, and a strip of its canvas, nav, surface and accent in the current mode. The radios share
      one name, so the arrow keys move between them.
- [x] The topbar toggle switches the mode in every theme. Its label says "Switch to dark mode" or "Switch to light
      mode".
- [x] Reduced motion: the backdrops already stop. A new rule stops every hover lift (`.plan-card`, `.save-action`,
      `.ai-launch-capability-item`, `.embedded-terminal-minimized`, `.hx-stage`). Checked by reading the rules: the
      browser pane cannot emulate the media feature.
- [x] Keyboard pass in `plain` dark and `neon` light: the nav, a card's key and the search dialog's close button
      show the theme's ring. A control that sets no ring of its own now takes `--focus` and `--focus-glow` from one
      `:where(:focus-visible)` rule.
- [x] `frontend`: re-run the sync (`settings.css`, `HeaderBackdrop.tsx`). The console's settings screen is not
      changed.

## Phase P5 — Docs, wiki and the console

### Deliverables

- [x] `wiki/domains/workspace/concepts/appearance.md` and `reference/appearance-reference.md` describe themes and
      modes, the role tokens, the stored values and the migration from `headerBackdrop`. The open question on reduced
      motion and radio keys is answered from P4's checks.
- [x] `wiki/index.md`, the workspace domain README and `README.md` name the Theme setting.
- [x] `docs/development.md` says how to add a theme and that no colour lives outside the token blocks and `themes/`.
      The contrast test reads the theme list from `app/theme.ts`, so a new theme needs no test edit.
- [x] `frontend`: the console vendors the token blocks of `app.css` and so draws as `lattice`. It offers no theme, so
      `sync-ui.sh` copies no file of `themes/`. `sync-ui.sh --check` passes.
- [x] Mark the plan done.

## Stop Points

- Stop after P1 and show the list of `--blue` decisions before P2 starts.
- Stop after P3's check by hand and show a screenshot of each palette before P4 starts.
- Stop and ask if a pair fails the contrast test and fixing it changes a palette's character.
- Never edit a vendored copy in `frontend`. Fix the source here and re-run the sync.
- Never commit `internal/server/frontend/index.html`.
- Never push or build an image without the owner's yes.
- Stop and ask if a phase needs a decision the README does not settle.
