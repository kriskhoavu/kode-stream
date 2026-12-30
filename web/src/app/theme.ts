import { useSyncExternalStore } from 'react';
import type { BackdropVariant } from '../components/HeaderBackdrop';

/**
 * A theme is one identity in two modes. The theme sets every colour, the
 * corner radius, the heading font and the header band. The mode (light or
 * dark) is a separate preference, switched from the topbar.
 *
 * This module owns the theme ids, their order, their names and their band.
 * The palettes live in styles/app.css (lattice) and styles/themes/*.css.
 */

export type ThemeId = 'plain' | 'lattice' | 'neon' | 'aurora' | 'lantern-river';
export type ThemeMode = 'light' | 'dark';

/** Every theme, in the order Settings offers them. */
export const themeIds = ['plain', 'lattice', 'neon', 'aurora', 'lantern-river'] as const satisfies readonly ThemeId[];

export const defaultThemeId: ThemeId = 'lattice';

export const themeDetails: Record<ThemeId, { name: string; description: string; band: BackdropVariant }> = {
  plain: { name: 'Plain', description: 'Black, white and grey, with a cobalt accent. No header band.', band: 'none' },
  lattice: { name: 'Lattice', description: 'A blueprint grid in blue and copper, with sharp corners.', band: 'lattice' },
  neon: { name: 'Neon', description: 'Night signal: plum and soft cyan, with a soft glow on focus.', band: 'neon' },
  aurora: { name: 'Aurora', description: 'Polar night: green and blue light over snow mountains, with soft corners.', band: 'aurora' },
  'lantern-river': { name: 'Lantern River', description: 'An indigo river with vermilion and gold lanterns.', band: 'lantern-river' }
};

/**
 * The canvas, nav, surface and accent of each palette, for the previews in
 * Settings. theme.test.ts holds them equal to the stylesheets.
 */
export const themeSwatches: Record<ThemeId, Record<ThemeMode, [string, string, string, string]>> = {
  'plain': { light: ['#f8f9fb', '#f4f4f4', '#ffffff', '#285cc2'], dark: ['#1d1e20', '#17181a', '#242528', '#87b1fd'] },
  'lattice': { light: ['#f4f9fe', '#2d333b', '#ffffff', '#c05426'], dark: ['#131f2c', '#1d242c', '#1a2836', '#ef8956'] },
  'neon': { light: ['#faf6fd', '#34244d', '#ffffff', '#99278a'], dark: ['#1e1a25', '#1a1325', '#26222f', '#e666cb'] },
  'aurora': { light: ['#e0e9f2', '#d4e1ed', '#f1f6fb', '#0f766e'], dark: ['#0d1626', '#091120', '#152136', '#2dd4bf'] },
  'lantern-river': { light: ['#fcf7f0', '#003343', '#ffffff', '#a24433'], dark: ['#111f24', '#031a23', '#17272d', '#d6aa56'] }
};

/**
 * Narrow a stored theme to an id. Settings stored before themes held only the
 * header backdrop, so a stored backdrop names its theme and `none` is plain.
 */
export function toThemeId(theme: unknown, headerBackdrop?: unknown): ThemeId {
  if ((themeIds as readonly unknown[]).includes(theme)) return theme as ThemeId;
  if (headerBackdrop === 'none') return 'plain';
  if (headerBackdrop === 'lanterns' || headerBackdrop === 'river') return 'lantern-river';
  if ((themeIds as readonly unknown[]).includes(headerBackdrop)) return headerBackdrop as ThemeId;
  return defaultThemeId;
}

export function bandOf(theme: ThemeId): BackdropVariant {
  return themeDetails[theme].band;
}

/** Draw the page in this theme. The mode stays as it is. */
export function applyTheme(theme: ThemeId, root: HTMLElement = document.documentElement): void {
  root.dataset.themeIdentity = theme;
}

function readMode(): ThemeMode {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function watchMode(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}

/** The mode the page draws in now, following the topbar's switch. */
export function useThemeMode(): ThemeMode {
  return useSyncExternalStore(watchMode, readMode, () => 'light');
}
