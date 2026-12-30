import { act, cleanup, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Route } from '../../app/router';
import { firstDrawn, paneChange, panesThatFit, useChatPanes, usePanePreview, usePointedRow } from './chatPanes';

let width = 1500;
let measure = () => undefined as void;

beforeEach(() => {
	width = 1500;
	document.body.innerHTML = '<main id="page"></main>';
	Object.defineProperty(document.getElementById('page'), 'clientWidth', { get: () => width });
	vi.stubGlobal('ResizeObserver', class { constructor(changed: () => void) { measure = changed; } observe() { /* a test calls measure */ } disconnect() { /* nothing to stop */ } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** The panes with an address that they move, as the application has it. */
function panes(start: Route = { name: 'chat', panes: ['a'] }) {
	const visited: Route[] = [];
	const replaced: Route[] = [];
	const { result } = renderHook(() => {
		const [route, setRoute] = useState(start);
		const navigate = useState(() => (next: Route) => { visited.push(next); setRoute(next); })[0];
		const replace = useState(() => (next: Route) => { replaced.push(next); setRoute(next); })[0];
		return { panes: useChatPanes({ route, navigate, replace, pageId: 'page' }), go: setRoute };
	});
	const now = () => result.current.panes;
	return { now, visited, replaced, go: (route: Route) => act(() => result.current.go(route)), do: (action: (panes: ReturnType<typeof now>) => unknown) => { let answer: unknown; act(() => { answer = action(now()); }); return answer; } };
}

describe('paneChange', () => {
	const at = (keys: string[], focus = 0, fit = 3) => ({ keys, focus, fit });

	it('opens in the pane in focus, beside at the right, and never a conversation twice', () => {
		expect(paneChange(at(['a', 'b'], 1), 'c', false)).toEqual({ kind: 'replace', at: 1 });
		expect(paneChange(at(['a', 'b'], 1), 'c', true)).toEqual({ kind: 'add', at: 2 });
		expect(paneChange(at(['a', 'b'], 1), 'a', false)).toEqual({ kind: 'focus', at: 0 });
		expect(paneChange(at(['a', 'b'], 1), 'a', true)).toEqual({ kind: 'focus', at: 0 });
		expect(paneChange(at([]), 'a', false)).toEqual({ kind: 'add', at: 0 });
	});

	it('opens in the pane in focus when the page has room for one pane, also when the click asks for beside', () => {
		expect(paneChange(at(['a'], 0, 1), 'd', true)).toEqual({ kind: 'replace', at: 0 });
		expect(paneChange(at(['a', 'b'], 1, 1), 'd', true)).toEqual({ kind: 'replace', at: 1 });
		expect(paneChange(at(['a', 'b'], 1, 1), 'a', true)).toEqual({ kind: 'focus', at: 0 });
	});

	it('has no room beside when the page is full, and still opens in the pane in focus', () => {
		expect(paneChange(at(['a', 'b', 'c']), 'd', true)).toEqual({ kind: 'full' });
		expect(paneChange(at(['a', 'b'], 0, 2), 'd', true)).toEqual({ kind: 'full' });
		expect(paneChange(at(['a', 'b', 'c'], 2), 'd', false)).toEqual({ kind: 'replace', at: 2 });
	});
});

describe('the room for panes', () => {
	it('is one pane for each 380 px, one at least and three at most', () => {
		expect([200, 759, 760, 1139, 1140, 4000].map(panesThatFit)).toEqual([1, 1, 2, 2, 3, 3]);
	});

	it('draws the pane in focus, and moves the others only when it must', () => {
		expect(firstDrawn(0, { count: 3, focus: 2, fit: 2 })).toBe(1);
		expect(firstDrawn(1, { count: 3, focus: 1, fit: 2 })).toBe(1);
		expect(firstDrawn(1, { count: 3, focus: 0, fit: 2 })).toBe(0);
		expect(firstDrawn(2, { count: 2, focus: 1, fit: 3 })).toBe(0);
	});
});

describe('useChatPanes', () => {
	it('adds panes to the address until there is no room, and gives each new one the focus', () => {
		const page = panes();
		expect(page.do((now) => now.open('claude:s', { beside: true }))).toBe(true);
		expect(page.do((now) => now.open('new', { beside: true }))).toBe(true);
		expect(page.visited).toEqual([{ name: 'chat', panes: ['a', 'claude:s'] }, { name: 'chat', panes: ['a', 'claude:s', 'new'] }]);
		expect(page.now().focus).toBe(2);
		expect(page.do((now) => now.open('d', { beside: true }))).toBe(false);
		expect(page.visited).toHaveLength(2);
	});

	it('replaces the pane in focus, and only moves the focus for a conversation on the page', () => {
		const page = panes({ name: 'chat', panes: ['a', 'b'] });
		page.do((now) => now.touch('b'));
		page.do((now) => now.open('c'));
		expect(page.now()).toMatchObject({ keys: ['a', 'c'], focus: 1 });
		page.do((now) => now.open('a', { run: true }));
		expect(page.now()).toMatchObject({ focus: 0, request: { key: 'a', run: true } });
		expect(page.visited).toHaveLength(1);
	});

	it('closes a pane and keeps the focus where it is, or gives it to the neighbour', () => {
		const page = panes({ name: 'chat', panes: ['a', 'b', 'c'] });
		page.do((now) => now.touch('c'));
		page.do((now) => now.close('a'));
		expect(page.now()).toMatchObject({ keys: ['b', 'c'], focus: 1 });
		page.do((now) => now.close('c'));
		expect(page.now()).toMatchObject({ keys: ['b'], focus: 0 });
	});

	it('makes the last pane a new chat when its chat is deleted, without a step in the history', () => {
		const page = panes();
		page.do((now) => now.drop('a'));
		expect(page.now().keys).toEqual(['new']);
		expect(page.visited).toEqual([]);
		expect(page.replaced).toHaveLength(1);
	});

	it('gives the new chat its id in place, and a session its chat in the same pane', () => {
		const page = panes({ name: 'chat', panes: ['claude:s', 'new'] });
		page.do((now) => now.created('b'));
		expect(page.now()).toMatchObject({ keys: ['claude:s', 'b'], focus: 0, request: undefined });
		page.do((now) => now.continued('claude:s', 'c'));
		expect(page.now()).toMatchObject({ keys: ['c', 'b'], focus: 0, request: { key: 'c', compose: true } });
	});

	it('gives the new chat its id while another page is on the screen, and leaves the address', () => {
		const page = panes({ name: 'chat', panes: ['a', 'new'] });
		page.do((now) => now.touch('new'));
		page.go({ name: 'workstream' });
		page.do((now) => now.created('b'));
		expect(page.now()).toMatchObject({ keys: ['a', 'b'], focus: 1, onPage: false });
		expect(page.replaced).toEqual([]);
		page.do((now) => now.open('a'));
		expect(page.visited.at(-1)).toEqual({ name: 'chat', panes: ['a', 'b'] });
	});

	it('keeps the panes while another page is on the screen, and opens a row in them', () => {
		const page = panes({ name: 'chat', panes: ['a', 'b'] });
		page.go({ name: 'conversations' });
		expect(page.now()).toMatchObject({ keys: ['a', 'b'], onPage: false });
		page.do((now) => now.open('c', { beside: true }));
		expect(page.now()).toMatchObject({ keys: ['a', 'b', 'c'], focus: 2, onPage: true });
		page.go({ name: 'workstream' });
		page.do((now) => now.open('a'));
		expect(page.visited.at(-1)).toEqual({ name: 'chat', panes: ['a', 'b', 'c'] });
	});

	it('gives the focus to a pane of the address when Back takes the one in focus away', () => {
		const page = panes({ name: 'chat', panes: ['a', 'b', 'c'] });
		page.do((now) => now.touch('c'));
		page.go({ name: 'chat', panes: ['a', 'b'] });
		expect(page.now().focus).toBe(1);
	});

	it('measures the page again when its width changes', () => {
		const page = panes();
		expect(page.now().fit).toBe(3);
		width = 800;
		act(() => measure());
		expect(page.now().fit).toBe(2);
	});
});

describe('the preview of a click', () => {
	const mouse = { pointerType: 'mouse', metaKey: false, ctrlKey: false };
	function pointed(key: string, page = { keys: ['a', 'b'], focus: 0, fit: 3 }) {
		const { result } = renderHook(() => ({ row: usePointedRow(key), preview: usePanePreview(page) }));
		return { on: (part: 'row' | 'icon', event = mouse) => act(() => result.current.row[part].onPointerEnter(event)), off: () => act(() => result.current.row.row.onPointerLeave()), now: () => result.current.preview };
	}

	it('follows the row, its split icon and the key that opens beside', () => {
		const at = pointed('c');
		expect(at.now()).toBeUndefined();
		at.on('row');
		expect(at.now()).toEqual({ kind: 'replace', at: 0 });
		act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Meta', metaKey: true })); });
		expect(at.now()).toEqual({ kind: 'add', at: 2 });
		act(() => { window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Meta' })); });
		expect(at.now()).toEqual({ kind: 'replace', at: 0 });
		at.on('icon');
		expect(at.now()).toEqual({ kind: 'add', at: 2 });
		at.off();
		expect(at.now()).toBeUndefined();
	});

	it('names the pane that a conversation has, and nothing for the pane in focus or for a finger', () => {
		const other = pointed('b');
		other.on('row');
		expect(other.now()).toEqual({ kind: 'focus', at: 1 });
		other.off();
		const same = pointed('a');
		same.on('row');
		expect(same.now()).toBeUndefined();
		same.off();
		const finger = pointed('c');
		finger.on('row', { ...mouse, pointerType: 'touch' });
		expect(finger.now()).toBeUndefined();
	});
});
