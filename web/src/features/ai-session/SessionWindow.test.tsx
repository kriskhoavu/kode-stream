import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { SafeSessionRecord } from '../../lib/types';
import { api } from '../../shared/api';
import { SessionWindow } from './SessionWindow';
import { closeWindowSession, endWindowPulse, openEmbeddedSession, showSessionWindow } from './terminalSessions';

vi.mock('../../shared/api', () => ({ api: { embeddedAISession: vi.fn(), embeddedAISessionGrant: vi.fn(), ingestVerificationCheckpoint: vi.fn() } }));
vi.mock('../sessions/SessionChangesPanel', () => ({ SessionChangesPanel: ({ session }: { session: SafeSessionRecord }) => <div data-testid="changes">{session.id}</div> }));
vi.mock('./EmbeddedTerminal', () => ({
	TerminalHeader: ({ title, status }: { title: string; status: string }) => <header>{title} {status}</header>,
	EmbeddedTerminal: ({ title, subtitle, visible, mode, cover, onToggleMinimize, onToggleMaximize, onToggleDockMode, onClose, onStartMove }: { title: string; subtitle: string; visible: boolean; mode: string; cover?: ReactNode; onToggleMinimize: () => void; onToggleMaximize: () => void; onToggleDockMode: () => void; onClose: () => void; onStartMove: (x: number, y: number) => void }) => <section aria-label={title} data-mode={mode} hidden={!visible}><span>{subtitle}</span><button onClick={onToggleMinimize}>Minimize test terminal</button><button onClick={onToggleMaximize}>Maximize test terminal</button><button onClick={onToggleDockMode}>Toggle dock mode</button><button onClick={onClose}>Close test terminal</button><button onClick={() => onStartMove(100, 100)}>Move test terminal</button><div data-testid="terminal-output">Live terminal output</div>{cover}</section>
}));

const shapeKey = 'kodeStream.sessionWindow.shape';
const ids = ['one', 'two'];

function viewport(width: number, height = 900) {
	Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
	Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
}

function session(id: string, workspaceId: string, itemId: string) {
	return { session: { id, itemId, itemIdentifier: itemId, itemTitle: `Title ${itemId}`, workspaceId, provider: 'codex', intent: 'card_context' as const, state: 'running' as const, startedAt: '2026-07-03T00:00:00Z' }, grant: { sessionId: id, token: `token-${id}`, expiresAt: '2026-07-03T00:01:00Z' } };
}

function record(id: string): SafeSessionRecord {
	return { id, workspaceId: 'ws-1', provider: 'codex', intent: 'card_context', requestedBranch: 'main', state: 'running', startedAt: '2026-07-03T00:00:00Z', lastKnownAt: '', live: true };
}

function pointerEvent(type: string, clientX: number, clientY = 0) {
	const event = new Event(type, { bubbles: true }) as Event & { clientX: number; clientY: number };
	event.clientX = clientX;
	event.clientY = clientY;
	return event;
}

function sessionWindow() {
	return screen.getByRole('region', { name: 'Session window' });
}

describe('SessionWindow', () => {
	beforeEach(() => {
		viewport(1440);
		localStorage.clear();
		sessionStorage.clear();
		vi.mocked(api.embeddedAISession).mockImplementation(async (id) => session(id, 'ws-1', 'PM-043').session);
		vi.mocked(api.embeddedAISessionGrant).mockImplementation(async (id) => session(id, 'ws-1', 'PM-043').grant);
	});

	afterEach(() => {
		vi.useRealTimers();
		act(() => { for (const id of ids) closeWindowSession(id); endWindowPulse(); });
		cleanup();
	});

	it('holds a shown session once, beside started ones, with its tab in front', async () => {
		render(<SessionWindow workspaces={[]} />);
		act(() => { openEmbeddedSession(session('one', 'ws-1', 'PM-020')); });
		await act(async () => { showSessionWindow(record('two')); showSessionWindow(record('two')); });
		expect(screen.getAllByRole('button', { name: /Codex · PM-043/ })).toHaveLength(1);
		expect(screen.getByRole('button', { name: /Codex · PM-043/ })).toHaveAttribute('aria-current', 'true');
		expect(screen.getByRole('button', { name: /Codex · PM-020/ })).toBeInTheDocument();
		expect(screen.getAllByRole('region', { name: 'Codex terminal' }).find((region) => !region.hidden)).toHaveTextContent('PM-043');
		expect(api.embeddedAISessionGrant).toHaveBeenCalledTimes(1);
	});

	it('keeps and switches sessions from multiple workspaces', () => {
		render(<SessionWindow workspaces={[{ id: 'ws-1', name: 'Discovery', path: '/one', baselineBranch: 'main', sources: ['plans'], createdAt: '2026-07-03T00:00:00Z' }, { id: 'ws-2', name: 'Platform', path: '/two', baselineBranch: 'main', sources: ['plans'], createdAt: '2026-07-03T00:00:00Z' }]} />);
		act(() => { openEmbeddedSession(session('one', 'ws-1', 'PM-020')); openEmbeddedSession(session('two', 'ws-2', 'PM-021')); });
		expect(screen.getByRole('button', { name: /Codex · PM-020/ })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: /Codex · PM-021/ })).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: /Codex · PM-020/ }));
		expect(screen.getByRole('region', { name: 'Codex terminal' })).toBeVisible();
		expect(screen.getByRole('region', { name: 'Codex terminal' })).toHaveTextContent('Discovery · PM-020');
	});

	it('fully collapses to a corner chip and restores the connected terminal', () => {
		render(<SessionWindow workspaces={[]} />);
		act(() => { openEmbeddedSession(session('one', 'ws-1', 'item-1')); });
		fireEvent.click(screen.getByRole('button', { name: 'Minimize test terminal' }));
		const restore = screen.getByRole('button', { name: 'Restore the window, 1 open session' });
		expect(restore).toBeVisible();
		expect(screen.getByTestId('terminal-output')).not.toBeVisible();
		fireEvent.click(restore);
		expect(sessionWindow()).toHaveClass('embedded-terminal-shell-floating');
		expect(screen.getByTestId('terminal-output')).toBeVisible();
	});

	it('switches between floating and docked on the right without closing the session', () => {
		render(<SessionWindow workspaces={[]} />);
		act(() => { openEmbeddedSession(session('one', 'ws-1', 'item-1')); });
		fireEvent.click(screen.getByRole('button', { name: 'Toggle dock mode' }));
		expect(sessionWindow()).toHaveClass('embedded-terminal-shell-side_panel');
		expect(screen.getByTestId('terminal-output')).toBeVisible();
		fireEvent.click(screen.getByRole('button', { name: 'Toggle dock mode' }));
		expect(sessionWindow()).toHaveClass('embedded-terminal-shell-floating');
	});

	it('resizes the docked window from its left edge, and saves the width when the drag ends', () => {
		render(<SessionWindow workspaces={[]} />);
		act(() => { openEmbeddedSession(session('one', 'ws-1', 'item-1')); });
		fireEvent.click(screen.getByRole('button', { name: 'Toggle dock mode' }));
		expect(sessionWindow()).toHaveStyle({ width: '518px' });
		act(() => {
			screen.getByRole('button', { name: 'Resize the docked window' }).dispatchEvent(pointerEvent('pointerdown', 1000));
			window.dispatchEvent(pointerEvent('pointermove', 900));
			window.dispatchEvent(pointerEvent('pointerup', 900));
		});
		expect(sessionWindow()).toHaveStyle({ width: '618px' });
		expect(JSON.parse(localStorage.getItem(shapeKey) ?? 'null')).toMatchObject({ mode: 'side_panel', sideWidth: 618 });
	});

	it('falls back to maximized rendering when the viewport is too narrow for the window and the drawer', () => {
		viewport(640);
		render(<SessionWindow workspaces={[]} />);
		act(() => { openEmbeddedSession(session('one', 'ws-1', 'item-1')); });
		fireEvent.click(screen.getByRole('button', { name: 'Toggle dock mode' }));
		expect(sessionWindow()).toHaveClass('embedded-terminal-shell-maximized');
	});

	it('comes back with its mode, place and size after a reload', () => {
		const view = render(<SessionWindow workspaces={[]} />);
		act(() => { openEmbeddedSession(session('one', 'ws-1', 'item-1')); });
		act(() => {
			screen.getByRole('button', { name: 'Resize the window from the bottom right corner' }).dispatchEvent(pointerEvent('pointerdown', 1000, 800));
			window.dispatchEvent(pointerEvent('pointermove', 900, 750));
			window.dispatchEvent(pointerEvent('pointerup', 900, 750));
		});
		fireEvent.click(screen.getByRole('button', { name: 'Move test terminal' }));
		act(() => {
			window.dispatchEvent(pointerEvent('pointermove', 40, 50));
			window.dispatchEvent(pointerEvent('pointerup', 40, 50));
		});
		const { left, top, width, height } = sessionWindow().style;
		expect({ width, height }).toEqual({ width: '792px', height: '472px' });
		view.unmount();
		render(<SessionWindow workspaces={[]} />);
		expect(sessionWindow()).toHaveStyle({ left, top, width, height });
		expect(sessionWindow()).toHaveClass('embedded-terminal-shell-floating');
	});

	it('is kept inside the viewport when the saved place and width do not fit it', () => {
		localStorage.setItem(shapeKey, JSON.stringify({ mode: 'floating', expandedMode: 'side_panel', place: { x: 3000, y: -200, width: 2400, height: 2000 }, sideWidth: 2000 }));
		viewport(1000, 700);
		render(<SessionWindow workspaces={[]} />);
		act(() => { openEmbeddedSession(session('one', 'ws-1', 'item-1')); });
		expect(sessionWindow()).toHaveStyle({ left: '16px', top: '16px', width: '968px', height: '668px' });
		fireEvent.click(screen.getByRole('button', { name: 'Toggle dock mode' }));
		expect(sessionWindow()).toHaveStyle({ width: '516px' });
	});

	it('ignores a saved shape it cannot read', () => {
		localStorage.setItem(shapeKey, JSON.stringify({ mode: 'sideways', place: null }));
		render(<SessionWindow workspaces={[]} />);
		act(() => { openEmbeddedSession(session('one', 'ws-1', 'item-1')); });
		expect(sessionWindow()).toHaveClass('embedded-terminal-shell-floating');
	});

	it('restores a minimized window and pulses once when a session is shown again', () => {
		vi.useFakeTimers();
		render(<SessionWindow workspaces={[]} />);
		act(() => { openEmbeddedSession(session('one', 'ws-1', 'item-1')); });
		expect(sessionWindow()).not.toHaveClass('session-window-pulse');
		fireEvent.click(screen.getByRole('button', { name: 'Minimize test terminal' }));
		act(() => { showSessionWindow(record('one')); });
		expect(sessionWindow()).toBeVisible();
		expect(sessionWindow()).toHaveClass('session-window-pulse');
		act(() => { vi.advanceTimersByTime(900); });
		expect(sessionWindow()).not.toHaveClass('session-window-pulse');
	});

	it('shows what a session changed in a tab, over a terminal that stays mounted', () => {
		render(<SessionWindow workspaces={[]} />);
		act(() => { openEmbeddedSession(session('one', 'ws-1', 'item-1')); });
		const terminal = screen.getByTestId('terminal-output');
		expect(screen.queryByTestId('changes')).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole('tab', { name: 'Changes' }));
		expect(screen.getByTestId('changes')).toHaveTextContent('one');
		expect(screen.getByTestId('terminal-output')).toBe(terminal);
		fireEvent.click(screen.getByRole('tab', { name: 'Terminal' }));
		expect(screen.queryByTestId('changes')).not.toBeInTheDocument();
	});

	it('reconnects the sessions this browser tab held, and drops one that has ended', async () => {
		sessionStorage.setItem('kodeStream.sessionWindow.sessions', JSON.stringify({ records: [record('one'), record('two')], activeId: 'two' }));
		vi.mocked(api.embeddedAISession).mockImplementation(async (id) => ({ ...session(id, 'ws-1', `PM-${id}`).session, state: id === 'one' ? 'exited' as const : 'running' as const }));
		render(<SessionWindow workspaces={[]} />);
		expect(await screen.findByRole('button', { name: /Codex · PM-two/ })).toHaveAttribute('aria-current', 'true');
		await waitFor(() => expect(screen.queryByRole('button', { name: /Codex · PM-one/ })).not.toBeInTheDocument());
		expect(screen.getByTestId('terminal-output')).toBeVisible();
	});

	it('says that a session could not be reattached, and connects it on retry', async () => {
		vi.mocked(api.embeddedAISessionGrant).mockRejectedValueOnce(new Error('gone'));
		render(<SessionWindow workspaces={[]} />);
		await act(async () => { showSessionWindow(record('one')); });
		expect(screen.getByRole('alert')).toHaveTextContent('The live process could not be reattached.');
		await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry connection' })); });
		expect(screen.getByTestId('terminal-output')).toBeVisible();
	});

	it('goes away with its last session', () => {
		render(<SessionWindow workspaces={[]} />);
		act(() => { openEmbeddedSession(session('one', 'ws-1', 'item-1')); });
		fireEvent.click(screen.getByRole('button', { name: 'Close test terminal' }));
		expect(screen.queryByRole('region', { name: 'Session window' })).not.toBeInTheDocument();
	});
});
