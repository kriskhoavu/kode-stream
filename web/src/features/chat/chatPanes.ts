import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { chatRoute, maxPanes, newChatKey, type Route } from '../../app/router';
import { chatStreamWidths } from './useChatStreamWidth';

export const noRoomForPane = 'No room for another pane. Close one first.';

/** What a click on a conversation changes. `at` counts the panes from 0. */
export type PaneChange = { kind: 'focus' | 'replace' | 'add'; at: number } | { kind: 'full' };

/** A page with room for one pane has no beside: no row offers it, and a click that asks for it opens as a click does. */
export function offersBeside(fit: number): boolean { return fit > 1; }

/** Open puts a conversation in the pane in focus, and Open beside adds a pane. One that has a pane only gets the focus. */
export function paneChange({ keys, focus, fit }: { keys: string[]; focus: number; /** How many panes there is room for. */ fit: number }, key: string, beside: boolean): PaneChange {
	const at = keys.indexOf(key);
	if (at >= 0) return { kind: 'focus', at };
	if (keys.length === 0) return { kind: 'add', at: 0 };
	if (!beside || !offersBeside(fit)) return { kind: 'replace', at: focus };
	return keys.length >= fit ? { kind: 'full' } : { kind: 'add', at: keys.length };
}

/** How many panes stand side by side in this width: one at least, three at most. */
export function panesThatFit(width: number): number {
	return Math.max(1, Math.min(maxPanes, Math.floor(width / chatStreamWidths.conversation)));
}

/** The first pane to draw when only `fit` of them have room. The pane in focus is drawn, and no other one moves without need. */
export function firstDrawn(was: number, { count, focus, fit }: { count: number; focus: number; fit: number }): number {
	const first = Math.max(0, Math.min(was, count - fit));
	return focus < first ? focus : focus >= first + fit ? focus - fit + 1 : first;
}

export interface OpenOptions {
	/** Adds a pane at the right. */
	beside?: boolean;
	/** Shows the run of the chat's request too. */
	run?: boolean;
}

/** A pane that a command gave the focus. The keyboard follows it. A click in a pane is no request, because the person is there. */
export interface PaneRequest { key: string; id: number; /** The composer takes the keyboard, also where that opens an on-screen keyboard. */ compose?: boolean; run?: boolean }

export interface ChatPanes {
	/** The key of each pane, left to right. Another page has the panes that the Chat page had last, and none before that. */
	keys: string[];
	/** The place of the pane in focus. */
	focus: number;
	/** How many panes there is room for. */
	fit: number;
	/** The Chat page is on the screen. */
	onPage: boolean;
	request?: PaneRequest;
	/** Open, or Open beside. False when there is no room for another pane. */
	open: (key: string, options?: OpenOptions) => boolean;
	/** The person clicked or typed in this pane. */
	touch: (key: string) => void;
	close: (key: string) => void;
	/** Closes the pane of a chat that was deleted. The last pane becomes a new chat. */
	drop: (key: string) => void;
	/** The new chat of a pane has an id. */
	created: (chatId: string) => void;
	/** A chat goes on from the session of a pane, in that pane. */
	continued: (sessionKey: string, chatId: string) => void;
}

/** The panes of the Chat page and the one in focus. The address holds the panes, and nothing but this holds the focus. */
export function useChatPanes({ route, navigate, replace, pageId }: { route: Route; navigate: (route: Route) => void; replace: (route: Route) => void; /** The element that the page fills. */ pageId: string }): ChatPanes {
	const onPage = route.name === 'chat';
	const last = useRef<string[]>([]);
	if (route.name === 'chat') last.current = route.panes;
	const keys = last.current;
	const [held, setHeld] = useState<{ key?: string; at: number; request?: PaneRequest }>({ at: 0 });
	const fit = useFit(pageId);
	const found = held.key === undefined ? -1 : keys.indexOf(held.key);
	// Back and Forward can take the pane in focus away. The one at its place has the focus then.
	const focus = found >= 0 ? found : Math.max(0, Math.min(held.at, keys.length - 1));

	// An answer of the server can come after the panes have changed, so each action reads them as they are now.
	const now = useRef({ keys, focus, fit, onPage });
	now.current = { keys, focus, fit, onPage };
	const requests = useRef(0);
	const give = useCallback((key: string, at: number, request?: Omit<PaneRequest, 'key' | 'id'>) => setHeld({ key, at, request: { ...request, key, id: ++requests.current } }), []);

	const open = useCallback((key: string, { beside = false, run }: OpenOptions = {}) => {
		const { keys: panes, onPage: there } = now.current;
		const change = paneChange(now.current, key, beside);
		if (change.kind === 'full') return false;
		const next = change.kind === 'focus' ? panes : change.kind === 'add' ? [...panes, key] : panes.map((held, at) => (at === change.at ? key : held));
		give(key, change.at, { run });
		if (change.kind !== 'focus' || !there) navigate(chatRoute(...next));
		return true;
	}, [give, navigate]);
	const touch = useCallback((key: string) => {
		const at = now.current.keys.indexOf(key);
		if (at >= 0) setHeld((current) => (current.key === key && !current.request ? current : { key, at }));
	}, []);
	const leave = useCallback((key: string, go: (route: Route) => void) => {
		const { keys: panes, focus: at, onPage: there } = now.current;
		const gone = panes.indexOf(key);
		if (gone < 0) return;
		const rest = panes.filter((held) => held !== key);
		if (rest.length === 0) rest.push(newChatKey);
		const next = Math.min(gone < at ? at - 1 : at, rest.length - 1);
		last.current = rest;
		give(rest[next], next);
		if (there) go(chatRoute(...rest));
	}, [give]);
	const close = useCallback((key: string) => leave(key, navigate), [leave, navigate]);
	const drop = useCallback((key: string) => leave(key, replace), [leave, replace]);
	const change = useCallback((from: string, to: string, go: (route: Route) => void, compose?: boolean) => {
		const { keys: panes, focus: at, onPage: there } = now.current;
		const place = panes.indexOf(from);
		if (place < 0) return;
		const next = panes.map((held) => (held === from ? to : held));
		// Another page is on the screen: the panes it comes back to hold the change, and the address stays.
		if (!there) last.current = next;
		if (place === at) give(to, at, { compose });
		else if (!there) setHeld((current) => ({ ...current }));
		if (there) go(chatRoute(...next));
	}, [give]);
	const created = useCallback((chatId: string) => change(newChatKey, chatId, replace), [change, replace]);
	const continued = useCallback((sessionKey: string, chatId: string) => change(sessionKey, chatId, navigate, true), [change, navigate]);

	const { request } = held;
	return useMemo(() => ({ keys, focus, fit, onPage, request, open, touch, close, drop, created, continued }), [keys, focus, fit, onPage, request, open, touch, close, drop, created, continued]);
}

/** How many panes the page has room for. The left nav and a docked window change it too, so the page itself is measured. */
function useFit(pageId: string): number {
	const [fit, setFit] = useState(maxPanes);
	useLayoutEffect(() => {
		const page = document.getElementById(pageId);
		if (!page || typeof ResizeObserver !== 'function') return;
		const measure = () => { if (page.clientWidth > 0) setFit(panesThatFit(page.clientWidth)); };
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(page);
		return () => observer.disconnect();
	}, [pageId]);
	return fit;
}

interface Pointed { key: string; /** The pointer is on the split icon. */ icon: boolean; /** ⌘ or Ctrl is down. */ modified: boolean }

// The row under the pointer. The page draws what a click on it changes, so it stands outside both.
let pointed: Pointed | undefined;
const listeners = new Set<() => void>();
const point = (next: Pointed | undefined) => { pointed = next; for (const listener of listeners) listener(); };
const onKey = (event: KeyboardEvent) => { if (pointed && pointed.modified !== wantsBeside(event)) point({ ...pointed, modified: wantsBeside(event) }); };
const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => { listeners.delete(listener); };
};

export function wantsBeside(event: { metaKey: boolean; ctrlKey: boolean }): boolean {
	return event.metaKey || event.ctrlKey;
}

/** What a click changes now, while the pointer is on a row. Nothing for the pane that has the focus already. */
export function usePanePreview(panes: Pick<ChatPanes, 'keys' | 'focus' | 'fit'>): PaneChange | undefined {
	const at = useSyncExternalStore(subscribe, () => pointed);
	if (!at) return undefined;
	const change = paneChange(panes, at.key, at.icon || at.modified);
	return change.kind === 'focus' && change.at === panes.focus ? undefined : change;
}

/** Says that the pointer is on the row of a conversation. A finger has no place before it touches. */
export function usePointedRow(key: string) {
	const leave = useCallback(() => {
		if (pointed?.key !== key) return;
		window.removeEventListener('keydown', onKey);
		window.removeEventListener('keyup', onKey);
		point(undefined);
	}, [key]);
	// A row that goes away under the pointer sends no event.
	useEffect(() => leave, [leave]);
	return useMemo(() => {
		const enter = (icon: boolean) => (event: { pointerType: string; metaKey: boolean; ctrlKey: boolean }) => {
			if (event.pointerType === 'touch') return;
			window.addEventListener('keydown', onKey);
			window.addEventListener('keyup', onKey);
			point({ key, icon, modified: wantsBeside(event) });
		};
		return { row: { onPointerEnter: enter(false), onPointerLeave: leave }, icon: { onPointerEnter: enter(true), onPointerLeave: enter(false) } };
	}, [key, leave]);
}
