import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { leftNavWidths, useLeftNavWidth } from './useLeftNavWidth';

afterEach(() => {
	cleanup();
	localStorage.clear();
});

function Shell() {
	const [collapsed, setCollapsed] = useState(false);
	const nav = useLeftNavWidth(collapsed, setCollapsed);
	return <div data-testid="shell" data-collapsed={collapsed} ref={nav.shellRef} style={nav.style}><button type="button" onPointerDown={nav.startResize} onDoubleClick={nav.reset}>Resize</button></div>;
}

const width = () => screen.getByTestId('shell').style.getPropertyValue('--left-nav-width');
// jsdom's PointerEvent drops clientX, so the pointer is a MouseEvent.
const pointer = (target: EventTarget, type: string, clientX: number) => act(() => { target.dispatchEvent(new MouseEvent(type, { clientX, bubbles: true })); });
function drag(from: number, to: number) {
	pointer(screen.getByRole('button'), 'pointerdown', from);
	pointer(window, 'pointermove', to);
	pointer(window, 'pointerup', to);
}

describe('useLeftNavWidth', () => {
	it('starts with the usual width, follows a drag and keeps the result in this browser', () => {
		render(<Shell />);
		expect(width()).toBe(`${leftNavWidths.initial}px`);
		drag(272, 372);
		expect(width()).toBe('372px');
		expect(localStorage.getItem('kodeStream.leftNavWidth')).toBe('372');
		cleanup();
		render(<Shell />);
		expect(width()).toBe('372px');
	});

	it('stops at its narrowest and its widest, and a double click gives the usual width back', () => {
		render(<Shell />);
		drag(272, 2000);
		expect(width()).toBe(`${leftNavWidths.max}px`);
		drag(520, 180);
		expect(width()).toBe(`${leftNavWidths.min}px`);
		fireEvent.doubleClick(screen.getByRole('button'));
		expect(width()).toBe(`${leftNavWidths.initial}px`);
	});

	it('folds when it is dragged all the way in, keeps its width, and opens when it is dragged out', () => {
		render(<Shell />);
		drag(272, 372);
		drag(372, 0);
		expect(screen.getByTestId('shell').dataset.collapsed).toBe('true');
		expect(localStorage.getItem('kodeStream.leftNavWidth')).toBe('372');
		drag(72, 110);
		expect(screen.getByTestId('shell').dataset.collapsed).toBe('true');
		drag(72, 300);
		expect(screen.getByTestId('shell').dataset.collapsed).toBe('false');
		expect(width()).toBe('300px');
	});

	it('takes the usual width when what this browser kept is no width', () => {
		localStorage.setItem('kodeStream.leftNavWidth', 'wide');
		render(<Shell />);
		expect(width()).toBe(`${leftNavWidths.initial}px`);
	});
});
