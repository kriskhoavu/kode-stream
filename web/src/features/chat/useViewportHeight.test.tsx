import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useViewportHeight } from './useViewportHeight';

const matchMedia = window.matchMedia;
const visualViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport');

afterEach(() => {
	cleanup();
	window.matchMedia = matchMedia;
	if (visualViewport) Object.defineProperty(window, 'visualViewport', visualViewport);
	else delete (window as { visualViewport?: unknown }).visualViewport;
	vi.restoreAllMocks();
});

function Page() {
	useViewportHeight();
	return null;
}

/** The part of the window that a keyboard leaves. */
function viewport(height: number) {
	const target = Object.assign(new EventTarget(), { height, offsetTop: 0 });
	Object.defineProperty(window, 'visualViewport', { configurable: true, value: target });
	return target;
}
const touch = (matches: boolean) => { window.matchMedia = vi.fn(() => ({ matches })) as unknown as typeof window.matchMedia; };
const height = () => document.documentElement.style.getPropertyValue('--viewport-height');

describe('useViewportHeight', () => {
	it('keeps the height that a touch keyboard leaves, and takes it away with the page', () => {
		touch(true);
		const target = viewport(874);
		const page = render(<Page />);
		expect(height()).toBe('874px');
		target.height = 538.4;
		target.dispatchEvent(new Event('resize'));
		expect(height()).toBe('538px');
		page.unmount();
		expect(height()).toBe('');
		target.height = 600;
		target.dispatchEvent(new Event('resize'));
		expect(height()).toBe('');
	});

	it('puts the page back when the browser scrolled it to the text box', () => {
		touch(true);
		const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
		const target = viewport(874);
		render(<Page />);
		expect(scrollTo).not.toHaveBeenCalled();
		target.offsetTop = 120;
		target.dispatchEvent(new Event('scroll'));
		expect(scrollTo).toHaveBeenCalledWith(0, 0);
	});

	it('leaves a screen with a pointer alone', () => {
		touch(false);
		viewport(874);
		render(<Page />);
		expect(height()).toBe('');
	});
});
