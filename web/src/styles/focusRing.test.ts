import { describe, expect, it } from 'vitest';

type Fs = { readFileSync(path: string, encoding: 'utf8'): string };

describe('focus ring', () => {
  it('skips elements that only script focuses', async () => {
    const fs: Fs = await import('node:fs' as string);
    const app = fs.readFileSync('web/src/styles/app.css', 'utf8');
    // #app-main is focused on every route change. A ring on it draws a line across the header band.
    expect(app).toContain(':where(:focus-visible:not([tabindex="-1"])) {');
    expect(app).toMatch(/\.main-content:focus-visible \{\n  outline: none;\n  box-shadow: none;\n\}/);
  });
});
