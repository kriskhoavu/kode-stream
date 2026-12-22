import { describe, expect, it } from 'vitest';
import { themeIds } from '../../app/theme';

/**
 * Every theme must stay readable in both modes. The default theme, lattice, is
 * the two token blocks of styles/app.css. Every other theme is one file in this
 * folder. A theme's dark palette is its light block with its dark block on top,
 * as the cascade resolves them.
 */

type Fs = { readFileSync(path: string, encoding: 'utf8'): string };
type Palette = Record<string, string>;

const pairs: [string, string, number][] = [
	['text', 'canvas', 4.5], ['text', 'surface', 4.5], ['muted', 'surface', 4.5], ['muted', 'surface-2', 4.5], ['muted', 'canvas', 4.5],
	['on-accent', 'accent', 4.5], ['on-accent', 'accent-hover', 4.5], ['accent-text', 'surface', 4.5], ['accent-text', 'canvas', 4.5], ['accent-text', 'accent-soft', 4.5],
	['accent-2', 'surface', 4.5], ['nav-text', 'nav-bg', 4.5], ['nav-muted', 'nav-bg', 4.5], ['nav-text', 'nav-active', 4.5],
	['success', 'surface', 4.5], ['warning', 'surface', 4.5], ['danger', 'surface', 4.5], ['info', 'surface', 4.5], ['on-info', 'info', 4.5],
	['focus', 'surface', 3]
];

function block(text: string, selector: string): Palette {
	const start = text.indexOf(`${selector} {\n`);
	if (start < 0) throw new Error(`no block ${selector}`);
	const body = text.slice(start, text.indexOf('\n}\n', start));
	const values: Palette = {};
	for (const match of body.matchAll(/^\s*--([a-z0-9-]+): (#[0-9a-fA-F]{6});$/gm)) values[match[1]] = match[2].toLowerCase();
	return values;
}

function luminance(hex: string): number {
	const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
	const [x, y] = [luminance(a), luminance(b)];
	return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Each pair of a palette below its limit, as "theme mode fg/bg ratio". */
export function failures(name: string, palette: Palette): string[] {
	return pairs.flatMap(([fg, bg, limit]) => {
		if (!palette[fg] || !palette[bg]) return [`${name} ${fg}/${bg} missing`];
		const ratio = contrast(palette[fg], palette[bg]);
		return ratio < limit ? [`${name} ${fg}/${bg} ${ratio.toFixed(2)}`] : [];
	});
}

async function palettes(): Promise<Record<string, Palette>> {
	const fs: Fs = await import('node:fs' as string);
	const app = fs.readFileSync('web/src/styles/app.css', 'utf8');
	const lattice = block(app, ':root');
	const found: Record<string, Palette> = { 'lattice light': lattice, 'lattice dark': { ...lattice, ...block(app, ':root[data-theme="dark"]') } };
	for (const theme of themeIds.filter((id) => id !== 'lattice')) {
		const text = fs.readFileSync(`web/src/styles/themes/${theme}.css`, 'utf8');
		const light = block(text, `:root[data-theme-identity="${theme}"]`);
		found[`${theme} light`] = light;
		found[`${theme} dark`] = { ...light, ...block(text, `:root[data-theme-identity="${theme}"][data-theme="dark"]`) };
	}
	return found;
}

describe('theme palettes', () => {
	it('are ten', async () => {
		expect(Object.keys(await palettes())).toHaveLength(10);
	});

	it('keep every text pair at 4.5:1 and the focus ring at 3:1', async () => {
		const found = await palettes();
		expect(Object.entries(found).flatMap(([name, palette]) => failures(name, palette))).toEqual([]);
	});

	it('report a pair below its limit', () => {
		expect(failures('test light', { text: '#777777', canvas: '#ffffff' })[0]).toBe('test light text/canvas 4.48');
	});
});
