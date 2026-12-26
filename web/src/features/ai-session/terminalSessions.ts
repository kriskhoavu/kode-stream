import { useSyncExternalStore } from 'react';
import type { EmbeddedAISessionResult, EmbeddedAISessionState, SafeSessionRecord } from '../../lib/types';
import { api } from '../../shared/api';
import { readPreference, writePreference } from '../../shared/preferences/store';
import { drawnMode, fitShape, isNarrow, readShape, saveShape, type WindowMode, type WindowShape } from './sessionWindowShape';

export const embeddedSessionStartedEvent = 'kode-stream:embedded-session-started';
export const embeddedSessionEndedEvent = 'kode-stream:embedded-session-ended';
/** A chat of a card started or ended a turn, so its session record changed. */
export const cardChatsMovedEvent = 'kode-stream:card-chats-moved';

export function notifyEmbeddedSessionEnded(sessionId: string) {
	window.dispatchEvent(new CustomEvent<{ sessionId: string }>(embeddedSessionEndedEvent, { detail: { sessionId } }));
}

export interface WindowSession {
	record: SafeSessionRecord;
	/** The session with its grant, once the window may connect its terminal. */
	result?: EmbeddedAISessionResult;
	error?: string;
	/** What the agent does now, in the words of its terminal's title. */
	activity?: string;
}

interface SessionWindowState {
	/** The terminals. */
	sessions: WindowSession[];
	/** The chats, by the chat's id. Their tabs follow the terminals. */
	chats: string[];
	/** The chats that the panes of the Chat page show. A pane is a chat's one place, so the window leaves them out. */
	pageChats: string[];
	/** The terminals that a Canvas node shows, by their record's id. The node is their one place, so the window holds none of them. */
	inNodes: string[];
	/** The tab in front, by its session record's id. */
	activeId: string;
	/** Counts the times a session was shown, while the window still has to pulse for the last one. */
	pulse: number;
	shape: WindowShape;
}

// The one list of the sessions the window holds. Kode Stream cancels an embedded process shortly after its last viewer
// leaves, and the window is that viewer on every page. A chat needs no viewer: the window only shows it.
let state: SessionWindowState = { sessions: [], chats: [], pageChats: [], inNodes: [], activeId: '', pulse: 0, shape: readShape() };
let shown = 0;
const listeners = new Set<() => void>();

const heldKey = 'sessionWindow.sessions';

function update(next: Partial<SessionWindowState>) {
	state = { ...state, ...next };
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => { listeners.delete(listener); };
}

export function useSessionWindow(): SessionWindowState {
	return useWindowFact((window) => window);
}

/** Reads one fact of the window. The component is drawn again when that fact changes, not with each step of a drag. */
function useWindowFact<Fact>(read: (window: SessionWindowState) => Fact): Fact {
	return useSyncExternalStore(subscribe, () => read(state));
}

function patch(id: string, change: Partial<WindowSession>) {
	if (!heldSession(id)) return;
	update({ sessions: state.sessions.map((session) => session.record.id === id ? { ...session, ...change } : session) });
}

function heldSession(id: string): WindowSession | undefined {
	return state.sessions.find((session) => session.record.id === id);
}

/** The id of a chat's session record, and of its tab. */
export function chatRecordId(chatId: string): string {
	return `chat-${chatId}`;
}

/** The chat that a session record stands for, or nothing for a terminal's record. */
export function chatIdOf({ id, intent }: Pick<SafeSessionRecord, 'id' | 'intent'>): string | undefined {
	return intent === 'chat' && id.startsWith('chat-') ? id.slice('chat-'.length) : undefined;
}

/** The ids of the tabs that the window shows, in their order. */
function shownTabs({ sessions, chats, pageChats }: SessionWindowState): string[] {
	return [...sessions.map(({ record }) => record.id), ...chats.filter((chatId) => !pageChats.includes(chatId)).map(chatRecordId)];
}

/** The tab in front, or nothing while the window has no tab to show. */
export function frontTab(window: SessionWindowState): string | undefined {
	const tabs = shownTabs(window);
	return tabs.includes(window.activeId) ? window.activeId : tabs[0];
}

let openChatPage: ((chatId: string) => void) | undefined;

/** Tells the store which chats the panes of the Chat page show, and how to open a chat there. */
export function setChatPlace(pageChats: string[], open?: (chatId: string) => void) {
	openChatPage = open;
	if (state.pageChats.join() !== pageChats.join()) update({ pageChats });
}

/** Shows a chat in the window as `showSessionWindow` shows a terminal. A narrow screen has no room for it, so the Chat page opens. A chat that a pane shows gets the focus there. */
export function showChatWindow(chatId: string, pulse = true) {
	if ((isNarrow() || state.pageChats.includes(chatId)) && openChatPage) { openChatPage(chatId); return; }
	update({ chats: state.chats.includes(chatId) ? state.chats : [...state.chats, chatId] });
	bringForward(chatRecordId(chatId), pulse);
}

/** Closes the view of a chat. The chat goes on. */
export function closeWindowChat(chatId: string) {
	if (!state.chats.includes(chatId)) return;
	update({ chats: state.chats.filter((held) => held !== chatId) });
	saveHeld();
}

function hold(session: WindowSession, pulse: boolean) {
	const id = session.record.id;
	if (state.inNodes.includes(id)) return;
	if (!heldSession(id)) update({ sessions: [...state.sessions, session] });
	bringForward(id, pulse);
}

function bringForward(id: string, pulse: boolean) {
	const { shape } = state;
	update({ activeId: id, pulse: pulse ? ++shown : state.pulse });
	saveHeld();
	if (shape.mode === 'minimized') setWindowMode(shape.expandedMode);
}

/** Shows a live session in the window: adds it if it is absent, puts its tab in front and marks the window for one pulse. The record of a chat shows the chat, also between its turns. */
export function showSessionWindow(record: SafeSessionRecord) {
	const chatId = chatIdOf(record);
	if (chatId !== undefined) { showChatWindow(chatId); return; }
	const held = heldSession(record.id);
	hold({ record }, true);
	if (heldSession(record.id) && (!held || held.error)) void connectSession(record.id);
}

/** Says that a Canvas node shows a terminal, so the window lets its tab go. The process goes on: the node is its viewer. Returns how the node stops showing it. */
export function showInNode(id: string): () => void {
	update({ inNodes: [...state.inNodes, id], sessions: state.sessions.filter(({ record }) => record.id !== id) });
	saveHeld();
	return () => {
		const at = state.inNodes.indexOf(id);
		update({ inNodes: state.inNodes.filter((_, index) => index !== at) });
	};
}

/** Takes over a live session whose own view leaves the page. A session the window holds stays as it is. */
export function keepSessionInWindow(record: SafeSessionRecord) {
	if (heldSession(record.id)) return;
	hold({ record }, false);
	void connectSession(record.id);
}

/** Opens a session that has just started. Its result carries a grant, so the window connects at once. */
export function openEmbeddedSession(result: EmbeddedAISessionResult) {
	hold({ record: result.record ?? recordOf(result), result }, false);
	window.dispatchEvent(new CustomEvent<EmbeddedAISessionResult>(embeddedSessionStartedEvent, { detail: result }));
}

/** Shows a live terminal of which only the id is known. */
export async function showLiveTerminal(id: string): Promise<void> {
	const held = heldSession(id);
	if (held) { showSessionWindow(held.record); return; }
	const [session, grant] = await Promise.all([api.embeddedAISession(id), api.embeddedAISessionGrant(id)]);
	openEmbeddedSession({ session, grant });
}

/** Connects a held session with a fresh grant. */
export async function connectSession(id: string): Promise<void> {
	patch(id, { error: undefined });
	try {
		const [session, grant] = await Promise.all([api.embeddedAISession(id), api.embeddedAISessionGrant(id)]);
		const held = heldSession(id);
		if (held) patch(id, { result: { session, grant, record: held.record } });
	} catch {
		patch(id, { error: 'The live process could not be reattached.' });
	}
}

export function selectWindowSession(id: string) {
	update({ activeId: id });
	saveHeld();
}

export function closeWindowSession(id: string) {
	const sessions = state.sessions.filter((session) => session.record.id !== id);
	update({ sessions });
	saveHeld();
}

/** Keeps the title an agent gives its terminal, without the spinner some agents draw in front of it. */
export function setSessionActivity(id: string, title: string) {
	const activity = title.replace(/^[^\p{L}\p{N}]+/u, '').trim() || undefined;
	if (heldSession(id)?.activity !== activity) patch(id, { activity });
}

export function setSessionState(id: string, next: EmbeddedAISessionState, exitCode?: number) {
	const held = heldSession(id);
	if (!held || held.record.state === next) return;
	patch(id, { record: { ...held.record, state: next, exitCode, live: next === 'starting' || next === 'running' } });
	saveHeld();
}

export function endWindowPulse() {
	if (state.pulse) update({ pulse: 0 });
}

/** Changes the window's shape. A drag saves it once, when it ends. */
export function setWindowShape(change: Partial<WindowShape>, save = true) {
	update({ shape: fitShape({ ...state.shape, ...change }) });
	if (save) saveShape(state.shape);
}

export function setWindowMode(mode: WindowMode) {
	setWindowShape(mode === 'floating' || mode === 'side_panel' ? { mode, expandedMode: mode } : { mode });
}

/** Saves the shape a drag ended on. */
export function saveWindowShape() {
	saveShape(state.shape);
}

/** Keeps the window inside a viewport that changed. Only the person changes the saved shape. */
export function fitSessionWindow() {
	setWindowShape({}, false);
}

/**
 * Brings the window back after a reload: its saved shape, and the chats and live sessions this browser tab held. The
 * server keeps a session's process for a few seconds without a viewer.
 */
export function restoreSessionWindow() {
	const saved = readPreference(heldKey, parseHeld, { records: [], chats: [], activeId: '' }, tabStorage());
	const restored = saved.records.filter((record) => !heldSession(record.id) && !state.inNodes.includes(record.id));
	const sessions = [...state.sessions, ...restored.map((record) => ({ record }))];
	const chats = [...new Set([...state.chats, ...saved.chats])];
	update({ shape: readShape(), sessions, chats, activeId: state.activeId || saved.activeId });
	for (const { id } of restored) {
		void connectSession(id).then(() => {
			const held = heldSession(id);
			const ended = held?.result && held.result.session.state !== 'starting' && held.result.session.state !== 'running';
			if (held?.error || ended) closeWindowSession(id);
		});
	}
}

/** Where a session's window is, for the row that points to it. */
export type SessionPlace = 'window' | 'docked' | 'minimized' | 'node' | 'none';
export const sessionPlaces: Record<SessionPlace, string> = { window: 'In its window', docked: 'Docked on the right', minimized: 'Minimized', node: 'In its Canvas node', none: 'No window open' };

export function useSessionPlace(id: string): { place: SessionPlace; activity?: string } {
	const place = useWindowFact((window) => placeIn(window, id));
	const activity = useWindowFact(() => heldSession(id)?.activity);
	return { place, activity };
}

function placeIn(window: SessionWindowState, id: string): SessionPlace {
	if (window.inNodes.includes(id)) return 'node';
	if (!shownTabs(window).includes(id)) return 'none';
	const mode = drawnMode(window.shape);
	return mode === 'minimized' ? 'minimized' : mode === 'side_panel' ? 'docked' : 'window';
}

/** The width the docked window takes at the right of the page, else 0. The card's drawer stands beside it. */
export function useDockedWindowWidth(): number {
	return useWindowFact((window) => (frontTab(window) && drawnMode(window.shape) === 'side_panel' ? window.shape.sideWidth : 0));
}

function recordOf({ session }: EmbeddedAISessionResult): SafeSessionRecord {
	return { id: session.id, workspaceId: session.workspaceId, provider: session.provider, intent: session.intent, requestedBranch: '', state: session.state, startedAt: session.startedAt, lastKnownAt: session.startedAt, live: true };
}

// The held sessions belong to one browser tab, so they live as long as it does.
function tabStorage(): Storage | undefined {
	try {
		return globalThis.sessionStorage;
	} catch {
		return undefined;
	}
}

function saveHeld() {
	writePreference(heldKey, { records: state.sessions.map(({ record }) => record).filter((record) => record.live), chats: state.chats, activeId: state.activeId }, tabStorage());
}

function parseHeld(value: unknown): { records: SafeSessionRecord[]; chats: string[]; activeId: string } | undefined {
	const { records, chats, activeId } = (value ?? {}) as { records?: unknown; chats?: unknown; activeId?: unknown };
	if (!Array.isArray(records)) return undefined;
	return { records: records.filter((record): record is SafeSessionRecord => typeof record?.id === 'string'), chats: Array.isArray(chats) ? chats.filter((chatId): chatId is string => typeof chatId === 'string') : [], activeId: typeof activeId === 'string' ? activeId : '' };
}
