import { StrictMode } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dropPath, SlidingGroup } from './SlidingMarker';

// jsdom lays nothing out, so each button says its own place.
const places: Record<string, PropertyDescriptor> = {
	offsetLeft: { configurable: true, get(this: HTMLElement) { return Number(this.dataset.left ?? 0); } },
	offsetWidth: { configurable: true, get(this: HTMLElement) { return Number(this.dataset.width ?? 0); } },
	offsetTop: { configurable: true, get() { return 2; } },
	offsetHeight: { configurable: true, get() { return 34; } }
};
let frames: Map<number, FrameRequestCallback>;

beforeEach(() => {
	frames = new Map();
	let id = 0;
	vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { id += 1; frames.set(id, callback); return id; });
	vi.stubGlobal('cancelAnimationFrame', (frame: number) => { frames.delete(frame); });
	Object.defineProperties(HTMLElement.prototype, places);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	for (const name of Object.keys(places)) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
});

// Runs the frames the drop asked for until it rests.
function flow() {
	let now = performance.now();
	for (let turn = 0; turn < 600 && frames.size; turn += 1) {
		const [[id, callback]] = frames;
		frames.delete(id);
		now += 16;
		callback(now);
	}
}

const Tabs = ({ chosen }: { chosen: 'plan' | 'agents' }) => (
	<SlidingGroup remember="test-tabs">
		<button type="button" data-left="2" data-width="84" className={chosen === 'plan' ? 'active' : ''}>Plan</button>
		<button type="button" data-left="87" data-width="84" className={chosen === 'agents' ? 'active' : ''}>Agents</button>
	</SlidingGroup>
);

describe('SlidingGroup', () => {
	it('flows from where a remembered group left its drop, also when React mounts the new group twice', () => {
		const first = render(<StrictMode><Tabs chosen="plan" /></StrictMode>);
		flow();
		expect(first.container.querySelector('path')).toHaveAttribute('d', dropPath(2, 86, 2, 34, 0, 0));
		first.unmount();
		// Another screen draws the same tabs anew, with the other tab chosen.
		const { container } = render(<StrictMode><Tabs chosen="agents" /></StrictMode>);
		expect(container.querySelector('path')).toHaveAttribute('d', dropPath(2, 86, 2, 34, 0, 0));
		expect(frames.size).toBe(1);
		flow();
		expect(container.querySelector('path')).toHaveAttribute('d', dropPath(87, 171, 2, 34, 0, 0));
	});
});
