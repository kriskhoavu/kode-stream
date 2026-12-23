import { act, cleanup, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { panelUnderDrag, usePanelResize, type PanelSize } from './usePanelResize';

afterEach(cleanup);

const size: PanelSize = { min: 200, max: 500, collapsed: 40 };

function Panel({ edge }: { edge: 'left' | 'right' }) {
	const [collapsed, setCollapsed] = useState(false);
	const [width, setWidth] = useState(300);
	const [live, setLive] = useState(300);
	const resize = usePanelResize();
	return <aside data-testid="panel" data-collapsed={collapsed} data-width={width} data-live={live}>
		<button type="button" onPointerDown={(event) => resize(event, { size, width, collapsed, edge, onWidth: setLive, onCollapsed: (next, opens) => { setCollapsed(next); setWidth(opens); setLive(opens); }, onEnd: (shape) => setWidth(shape.width) })}>Resize</button>
	</aside>;
}

// jsdom's PointerEvent drops clientX, so the pointer is a MouseEvent.
const pointer = (target: EventTarget, type: string, clientX: number) => act(() => { target.dispatchEvent(new MouseEvent(type, { clientX, bubbles: true })); });
const panel = () => screen.getByTestId('panel').dataset;

describe('panelUnderDrag', () => {
	it('holds the width inside the bounds, and collapses past the half before the collapsed width', () => {
		expect(panelUnderDrag(320.4, size, 300)).toEqual({ collapsed: false, width: 320 });
		expect(panelUnderDrag(900, size, 300)).toEqual({ collapsed: false, width: 500 });
		expect(panelUnderDrag(120, size, 300)).toEqual({ collapsed: false, width: 200 });
		expect(panelUnderDrag(119, size, 300)).toEqual({ collapsed: true, width: 300 });
	});
});

describe('usePanelResize', () => {
	it('collapses a panel that is dragged all the way in, and opens it again in the same drag', () => {
		render(<Panel edge="right" />);
		pointer(screen.getByRole('button'), 'pointerdown', 300);
		pointer(window, 'pointermove', 250);
		expect(panel()).toMatchObject({ collapsed: 'false', live: '250' });
		pointer(window, 'pointermove', 60);
		expect(panel()).toMatchObject({ collapsed: 'true', width: '250' });
		pointer(window, 'pointermove', 150);
		expect(panel()).toMatchObject({ collapsed: 'false', live: '200' });
		pointer(window, 'pointermove', 60);
		pointer(window, 'pointerup', 60);
		expect(panel()).toMatchObject({ collapsed: 'true', width: '200' });
	});

	it('opens a collapsed panel that is dragged out, from the edge the handle is on', () => {
		render(<Panel edge="left" />);
		pointer(screen.getByRole('button'), 'pointerdown', 700);
		pointer(window, 'pointermove', 1000);
		pointer(window, 'pointerup', 1000);
		expect(panel()).toMatchObject({ collapsed: 'true', width: '300' });
		pointer(screen.getByRole('button'), 'pointerdown', 960);
		pointer(window, 'pointermove', 900);
		expect(panel().collapsed).toBe('true');
		pointer(window, 'pointermove', 700);
		pointer(window, 'pointerup', 700);
		expect(panel()).toMatchObject({ collapsed: 'false', width: '300' });
	});
});
