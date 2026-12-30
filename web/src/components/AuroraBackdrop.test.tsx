import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { HeaderBackdrop } from './HeaderBackdrop';
import { AuroraBackdrop, auroraPeaks, auroraStars, curtains, pointerPull, pullRadius, waveAt, waveLife, waveSpeed } from './AuroraBackdrop';

afterEach(cleanup);

// Vitest hands a test an empty stylesheet, so the CSS is read from disk, from the repository root where tests run.
async function readCss(): Promise<string> {
	const fs: { readFileSync(path: string, encoding: 'utf8'): string } = await import('node:fs' as string);
	return fs.readFileSync('web/src/components/aurora-backdrop.css', 'utf8');
}

describe('AuroraBackdrop', () => {
	it('places the same stars on every call, more on a larger band and never past 260', () => {
		const first = auroraStars(1150, 152);
		expect(auroraStars(1150, 152)).toEqual(first);
		expect(first.length).toBe(Math.round((1150 * 152) / 2100));
		expect(auroraStars(402, 48).length).toBeLessThan(first.length);
		expect(auroraStars(4000, 400).length).toBe(260);
		expect(first.every((star) => star.x >= 0 && star.x <= 1150 && star.y >= 0 && star.y <= 152 * 0.82)).toBe(true);
		expect(first.some((star) => star.large)).toBe(true);
	});

	it('stands a few large mountains at even steps, the highest at the two ends, and a small one before each gap', () => {
		const { large, small } = auroraPeaks(1150, 152);
		expect(auroraPeaks(1150, 152)).toEqual({ large, small });
		expect(large).toHaveLength(5);
		expect(small).toHaveLength(4);
		expect(large.map((peak) => peak.x)).toEqual([...large.map((peak) => peak.x)].sort((a, b) => a - b));
		const middle = large[2].height;
		expect(large[0].height).toBeGreaterThan(middle);
		expect(large[4].height).toBeGreaterThan(middle);
		// The light keeps the upper part of the band: no mountain is higher than two thirds of it.
		expect(Math.max(...large.map((peak) => peak.height))).toBeLessThan(152 * 0.67);
		expect(Math.max(...small.map((peak) => peak.height))).toBeLessThan(Math.min(...large.map((peak) => peak.height)));
		small.forEach((peak, index) => {
			expect(peak.x).toBeGreaterThan(large[index].x);
			expect(peak.x).toBeLessThan(large[index + 1].x);
		});
	});

	it('fits the count of mountains to the shape of the band, within bounds', () => {
		expect(auroraPeaks(1150, 320).large).toHaveLength(3);
		expect(auroraPeaks(1150, 116).large).toHaveLength(6);
		expect(auroraPeaks(402, 48).large).toHaveLength(5);
		expect(auroraPeaks(6000, 100).large).toHaveLength(14);
		expect(auroraPeaks(0, 152)).toEqual({ large: [], small: [] });
		expect(auroraPeaks(1150, 0)).toEqual({ large: [], small: [] });
	});

	it('keeps the curtains in the upper two thirds of the band, the lowest one the strongest', () => {
		expect(curtains.every((curtain) => curtain.foot < 0.67 && curtain.foot - curtain.reach >= 0)).toBe(true);
		expect(curtains.map((curtain) => curtain.strength)).toEqual([...curtains.map((curtain) => curtain.strength)].sort((a, b) => b - a));
	});

	it('leans the light toward the pointer, most at the pointer and close to nothing far from it', () => {
		expect(pointerPull(300, 300, 0.45)).toBeCloseTo(0.45);
		expect(pointerPull(300 + pullRadius, 300, 1)).toBeCloseTo(Math.exp(-1));
		expect(pointerPull(300 - 60, 300, 1)).toBeCloseTo(pointerPull(300 + 60, 300, 1));
		expect(pointerPull(300 + pullRadius * 3, 300, 1)).toBeLessThan(0.001);
		expect(pointerPull(300, 300, 0)).toBe(0);
	});

	it('runs the wave of a press outward to both sides, and ends it', () => {
		expect(waveAt(500, 500, 0)).toBeCloseTo(1);
		const age = 0.5, front = age * waveSpeed;
		expect(waveAt(500 + front, 500, age)).toBeCloseTo(1 - age / waveLife);
		expect(waveAt(500 - front, 500, age)).toBeCloseTo(waveAt(500 + front, 500, age));
		expect(waveAt(500, 500, age)).toBeLessThan(0.01);
		expect(waveAt(500, 500, waveLife)).toBe(0);
		expect(waveAt(500, 500, -1)).toBe(0);
	});

	it('keeps its sky without a 2D canvas and is dispatched from the header band', () => {
		const { container } = render(<HeaderBackdrop variant="aurora" />);
		expect(container.querySelector('.header-backdrop .aurora-field')).toBeTruthy();
		const alone = render(<AuroraBackdrop />).container;
		expect(alone.querySelector('.aurora-light')).toBeTruthy();
		expect(alone.querySelector('canvas')).toBeNull();
	});

	it('draws with Kode Stream tokens only and stands still for reduced motion', async () => {
		const css = await readCss();
		expect(css).toContain('.aurora-field');
		expect(css.match(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/gi)).toBeNull();
		expect(css).toContain('@media (prefers-reduced-motion: reduce)');
	});
});

describe('AuroraBackdrop on a canvas', () => {
	type Frame = (ms: number) => void;
	async function onCanvas(reduce: boolean, run: (tools: { host: HTMLElement; frames: Frame[]; calls: string[]; resize: () => void; listened: string[] }) => void | Promise<void>) {
		const { runAurora } = await import('./AuroraBackdrop');
		const frames: Frame[] = [], calls: string[] = [], listened: string[] = [];
		const originals = { matchMedia: window.matchMedia, raf: window.requestAnimationFrame, caf: window.cancelAnimationFrame, ro: globalThis.ResizeObserver, ctx: globalThis.CanvasRenderingContext2D, get: HTMLCanvasElement.prototype.getContext, add: window.addEventListener };
		const context = new Proxy({}, { get: (_, name) => (name === 'getImageData' ? () => ({ data: [0, 0, 0, 255] }) : (...args: unknown[]) => { void args; calls.push(String(name)); return { addColorStop() {} }; }), set: () => true });
		let observe: (() => void) | undefined;
		window.matchMedia = ((query: string) => ({ matches: reduce && query.includes('reduce') })) as never;
		window.requestAnimationFrame = ((callback: Frame) => { frames.push(callback); return frames.length; }) as never;
		window.cancelAnimationFrame = (() => undefined) as never;
		window.addEventListener = ((type: string, ...rest: unknown[]) => { listened.push(type); return (originals.add as (...args: unknown[]) => void).call(window, type, ...rest); }) as never;
		globalThis.ResizeObserver = class { constructor(callback: () => void) { observe = callback; } observe() {} disconnect() {} } as never;
		globalThis.CanvasRenderingContext2D = class {} as never;
		HTMLCanvasElement.prototype.getContext = (() => context) as never;
		const host = document.body.appendChild(document.createElement('div'));
		Object.defineProperty(host, 'clientWidth', { value: 900 });
		Object.defineProperty(host, 'clientHeight', { value: 150 });
		const stop = runAurora(host, host);
		try {
			await run({ host, frames, calls, resize: () => observe?.(), listened });
		} finally {
			stop?.();
			host.remove();
			window.matchMedia = originals.matchMedia;
			window.requestAnimationFrame = originals.raf;
			window.cancelAnimationFrame = originals.caf;
			window.addEventListener = originals.add;
			globalThis.ResizeObserver = originals.ro;
			globalThis.CanvasRenderingContext2D = originals.ctx;
			HTMLCanvasElement.prototype.getContext = originals.get;
		}
	}

	it('draws one still frame under reduced motion, never asks for another and does not follow the pointer', async () => {
		await onCanvas(true, ({ host, frames, calls, resize, listened }) => {
			resize();
			expect(frames).toHaveLength(0);
			expect(calls).toContain('arc');
			expect(calls).toContain('drawImage');
			expect(listened).not.toContain('pointermove');
			expect(listened).not.toContain('pointerdown');
			expect(host.querySelector('canvas')).toHaveAttribute('data-shown');
		});
	});

	it('follows the pointer and a press on the band, but not a press on a control', async () => {
		await onCanvas(false, ({ host, frames, calls, resize, listened }) => {
			resize();
			expect(listened).toEqual(expect.arrayContaining(['pointermove', 'pointerdown']));
			const canvas = host.querySelector('canvas')!;
			canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 900, height: 150 }) as DOMRect;
			const next = (ms: number) => frames.splice(0).forEach((frame) => frame(ms));
			next(0);
			const lines = () => calls.filter((name) => name === 'lineTo').length;

			// A press on a button of the top bar leaves the sky as it is.
			const button = document.body.appendChild(document.createElement('button'));
			button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 300, clientY: 40 }));
			calls.length = 0;
			next(16);
			const quiet = lines();

			// A press on the band draws a shooting star: one line more than the large stars have.
			document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 300, clientY: 40 }));
			calls.length = 0;
			next(32);
			expect(lines()).toBe(quiet + 1);

			// A press outside the band does nothing.
			document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 300, clientY: 400 }));
			calls.length = 0;
			next(48);
			expect(lines()).toBe(quiet + 1);
			button.remove();
		});
	});

	it('removes its canvas and its listeners when it stops', async () => {
		let kept: HTMLElement | undefined;
		await onCanvas(false, ({ host, resize }) => {
			resize();
			kept = host;
			expect(host.querySelector('canvas')).not.toBeNull();
		});
		expect(kept?.querySelector('canvas')).toBeNull();
	});
});
