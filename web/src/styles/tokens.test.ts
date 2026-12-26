import { describe, expect, it } from 'vitest';

/**
 * A theme can colour only what reads a token. This test holds every stylesheet
 * under web/src to that: a colour value may appear only in a theme file under
 * styles/themes/ or in the two token blocks of styles/app.css.
 */

type Fs = { readFileSync(path: string, encoding: 'utf8'): string; readdirSync(path: string, options: { withFileTypes: true }): { name: string; isDirectory(): boolean }[] };

const colour = /#[0-9a-fA-F]{3,8}(?![0-9a-zA-Z_-])|\brgba?\(|\bhsla?\((?!var\()|(?<![-\w])(white|black|red|green|blue|gray|grey|orange|purple|yellow|silver|navy|teal|pink)(?![-\w])/;
const tokenBlock = /^:root(\[data-theme="dark"\])? \{$/;

async function stylesheets(): Promise<{ path: string; text: string }[]> {
	const fs: Fs = await import('node:fs' as string);
	const found: { path: string; text: string }[] = [];
	const walk = (dir: string) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const path = `${dir}/${entry.name}`;
			if (entry.isDirectory()) walk(path);
			else if (entry.name.endsWith('.css')) found.push({ path, text: fs.readFileSync(path, 'utf8') });
		}
	};
	walk('web/src');
	return found;
}

/** Each line that holds a colour outside the places allowed to hold one. */
export function strayColours(path: string, text: string): string[] {
	if (path.startsWith('web/src/styles/themes/')) return [];
	const stray: string[] = [];
	let inBlock = false;
	let inComment = false;
	text.split('\n').forEach((line, index) => {
		if (path === 'web/src/styles/app.css' && tokenBlock.test(line)) inBlock = true;
		if (inBlock) { if (line.startsWith('}')) inBlock = false; return; }
		let code = line;
		if (inComment) { const end = code.indexOf('*/'); if (end < 0) return; code = code.slice(end + 2); inComment = false; }
		code = code.replace(/\/\*.*?\*\//g, '');
		const open = code.indexOf('/*');
		if (open >= 0) { code = code.slice(0, open); inComment = true; }
		// A mask is drawn in alpha only: its black is not a colour a theme sets.
		if (/mask/.test(code)) return;
		if (colour.test(code)) stray.push(`${path}:${index + 1}: ${line.trim()}`);
	});
	return stray;
}

/** Each rule that starts a motion again after the rule that stops it under prefers-reduced-motion. */
export function restartedMotion(path: string, text: string): string[] {
	const css = text.replace(/\/\*[\s\S]*?\*\//g, '');
	const rules = (block: string) => [...block.matchAll(/([^{};]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body]) => selectors.split(',').map((selector) => ({ selector: selector.trim(), body })));
	const motion = /(?:^|[\s;])(animation|transition)(?:-[\w-]+)?:(?!\s*none)/;
	return [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)].flatMap((stop) => {
		const later = rules(css.slice(stop.index + stop[0].length));
		return rules(stop[1])
			.filter(({ selector, body }) => /animation|transition/.test(body) && !body.includes('!important') && later.some((rule) => rule.selector === selector && motion.test(rule.body)))
			.map(({ selector }) => `${path}: ${selector}`);
	});
}

describe('stylesheets', () => {
	it('start no motion again after the rule that stops it', async () => {
		expect((await stylesheets()).flatMap(({ path, text }) => restartedMotion(path, text))).toEqual([]);
	});

	it('hold no colour outside the theme files and the token blocks', async () => {
		const stray = (await stylesheets()).flatMap(({ path, text }) => strayColours(path, text));
		expect(stray).toEqual([]);
	});

	it('find a colour written in a rule', () => {
		expect(strayColours('web/src/x.css', '.a {\n  color: #b91c1c;\n  border: 1px solid white;\n}')).toHaveLength(2);
	});

	it('allow a colour in a token block, a comment and a mask', () => {
		const text = ':root {\n  --danger: #dc2626;\n}\n/* readable orange */\n.a { mask: linear-gradient(#000, transparent); }';
		expect(strayColours('web/src/styles/app.css', text)).toEqual([]);
	});
});
