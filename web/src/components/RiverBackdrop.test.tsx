import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { HeaderBackdrop, toBackdropVariant } from './HeaderBackdrop';
import { RiverBackdrop, flatten, lanternScale, pushFrom, pushRadius, riverLanterns, skyLanterns, skyPlace, stepLantern, stepSky, waterLine } from './RiverBackdrop';

afterEach(cleanup);

// Vitest hands a test an empty stylesheet, so the CSS is read from disk, from the repository root where tests run.
async function readCss(): Promise<string> {
	const fs: { readFileSync(path: string, encoding: 'utf8'): string } = await import('node:fs' as string);
	return fs.readFileSync('web/src/components/river-backdrop.css', 'utf8');
}

describe('RiverBackdrop', () => {
	it('places the same lanterns on every call, far ones first so near ones paint over them', () => {
		const first = riverLanterns(1200);
		expect(riverLanterns(1200)).toEqual(first);
		expect(first.length).toBeGreaterThanOrEqual(4);
		expect(first.map((lantern) => lantern.depth)).toEqual([...first.map((lantern) => lantern.depth)].sort((a, b) => a - b));
		expect(new Set(first.map((lantern) => lantern.paper)).size).toBe(4);
	});

	it('fits more lanterns on a wider band, within bounds', () => {
		expect(riverLanterns(300).length).toBe(4);
		expect(riverLanterns(1100).length).toBe(6);
		expect(riverLanterns(5000).length).toBe(12);
		expect(skyLanterns(300).length).toBe(2);
		expect(skyLanterns(1400).length).toBe(5);
		expect(skyLanterns(5000).length).toBe(5);
	});

	it('draws near lanterns lower and larger than far ones', () => {
		expect(waterLine(1, 150)).toBeGreaterThan(waterLine(0, 150));
		expect(lanternScale(1)).toBeGreaterThan(lanternScale(0));
	});

	it('pushes a lantern away from the pointer, harder when closer, and not at all past the radius', () => {
		const [right] = pushFrom(100, 50, 130, 50);
		const [left] = pushFrom(100, 50, 70, 50);
		const [nearer] = pushFrom(100, 50, 110, 50);
		expect(right).toBeGreaterThan(0);
		expect(left).toBeLessThan(0);
		expect(nearer).toBeGreaterThan(right);
		expect(pushFrom(100, 50, 100 + pushRadius, 50)).toEqual([0, 0]);
		// Depth is foreshortened: a small step down the band is a long way on the water.
		expect(pushFrom(100, 50, 100, 50 + pushRadius * flatten * 1.01)).toEqual([0, 0]);
		const [, down] = pushFrom(100, 50, 100, 55);
		expect(down).toBeGreaterThan(0);
	});

	it('carries a lantern downstream, wraps it at the edge and lets a push settle back', () => {
		const [lantern] = riverLanterns(400);
		const start = lantern.x;
		stepLantern(lantern, 1, 400);
		expect(lantern.x).toBeCloseTo(start + lantern.speed);
		lantern.x = 445;
		stepLantern(lantern, 0.1, 400);
		expect(lantern.x).toBeLessThan(0);
		stepLantern(lantern, 0.05, 400, [400, 0]);
		expect(lantern.ox).toBeGreaterThan(0);
		for (let index = 0; index < 600; index += 1) stepLantern(lantern, 0.016, 400);
		expect(Math.abs(lantern.ox)).toBeLessThan(0.5);
	});

	it('lets sky lanterns rise and shrink, and releases each again below the band once it is gone', () => {
		expect(skyLanterns(1200)).toEqual(skyLanterns(1200));
		const [light] = skyLanterns(900);
		light.rise = 0.1;
		const low = skyPlace(light, 150, 0);
		stepSky(light, 5, 900);
		const high = skyPlace(light, 150, 0);
		expect(high.y).toBeLessThan(low.y);
		expect(high.scale).toBeLessThan(low.scale);
		const x = light.x;
		light.rise = 0.99;
		stepSky(light, 1, 900);
		expect(light.rise).toBeLessThan(0.1);
		expect(light.x).not.toBe(x);
		expect(light.x).toBeGreaterThanOrEqual(0);
		expect(light.x).toBeLessThan(900);
		expect(skyPlace(light, 150, 0).y).toBeGreaterThan(150);
	});

	it('dispatches Lantern river from the header band', () => {
		const { container } = render(<HeaderBackdrop variant="lantern-river" />);
		expect(container.querySelector('.header-backdrop .river-field')).toBeTruthy();
	});

	it('keeps its water without a 2D canvas and is dispatched from the header band', () => {
		const { container } = render(<HeaderBackdrop variant="lantern-river" />);
		expect(container.querySelector('.header-backdrop .river-field')).toBeTruthy();
		// The lantern river took over the two backdrops it joined.
		expect(['lanterns', 'river'].map(toBackdropVariant)).toEqual(['lantern-river', 'lantern-river']);
		expect(render(<RiverBackdrop />).container.querySelector('.river-light')).toBeTruthy();
	});

	it('draws with Kode Stream tokens only and stands still for reduced motion', async () => {
		const css = await readCss();
		expect(css).toContain('.river-field');
		expect(css.match(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/gi)).toBeNull();
		expect(css).toContain('@media (prefers-reduced-motion: reduce)');
	});
});

describe('RiverBackdrop under reduced motion', () => {
	it('draws one still frame and never asks for another', async () => {
		const { runRiver } = await import('./RiverBackdrop');
		const frames: unknown[] = [];
		const originals = { matchMedia: window.matchMedia, raf: window.requestAnimationFrame, ro: globalThis.ResizeObserver, ctx: globalThis.CanvasRenderingContext2D, get: HTMLCanvasElement.prototype.getContext };
		const calls: string[] = [];
		const context = new Proxy({}, { get: (_, name) => (name === 'getImageData' ? () => ({ data: [0, 0, 0, 255] }) : (...args: unknown[]) => { calls.push(String(name)); return { addColorStop() {} }; }), set: () => true });
		let observe: (() => void) | undefined;
		window.matchMedia = ((query: string) => ({ matches: query.includes('reduce') })) as never;
		window.requestAnimationFrame = ((callback: FrameRequestCallback) => { frames.push(callback); return 1; }) as never;
		globalThis.ResizeObserver = class { constructor(callback: () => void) { observe = callback; } observe() {} disconnect() {} } as never;
		globalThis.CanvasRenderingContext2D = class {} as never;
		HTMLCanvasElement.prototype.getContext = (() => context) as never;
		try {
			const host = document.body.appendChild(document.createElement('div'));
			const stop = runRiver(host, host);
			observe?.();
			expect(frames).toHaveLength(0);
			expect(calls).toContain('ellipse');
			expect(host.querySelector('canvas')).toHaveAttribute('data-shown');
			stop?.();
			expect(host.querySelector('canvas')).toBeNull();
		} finally {
			window.matchMedia = originals.matchMedia;
			window.requestAnimationFrame = originals.raf;
			globalThis.ResizeObserver = originals.ro;
			globalThis.CanvasRenderingContext2D = originals.ctx;
			HTMLCanvasElement.prototype.getContext = originals.get;
		}
	});
});
