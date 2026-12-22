import { describe, expect, it } from 'vitest';
import { applyTheme, bandOf, themeIds, themeSwatches, toThemeId } from './theme';

type Fs = { readFileSync(path: string, encoding: 'utf8'): string };

function block(text: string, selector: string): Record<string, string> {
  const start = text.indexOf(`${selector} {\n`);
  const body = text.slice(start, text.indexOf('\n}\n', start));
  return Object.fromEntries([...body.matchAll(/^\s*--([a-z0-9-]+): (#[0-9a-f]{6});$/gim)].map((m) => [m[1], m[2].toLowerCase()]));
}

describe('theme', () => {
  it('reads a stored theme', () => {
    for (const id of themeIds) expect(toThemeId(id, 'neon')).toBe(id);
  });

  it('reads a theme from a backdrop stored before themes', () => {
    expect(toThemeId(undefined, 'none')).toBe('plain');
    expect(toThemeId(undefined, 'aurora')).toBe('aurora');
    expect(toThemeId(undefined, 'river')).toBe('lantern-river');
    expect(toThemeId(undefined, 'lanterns')).toBe('lantern-river');
  });

  it('falls back to lattice for anything else', () => {
    for (const stored of [undefined, null, 'sunset', 42, ['neon'], { id: 'neon' }]) expect(toThemeId(stored, stored)).toBe('lattice');
  });

  it('draws no band for plain and its own band for every other theme', () => {
    expect(bandOf('plain')).toBe('none');
    expect(bandOf('lantern-river')).toBe('lantern-river');
  });

  it('sets the theme on the root', () => {
    const root = document.createElement('html');
    applyTheme('neon', root);
    expect(root.dataset.themeIdentity).toBe('neon');
  });

  it('previews the palettes the stylesheets hold', async () => {
    const fs: Fs = await import('node:fs' as string);
    const app = fs.readFileSync('web/src/styles/app.css', 'utf8');
    const sheets = (id: string) => {
      if (id === 'lattice') return [block(app, ':root'), block(app, ':root[data-theme="dark"]')];
      const text = fs.readFileSync(`web/src/styles/themes/${id}.css`, 'utf8');
      return [block(text, `:root[data-theme-identity="${id}"]`), block(text, `:root[data-theme-identity="${id}"][data-theme="dark"]`)];
    };
    for (const id of themeIds) {
      const [light, dark] = sheets(id);
      const pick = (p: Record<string, string>) => [p.canvas, p['nav-bg'], p.surface, p.accent];
      expect(themeSwatches[id].light, id).toEqual(pick(light));
      expect(themeSwatches[id].dark, id).toEqual(pick({ ...light, ...dark }));
    }
  });
});
