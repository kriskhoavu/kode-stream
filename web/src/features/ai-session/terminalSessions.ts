import { useSyncExternalStore } from 'react';
import type { EmbeddedAISessionResult, EmbeddedAISessionState, SafeSessionRecord } from '../../lib/types';
import { api } from '../../shared/api';
import { readPreference, writePreference } from '../../shared/preferences/store';
import { drawnMode, fitShape, readShape, saveShape, type WindowMode, type WindowShape } from './sessionWindowShape';

export const embeddedSessionStartedEvent = 'kode-stream:embedded-session-started';
export const embeddedSessionEndedEvent = 'kode-stream:embedded-session-ended';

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
	sessions: WindowSession[];
	activeId: string;
	/** Counts the times a session was shown, while the window still has to pulse for the last one. */
	pulse: number;
	shape: WindowShape;
}

// The one list of the sessions the window holds. Kode Stream cancels an embedded process shortly after its last viewer
// leaves, and the window is that viewer on every page.
let state: SessionWindowState = { sessions: [], activeId: '', pulse: 0, shape: readShape() };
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
	return useSyncExternalStore(subscribe, () => state);
}

function patch(id: string, change: Partial<WindowSession>) {
	if (!heldSession(id)) return;
	update({ sessions: state.sessions.map((session) => session.record.id === id ? { ...session, ...change } : session) });
}

function heldSession(id: string): WindowSession | undefined {
	return state.sessions.find((session) => session.record.id === id);
}

function hold(session: WindowSession, pulse: boolean) {
	const { shape } = state;
	const id = session.record.id;
	update({
		sessions: heldSession(id) ? state.sessions : [...state.sessions, session],
		activeId: id,
		pulse: pulse ? ++shown : state.pulse
	});
	saveHeld();
	if (shape.mode === 'minimized') setWindowMode(shape.expandedMode);
}

/** Shows a live session in the window: adds it if it is absent, puts its tab in front and marks the window for one pulse. */
export function showSessionWindow(record: SafeSessionRecord) {
	const held = heldSession(record.id);
	hold({ record }, true);
	if (!held || held.error) void connectSession(record.id);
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
	update({ sessions, activeId: state.activeId === id ? sessions[0]?.record.id ?? '' : state.activeId });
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
 * Brings the window back after a reload: its saved shape, and the live sessions this browser tab held. The server keeps
 * their processes for a few seconds without a viewer.
 */
export function restoreSessionWindow() {
	const saved = readPreference(heldKey, parseHeld, { records: [], activeId: '' }, tabStorage());
	const restored = saved.records.filter((record) => !heldSession(record.id));
	const sessions = [...state.sessions, ...restored.map((record) => ({ record }))];
	const active = [state.activeId, saved.activeId].find((id) => sessions.some(({ record }) => record.id === id));
	update({ shape: readShape(), sessions, activeId: active ?? sessions[0]?.record.id ?? '' });
	for (const { id } of restored) {
		void connectSession(id).then(() => {
			const held = heldSession(id);
			const ended = held?.result && held.result.session.state !== 'starting' && held.result.session.state !== 'running';
			if (held?.error || ended) closeWindowSession(id);
		});
	}
}

/** Where a session's window is, for the row that points to it. */
export type SessionPlace = 'window' | 'docked' | 'minimized' | 'none';

export function useSessionPlace(id: string): { place: SessionPlace; activity?: string } {
	const { sessions, shape } = useSessionWindow();
	const held = sessions.find(({ record }) => record.id === id);
	if (!held) return { place: 'none' };
	const mode = drawnMode(shape);
	return { place: mode === 'minimized' ? 'minimized' : mode === 'side_panel' ? 'docked' : 'window', activity: held.activity };
}

/** The width the docked window takes at the right of the page, else 0. The card's drawer stands beside it. */
export function useDockedWindowWidth(): number {
	const { sessions, shape } = useSessionWindow();
	return sessions.length > 0 && drawnMode(shape) === 'side_panel' ? shape.sideWidth : 0;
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
	writePreference(heldKey, { records: state.sessions.map(({ record }) => record).filter((record) => record.live), activeId: state.activeId }, tabStorage());
}

function parseHeld(value: unknown): { records: SafeSessionRecord[]; activeId: string } | undefined {
	const { records, activeId } = (value ?? {}) as { records?: unknown; activeId?: unknown };
	if (!Array.isArray(records)) return undefined;
	return { records: records.filter((record): record is SafeSessionRecord => typeof record?.id === 'string'), activeId: typeof activeId === 'string' ? activeId : '' };
}
