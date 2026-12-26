import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../shared/api';
import { EmbeddedTerminal } from './EmbeddedTerminal';

const write = vi.fn();
const fit = vi.fn();
const titleListeners: ((title: string) => void)[] = [];
const terminalConstructor = vi.fn();
vi.mock('@xterm/xterm', () => ({ Terminal: class {
	cols = 80; rows = 24;
	constructor(options: unknown) { terminalConstructor(options); }
	loadAddon() {} open() {} focus() {} dispose() {}
	write = write;
	onData() { return { dispose() {} }; }
	onResize() { return { dispose() {} }; }
	onTitleChange(listener: (title: string) => void) { titleListeners.push(listener); return { dispose() {} }; }
} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit = fit; } }));
vi.mock('../../shared/api', () => ({ api: { cancelEmbeddedAISession: vi.fn(), embeddedAISessionGrant: vi.fn() } }));

class TestSocket {
	static OPEN = 1;
	static instances: TestSocket[] = [];
	readyState = 1;
	onopen?: () => void;
	onmessage?: (event: { data: string }) => void;
	onclose?: () => void;
	send = vi.fn(); close = vi.fn();
	constructor(public url: string) { TestSocket.instances.push(this); }
}

const initial = { session: { id: 'session-1', itemId: 'item-1', itemIdentifier: 'PM-020', itemTitle: 'Embedded terminal', workspaceId: 'workspace-1', provider: 'codex', intent: 'card_context' as const, state: 'running' as const, startedAt: '2026-07-03T00:00:00Z' }, grant: { sessionId: 'session-1', token: 'secret', expiresAt: '2026-07-03T00:01:00Z' } };
const terminalProps = { visible: true, mode: 'floating' as const, title: 'Codex terminal', subtitle: 'Discovery · PM-020', onStartMove: vi.fn(), onToggleDockMode: vi.fn(), onToggleMinimize: vi.fn(), onToggleMaximize: vi.fn() };

describe('EmbeddedTerminal', () => {
	afterEach(() => { TestSocket.instances = []; vi.clearAllMocks(); });

	it('reconnects a long-watched session with a fresh grant after a drop', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		vi.stubGlobal('WebSocket', TestSocket);
		vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
		vi.mocked(api.embeddedAISessionGrant).mockResolvedValue({ sessionId: 'session-1', token: 'fresh', expiresAt: '' });
		render(<EmbeddedTerminal initial={initial} {...terminalProps} onClose={vi.fn()} />);
		await waitFor(() => expect(TestSocket.instances).toHaveLength(1));
		act(() => { TestSocket.instances[0].onopen?.(); });
		await act(async () => { vi.advanceTimersByTime(60_000); });
		act(() => { TestSocket.instances[0].onclose?.(); });
		await act(async () => { vi.advanceTimersByTime(600); });
		await waitFor(() => expect(TestSocket.instances).toHaveLength(2));
		expect(TestSocket.instances[1].url).toContain('token=fresh');
		expect(screen.queryByText('The terminal connection could not be restored.')).not.toBeInTheDocument();
		vi.useRealTimers();
	});

	it('connects, handles output and presents exit state', async () => {
		vi.stubGlobal('WebSocket', TestSocket);
		vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
		render(<EmbeddedTerminal initial={initial} {...terminalProps} onClose={vi.fn()} />);
		await waitFor(() => expect(TestSocket.instances).toHaveLength(1));
		expect(terminalConstructor).toHaveBeenCalledWith(expect.objectContaining({ fontSize: 12, lineHeight: 1.15 }));
		const socket = TestSocket.instances[0];
		act(() => { socket.onopen?.(); socket.onmessage?.({ data: JSON.stringify({ type: 'output', data: btoa('hello'), encoding: 'base64' }) }); });
		expect(write).toHaveBeenCalled();
		act(() => { socket.onmessage?.({ data: JSON.stringify({ type: 'state', state: 'exited', exitCode: 0 }) }); });
		expect(await screen.findByRole('status')).toHaveTextContent('exited with code 0');
		expect(screen.getByRole('heading', { name: 'Codex terminal' })).toBeInTheDocument();
		expect(screen.getByText(/Discovery · PM-020/)).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Cancel session' })).not.toBeInTheDocument();
	});

	it('confirms close, cancels the running session, and closes the socket during cleanup', async () => {
		vi.stubGlobal('WebSocket', TestSocket);
		vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
		vi.spyOn(window, 'confirm').mockReturnValue(true);
		vi.mocked(api.cancelEmbeddedAISession).mockResolvedValue({ ...initial.session, state: 'cancelled' });
		const onClose = vi.fn();
		const view = render(<EmbeddedTerminal initial={initial} {...terminalProps} onClose={onClose} />);
		await waitFor(() => expect(TestSocket.instances).toHaveLength(1));
		fireEvent.click(screen.getByRole('button', { name: 'Close the window' }));
		expect(window.confirm).toHaveBeenCalled(); expect(onClose).toHaveBeenCalled();
		await waitFor(() => expect(api.cancelEmbeddedAISession).toHaveBeenCalledWith('session-1'));
		view.unmount(); expect(TestSocket.instances[0].close).toHaveBeenCalled();
	});

	it('offers minimize and maximize controls and refits on mode changes', async () => {
		vi.stubGlobal('WebSocket', TestSocket);
		vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
		const onToggleMinimize = vi.fn(); const onToggleMaximize = vi.fn();
		const view = render(<EmbeddedTerminal initial={initial} {...terminalProps} onToggleMinimize={onToggleMinimize} onToggleMaximize={onToggleMaximize} onClose={vi.fn()} />);
		await waitFor(() => expect(fit).toHaveBeenCalled());
		fireEvent.click(screen.getByRole('button', { name: 'Minimize the window' }));
		fireEvent.click(screen.getByRole('button', { name: 'Maximize the window' }));
		expect(onToggleMinimize).toHaveBeenCalled(); expect(onToggleMaximize).toHaveBeenCalled();
		const calls = fit.mock.calls.length;
		view.rerender(<EmbeddedTerminal initial={initial} {...terminalProps} mode="maximized" onClose={vi.fn()} />);
		await waitFor(() => expect(fit.mock.calls.length).toBeGreaterThan(calls));
		expect(screen.getByRole('button', { name: 'Restore the window size' })).toBeInTheDocument();
	});

	it('keeps one channel when lifecycle projections replace the result object', async () => {
		vi.stubGlobal('WebSocket', TestSocket);
		vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
		const view = render(<EmbeddedTerminal initial={initial} {...terminalProps} onClose={vi.fn()} />);
		await waitFor(() => expect(TestSocket.instances).toHaveLength(1));
		const socket = TestSocket.instances[0];
		view.rerender(<EmbeddedTerminal initial={{ ...initial, session: { ...initial.session, state: 'running' } }} {...terminalProps} onClose={vi.fn()} />);
		await act(async () => { await Promise.resolve(); });
		expect(TestSocket.instances).toHaveLength(1);
		expect(socket.close).not.toHaveBeenCalled();
		expect(terminalConstructor).toHaveBeenCalledTimes(1);
	});

	it('reports the title the agent gives its terminal', async () => {
		vi.stubGlobal('WebSocket', TestSocket);
		vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
		const onTitle = vi.fn();
		render(<EmbeddedTerminal initial={initial} {...terminalProps} onTitle={onTitle} onClose={vi.fn()} />);
		await waitFor(() => expect(TestSocket.instances).toHaveLength(1));
		act(() => { titleListeners.at(-1)?.('Fix the retry test'); });
		expect(onTitle).toHaveBeenCalledWith('Fix the retry test');
	});

	it('stays connected and takes no input under a cover', async () => {
		vi.stubGlobal('WebSocket', TestSocket);
		vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
		const view = render(<EmbeddedTerminal initial={initial} {...terminalProps} onClose={vi.fn()} />);
		await waitFor(() => expect(TestSocket.instances).toHaveLength(1));
		view.rerender(<EmbeddedTerminal initial={initial} {...terminalProps} cover={<p>What it changed</p>} onClose={vi.fn()} />);
		expect(screen.getByText('What it changed')).toBeInTheDocument();
		expect(document.querySelector('.embedded-terminal-canvas')).toHaveAttribute('inert');
		expect(TestSocket.instances).toHaveLength(1);
		expect(TestSocket.instances[0].close).not.toHaveBeenCalled();
		expect(terminalConstructor).toHaveBeenCalledTimes(1);
	});
});
