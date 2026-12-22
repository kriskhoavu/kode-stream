# KS-010: One theme for the whole application

## Overview

Settings → Appearance offers five header backdrops: `lattice`, `neon`, `aurora`, `lantern-river` and `none`. A
backdrop paints only the header band. Under the band every page looks the same, whichever backdrop is chosen. This
ticket makes each backdrop a **theme**: one palette and one visual identity for the canvas, the left nav, cards,
buttons, tables, forms, dialogs and every interactive state. The light and dark toggle stays. Layout and behavior do
not change.

```text
today                                         after KS-010
Header backdrop = lattice | neon | …   ──▶    Theme = plain | lattice | neon | aurora | lantern-river
  (paints the band only)                        (paints every surface, and its band)
Toggle = light | dark                  ──▶    Mode  = light | dark  (unchanged)
2 token blocks, named by colour        ──▶    role tokens, 10 palettes (5 themes × 2 modes)
```

The design is the canvas
[Kode Stream full-app themes](https://claude.ai/artifact/5p1Lk4Eif4Eey1NWHstg1f): a working theme explorer, the
proposal, and the component states of all ten palettes with their contrast ratios.

## Motivating Gap

- Two token blocks hold every colour: `:root` and `:root[data-theme="dark"]` in `web/src/styles/app.css`. The
  backdrop setting changes none of them.
- Tokens are named by colour, not by role. In the dark mode `--blue` is orange (`#f9b98c`) and `--purple` is blue
  (`#479ffa`). `--blue` has about 200 uses, some as an accent and some as information.
- The CSS under `web/src` holds 162 hex values and 53 `rgb()`/`rgba()` values that no theme can reach. 151 of them
  are in `app.css`.
- 33 rules in 9 files repeat a colour for the dark mode (`:root[data-theme="dark"] .x`). Each would need a copy per
  theme.
- The terminal's background is a literal in `web/src/features/ai-session/EmbeddedTerminal.tsx:79`.

## Decisions

### A theme is an identity and a mode

A person picks a theme (5) and a mode (2). Each pair is one complete palette, ten in all. The topbar toggle still
switches the mode. The Header backdrop setting becomes the Theme setting, and each theme brings its own band.

| Theme           | Identity                                                     | Band               |
|-----------------|--------------------------------------------------------------|--------------------|
| `plain`         | Black, white and grey, with a cobalt accent                  | None               |
| `lattice`       | Technical drawing: fine grid, graphite frame, copper accent  | Lattice (default)  |
| `neon`          | Night signal: plum and soft cyan, a light glow on focus      | Neon               |
| `aurora`        | Dusk: amber, dark red and violet, soft corners, warm shadows | Aurora             |
| `lantern-river` | Lantern festival: indigo river, vermilion and gold lanterns  | Lantern River      |

`lattice` stays the default, so a person who never opened Settings keeps the band they see today.

### Three layers of tokens

1. **Palette values** live only in the theme files, `web/src/styles/themes/<theme>.css`.
2. **Role tokens** are what every rule reads: `--canvas`, `--surface`, `--surface-2`, `--raised`, `--line`,
   `--line-strong`, `--text`, `--muted`, `--accent`, `--accent-hover`, `--on-accent`, `--accent-text`,
   `--accent-soft`, `--accent-2`, `--selection`, `--focus`, `--success`, `--warning`, `--danger`, `--info`,
   `--nav-bg`, `--nav-active`, `--nav-text`, `--nav-muted`, `--scrim`, and the structural `--radius-scale`,
   `--shadow`, `--shadow-soft`, `--shadow-lg`, `--sheet-shadow`, `--focus-glow`, `--font-display`, `--font-label`,
   `--label-case`, `--label-tracking`, `--canvas-texture`.
3. **Component tokens** exist only where a component must differ from its role, for example the terminal's ANSI
   colours (`--terminal-*`) or a backdrop's ink (`--lattice-ink`). Each one is defined from a role token.

A theme file sets layer 1 and layer 2 on `:root[data-theme-identity="<theme>"]` and
`:root[data-theme-identity="<theme>"][data-theme="dark"]`. No rule outside `themes/` holds a colour value.

### The old token names stay as aliases until P2 ends

`--bg`, `--panel`, `--panel-soft`, `--nav`, `--nav-soft`, `--button-accent`, `--blue`, `--orange`, `--purple`,
`--green` and `--selection-accent` point at role tokens during P1 and P2, so each phase lands with no visual change.
P2 removes them. `--blue` is not renamed in one sweep: each use becomes `--accent-text` or `--info` by its intent.

### A theme changes the look, never the layout

A theme sets colours, corner radius, shadows, the canvas texture and the font of `h1` and `h2`. It sets no spacing,
size, grid or line height. Body text is Inter in every theme. A display font has a fixed `line-height` on `h1` and
`h2`, so a row's height does not change between themes.

| Theme           | Card radius | `--font-display` | Labels                     | Focus                 |
|-----------------|-------------|------------------|----------------------------|-----------------------|
| `plain`         | 8px         | Inter            | Inter                      | 2px outline           |
| `lattice`       | 4px         | Space Grotesk    | JetBrains Mono, upper case | 2px outline           |
| `neon`          | 10px        | Sora             | Sora                       | Outline and soft glow |
| `aurora`        | 14px        | Manrope          | Manrope                    | Outline and halo      |
| `lantern-river` | 12px        | Fraunces         | Inter                      | Outline and halo      |

The fonts ship in the bundle from `@fontsource` packages, so the browser makes no request to a font service. Each
font is under the SIL Open Font License and goes into `THIRD_PARTY_NOTICES.md`.

### Accessibility is a test, not a review

- Every text pair reaches 4.5:1 in all ten palettes: text, muted, accent text, nav text and the four status colours
  on their surfaces, and the button label on the accent. The focus colour reaches 3:1 on the surface. The lowest pair
  in the canvas is 4.8:1 (`aurora` light).
- A Vitest test reads the theme files and fails when a pair drops below its limit.
- A status never relies on colour alone. It keeps its icon and its label.
- Reduced motion stops every band and removes the lift of a card on hover.

### The choice stays browser-local

The theme is a field of the app settings (`planManager.appSettings`), as the backdrop is today. A stored
`headerBackdrop` becomes the theme of the same name, and `none` becomes `plain`. The mode stays at its preference key.
`<html>` carries `data-theme-identity` and `data-theme`, both set before the first render.

### The console follows in its own commit

`frontend` vendors the token blocks, the shell rules, the backdrops and `settings.css` from this repository
(`frontend/scripts/sync-ui.sh`). The producer moves first. Each Kode Stream phase that changes a vendored file is
followed by a `frontend` commit that re-runs the sync and passes `sync-ui.sh --check`. The console shows the default
theme only. Its own theme picker is not part of this ticket.

## Palettes

The values come from the canvas and pass the contrast test. P3 writes them into the theme files as they stand here.

### Light

| Token            | plain     | lattice   | neon      | aurora    | lantern-river |
|------------------|-----------|-----------|-----------|-----------|---------------|
| `--canvas`       | `#f8f9fb` | `#f4f9fe` | `#faf6fd` | `#fff6f2` | `#fcf7f0`     |
| `--nav-bg`       | `#f4f4f4` | `#2d333b` | `#34244d` | `#fbede6` | `#003343`     |
| `--nav-text`     | `#111111` | `#fafcff` | `#f4f2fb` | `#34211e` | `#ebf5fa`     |
| `--nav-muted`    | `#555555` | `#b8c0ca` | `#c1b8d4` | `#765c56` | `#a3c4d1`     |
| `--nav-active`   | `#e6e6e6` | `#464e59` | `#4b386a` | `#f5d9cf` | `#004b61`     |
| `--surface`      | `#ffffff` | `#ffffff` | `#ffffff` | `#ffffff` | `#ffffff`     |
| `--surface-2`    | `#f1f2f6` | `#e7f2fe` | `#f4eef9` | `#fbeee8` | `#f8f0e6`     |
| `--raised`       | `#ffffff` | `#ffffff` | `#ffffff` | `#ffffff` | `#ffffff`     |
| `--line`         | `#dde0e5` | `#d1e0f0` | `#e4dcea` | `#ecdcd5` | `#e8ded1`     |
| `--line-strong`  | `#c0c4cc` | `#b2c7dc` | `#cdc3d5` | `#d8c2b9` | `#d2c5b4`     |
| `--text`         | `#111111` | `#131b24` | `#1c1620` | `#241812` | `#1f180e`     |
| `--muted`        | `#595959` | `#566575` | `#665c6f` | `#6f5a51` | `#615443`     |
| `--accent`       | `#285cc2` | `#c05426` | `#99278a` | `#b4423a` | `#a24433`     |
| `--accent-hover` | `#1b4ba9` | `#a24414` | `#7c1f73` | `#9c2b26` | `#843627`     |
| `--on-accent`    | `#ffffff` | `#ffffff` | `#ffffff` | `#ffffff` | `#ffffff`     |
| `--accent-text`  | `#285cc2` | `#ad471b` | `#8d237f` | `#a4332d` | `#933e2e`     |
| `--accent-soft`  | `#e9f1ff` | `#ffece3` | `#fde9f9` | `#feebe9` | `#ffebe7`     |
| `--focus`        | `#356ddc` | `#bf5528` | `#057385` | `#7a5fc5` | `#255e6a`     |
| `--success`      | `#057a4e` | `#056d50` | `#047154` | `#2e734d` | `#2a6c47`     |
| `--warning`      | `#895304` | `#875501` | `#885403` | `#8d5304` | `#815501`     |
| `--danger`       | `#cf0118` | `#c2222e` | `#b82352` | `#af2843` | `#a82c28`     |
| `--info`         | `#285cc2` | `#2e629e` | `#15667a` | `#7459bf` | `#255e6a`     |

### Dark

| Token            | plain     | lattice   | neon      | aurora    | lantern-river |
|------------------|-----------|-----------|-----------|-----------|---------------|
| `--canvas`       | `#1d1e20` | `#131f2c` | `#1e1a25` | `#1c1b26` | `#111f24`     |
| `--nav-bg`       | `#17181a` | `#1d242c` | `#1a1325` | `#151221` | `#031a23`     |
| `--nav-text`     | `#eeeeee` | `#e9eff7` | `#efedf6` | `#efedf6` | `#e6f0f5`     |
| `--nav-muted`    | `#b1b1b1` | `#a5afba` | `#b4adc2` | `#b4adc2` | `#9eb6c0`     |
| `--nav-active`   | `#33353a` | `#353f4b` | `#382e4a` | `#2e2a43` | `#123947`     |
| `--surface`      | `#242528` | `#1a2836` | `#26222f` | `#25222f` | `#17272d`     |
| `--surface-2`    | `#2b2d30` | `#212f3e` | `#2e2937` | `#2c2a38` | `#1d2f36`     |
| `--raised`       | `#313336` | `#263646` | `#342f3f` | `#323040` | `#23363d`     |
| `--line`         | `#3d4045` | `#314152` | `#3f3a4a` | `#3d3b4b` | `#2d4048`     |
| `--line-strong`  | `#51555d` | `#46596c` | `#565063` | `#545165` | `#415861`     |
| `--text`         | `#ededed` | `#e7edf5` | `#f4f1fa` | `#f0eff8` | `#dfe9ed`     |
| `--muted`        | `#b1b1b1` | `#a4b3c3` | `#b3adc1` | `#b1aec2` | `#9fb5bf`     |
| `--accent`       | `#87b1fd` | `#ef8956` | `#e666cb` | `#bd423a` | `#d6aa56`     |
| `--accent-hover` | `#a0c1fe` | `#f7a479` | `#ed8dd9` | `#a83630` | `#e0be7b`     |
| `--on-accent`    | `#0f1a33` | `#150e0a` | `#140812` | `#ffffff` | `#17130b`     |
| `--accent-text`  | `#91b7fe` | `#f7a479` | `#ee98db` | `#feaca2` | `#ddb873`     |
| `--accent-soft`  | `#25334c` | `#412615` | `#3e2437` | `#472021` | `#3a2b0d`     |
| `--focus`        | `#7daafd` | `#f5a57c` | `#45c9db` | `#c0adf2` | `#dcb874`     |
| `--success`      | `#2dc685` | `#30c58f` | `#2fdea0` | `#63cb97` | `#70c798`     |
| `--warning`      | `#f7b12a` | `#e8b650` | `#f1c869` | `#f3ba70` | `#e1ac46`     |
| `--danger`       | `#ff6b6b` | `#fe7d73` | `#f67599` | `#ea808a` | `#f48167`     |
| `--info`         | `#91b7fe` | `#91b7f2` | `#45c9db` | `#c0adf2` | `#79b8c4`     |

## Non-Goals

- No theme stored on the server or shared between browsers.
- No theme per route, per workspace or per person on a server with sign-in.
- No colour picker or theme editor. Five themes, fixed.
- No change to spacing, layout, components or behavior.
- No theme picker in the console.
- No high-contrast theme. It can be a sixth theme later, on the same tokens.

## Risks

- **About 200 uses of `--blue`.** Each needs a decision between accent and information. P1 lists them in the commit
  body by file, so the review can check the intent.
- **Vendored copies.** A change to `app.css`'s token blocks or to a backdrop breaks the console's
  `sync-ui.sh --check` until the `frontend` commit lands.
- **Fonts in the bundle.** Four display families add weight. Only the weights the themes use are imported, and Vite
  splits them so a theme loads only its own fonts.
- **Third-party surfaces.** xterm, the code highlighter and the graph library draw their own colours. Each reads
  component tokens, set from role tokens, and is checked by hand in all ten palettes.

## Glossary

| Term            | Meaning                                                | Maps To                         |
|-----------------|--------------------------------------------------------|---------------------------------|
| Theme           | One of five identities a person picks                  | `data-theme-identity`           |
| Mode            | Light or dark                                          | `data-theme`                    |
| Palette         | The values of one theme in one mode                    | One block in a theme file       |
| Role token      | A colour or shape named by what it does                | `--surface`, `--accent`, …      |
| Component token | A token one component reads, defined from a role token | `--terminal-*`, `--lattice-ink` |
| Band            | The decoration behind the topbar and title row         | `HeaderBackdrop`                |

## Documents

- [Implementation Plan](implementation-plan.md)
- [Design canvas](https://claude.ai/artifact/5p1Lk4Eif4Eey1NWHstg1f)
