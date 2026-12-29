import { render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { barBox, useFootBar } from './useFootBar';

describe('the place of the bar', () => {
	it('is in line with the panel', () => {
		expect(barBox({ left: 300, width: 900 }, 1300)).toEqual({ left: 300, width: 900 });
	});

	it('stays inside a window that is narrower than the panel', () => {
		expect(barBox({ left: 16, width: 500 }, 375)).toEqual({ left: 16, width: 359 });
		expect(barBox({ left: -40, width: 500 }, 375)).toEqual({ left: 0, width: 375 });
	});

	it('has no width when the panel is outside the window', () => {
		expect(barBox({ left: 400, width: 200 }, 375)).toEqual({ left: 375, width: 0 });
		expect(barBox({ left: -300, width: 200 }, 375)).toEqual({ left: 0, width: 0 });
	});
});

function Harness({ shown }: { shown: boolean }) {
	const panel = useRef<HTMLElement>(null);
	const bar = useRef<HTMLDivElement>(null);
	useFootBar(panel, bar, shown);
	return <><section ref={panel} data-testid="panel" />{shown && <div ref={bar} data-testid="bar" />}</>;
}

describe('a bar at the foot of the window', () => {
	const observers: { callback: () => void; observe: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[] = [];
	const stubLayout = (panelBox: { left: number; width: number }, barHeight: number) => {
		vi.stubGlobal('ResizeObserver', class {
			observe = vi.fn();
			disconnect = vi.fn();
			constructor(public callback: () => void) { observers.push(this); }
		});
		const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ ...panelBox }) as DOMRect);
		vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(barHeight);
		vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1300);
		return rect;
	};

	afterEach(() => {
		observers.length = 0;
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('takes the place of the panel, and the panel keeps room for its height', () => {
		stubLayout({ left: 300, width: 900 }, 52);
		const view = render(<Harness shown />);
		const bar = view.getByTestId('bar');
		expect(bar.style.getPropertyValue('--ig-savebar-left')).toBe('300px');
		expect(bar.style.getPropertyValue('--ig-savebar-width')).toBe('900px');
		expect(view.getByTestId('panel').style.getPropertyValue('--ig-savebar-room')).toBe('52px');
	});

	it('keeps its height clear when the page scrolls to a control that takes the focus, so a menu does not open under it', () => {
		stubLayout({ left: 300, width: 900 }, 52);
		const view = render(<Harness shown />);
		expect(document.documentElement.style.scrollPaddingBottom).toBe('52px');
		view.rerender(<Harness shown={false} />);
		expect(document.documentElement.style.scrollPaddingBottom).toBe('');
	});

	it('follows the panel and the window with one observer and one listener', () => {
		const rect = stubLayout({ left: 300, width: 900 }, 52);
		const listen = vi.spyOn(window, 'addEventListener');
		const view = render(<Harness shown />);
		expect(observers).toHaveLength(1);
		expect(observers[0].observe.mock.calls.map(([element]) => element)).toEqual([view.getByTestId('panel'), view.getByTestId('bar')]);
		expect(listen.mock.calls.filter(([type]) => type === 'resize')).toHaveLength(1);

		// The left nav folds: the panel is wider and starts further left.
		rect.mockImplementation(() => ({ left: 100, width: 1100 }) as DOMRect);
		observers[0].callback();
		expect(view.getByTestId('bar').style.getPropertyValue('--ig-savebar-left')).toBe('100px');
		expect(view.getByTestId('bar').style.getPropertyValue('--ig-savebar-width')).toBe('1100px');

		rect.mockImplementation(() => ({ left: 16, width: 343 }) as DOMRect);
		window.dispatchEvent(new Event('resize'));
		expect(view.getByTestId('bar').style.getPropertyValue('--ig-savebar-width')).toBe('343px');
	});

	it('measures nothing and keeps no room while the bar is away', () => {
		stubLayout({ left: 300, width: 900 }, 52);
		const view = render(<Harness shown={false} />);
		expect(observers).toHaveLength(0);
		expect(view.getByTestId('panel').style.getPropertyValue('--ig-savebar-room')).toBe('');
	});

	it('removes its observer, its listener and the room when the bar goes or the tab closes', () => {
		stubLayout({ left: 300, width: 900 }, 52);
		const remove = vi.spyOn(window, 'removeEventListener');
		const view = render(<Harness shown />);
		view.rerender(<Harness shown={false} />);
		expect(observers[0].disconnect).toHaveBeenCalledTimes(1);
		expect(remove.mock.calls.filter(([type]) => type === 'resize')).toHaveLength(1);
		expect(view.getByTestId('panel').style.getPropertyValue('--ig-savebar-room')).toBe('');

		view.rerender(<Harness shown />);
		view.unmount();
		expect(observers[1].disconnect).toHaveBeenCalledTimes(1);
		expect(remove.mock.calls.filter(([type]) => type === 'resize')).toHaveLength(2);
	});
});
