import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Chat, EmbeddedAISessionResult } from '../../lib/types';
import { api } from '../../shared/api';
import { chat, FakeEventSource, question } from '../chat/testData';
import type { Chats } from '../chat/useChats';
import { run, status, task } from '../harness/testData';
import { readPreference, writePreference } from '../../shared/preferences/store';
import { SessionWindow } from './SessionWindow';
import { chatRecordId, closeWindowChat, closeWindowSession, openEmbeddedSession, restoreSessionWindow, setWindowMode, setWindowShape, showChatWindow, useDockedWindowWidth, useSessionPlace } from './terminalSessions';

vi.mock('./EmbeddedTerminal', async (original) => ({
	...await original<typeof import('./EmbeddedTerminal')>(),
	EmbeddedTerminal: ({ title, visible }: { title: string; visible: boolean }) => <section aria-label={title} hidden={!visible}>Live terminal output</section>
}));

const linked = (id: string, change: Partial<Chat> = {}) => chat(id, { level: 'ask', workspace: { id: 'w1', name: 'Docs', linkedBy: 'person' }, ...change });
const terminal: EmbeddedAISessionResult = { session: { id: 'one', itemId: 'P-2', itemIdentifier: 'P-2', itemTitle: 'Two', workspaceId: 'w1', provider: 'codex', intent: 'card_context', state: 'running', startedAt: '2026-01-01T00:00:00Z' }, grant: { sessionId: 'one', token: 't', expiresAt: '2026-01-01T00:01:00Z' } } as EmbeddedAISessionResult;
let chats: Chats;
const onOpenPage = vi.fn();

function Place({ id }: { id: string }) {
	return <output>{useSessionPlace(chatRecordId(id)).place} {useDockedWindowWidth() > 0 ? 'beside' : 'whole'}</output>;
}
const shown = (...pageChats: string[]) => <><SessionWindow workspaces={[]} chat={{ chats, pageChats, onOpenPage, onOpenItem: vi.fn() }} /><Place id="a" /></>;
const chatWindow = () => screen.findByRole('region', { name: 'Chat' });
const tab = (name: RegExp) => within(screen.getByRole('navigation', { name: 'Open sessions' })).getByRole('button', { name });

// The window loads its chats on demand, and the first load takes longer than a query waits on a busy machine.
beforeAll(async () => { await import('../chat/ChatWindow'); });

beforeEach(() => {
	Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
	localStorage.clear();
	sessionStorage.clear();
	FakeEventSource.instances = [];
	vi.stubGlobal('EventSource', FakeEventSource);
	chats = { list: [linked('a', { itemKey: 'P-1', state: 'asking', question: question('q1') }), linked('b', { title: 'Ideas' })], refresh: vi.fn(), put: vi.fn(), rename: vi.fn(), remove: vi.fn(), link: vi.fn(), pick: vi.fn(), pickLevel: vi.fn(), drafts: new Map() };
	vi.spyOn(api, 'chatTimeline').mockResolvedValue([]);
	vi.spyOn(api, 'chatTurns').mockResolvedValue({ turns: [{ role: 'user', text: 'Hello' }, { role: 'assistant', text: 'Hi there' }], before: 0 });
	onOpenPage.mockReset();
});

afterEach(() => {
	act(() => { closeWindowChat('a'); closeWindowChat('b'); closeWindowSession('one'); setWindowMode('floating'); });
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('a chat in the session window', () => {
	it('draws what only asks for its place or its width once for a drag of the window', () => {
		let drawn = 0;
		const Reader = () => { drawn++; useDockedWindowWidth(); useSessionPlace(chatRecordId('a')); return null; };
		render(<Reader />);
		act(() => showChatWindow('a'));
		const before = drawn;
		for (let x = 1; x <= 5; x++) act(() => setWindowShape({ place: { x: 100 + x, y: 100, width: 700, height: 500 } }, false));
		expect(drawn).toBe(before);
	});

	it('stands beside a terminal as a tab, with its conversation, its question and its composer', async () => {
		render(shown());
		act(() => { openEmbeddedSession(terminal); });
		await act(async () => showChatWindow('a'));
		const chatRegion = within(await chatWindow());
		await act(async () => FakeEventSource.latest().send({ type: 'chat', chat: chats.list![0] }));
		expect(FakeEventSource.latest().url).toBe('/api/chat/sessions/a/events');
		expect(await chatRegion.findByText('Hi there')).toBeInTheDocument();
		expect(chatRegion.getByRole('heading', { name: 'Claude · P-1' })).toBeInTheDocument();
		expect(chatRegion.getByRole('region', { name: 'Claude asks to edit a file' })).toBeInTheDocument();
		expect(chatRegion.getByRole('textbox', { name: 'Message' })).toBeInTheDocument();
		expect(within(tab(/P-1/)).getByRole('img', { name: 'Needs you' })).toBeInTheDocument();
		// Terminal and Changes are the views of a terminal.
		expect(screen.queryByRole('tab', { name: 'Terminal' })).not.toBeInTheDocument();
		fireEvent.click(tab(/P-2/));
		expect(screen.getByRole('region', { name: 'Codex terminal' })).toBeVisible();
		expect(screen.queryByRole('region', { name: 'Chat' })).not.toBeInTheDocument();
		expect(screen.getByRole('tab', { name: 'Terminal' })).toBeInTheDocument();
	});

	it('opens as the Chat page in place of a maximized window, and closing it stops nothing', async () => {
		const stop = vi.spyOn(api, 'stopChat');
		render(shown());
		await act(async () => showChatWindow('a'));
		const chatRegion = within(await chatWindow());
		expect(chatRegion.queryByRole('button', { name: 'Maximize the window' })).not.toBeInTheDocument();
		fireEvent.click(chatRegion.getByRole('button', { name: 'Open as the Chat page' }));
		expect(onOpenPage).toHaveBeenCalledWith('a');
		fireEvent.click(chatRegion.getByRole('button', { name: 'Close the window' }));
		expect(screen.queryByRole('region', { name: 'Session window' })).not.toBeInTheDocument();
		expect(stop).not.toHaveBeenCalled();
	});

	it('is not shown while the Chat page shows it, and comes back after', async () => {
		const { rerender } = render(shown());
		await act(async () => { showChatWindow('a'); setWindowMode('side_panel'); });
		await chatWindow();
		expect(screen.getByText('docked beside')).toBeInTheDocument();
		rerender(shown('a'));
		expect(screen.queryByRole('region', { name: 'Session window' })).not.toBeInTheDocument();
		expect(screen.getByText('none whole')).toBeInTheDocument();
		await act(async () => showChatWindow('b'));
		expect(await screen.findByRole('heading', { name: 'Claude · Ideas' })).toBeInTheDocument();
		expect(screen.getAllByRole('button', { name: /^Claude ·/ })).toHaveLength(1);
		rerender(shown('b'));
		expect(await screen.findByRole('heading', { name: 'Claude · P-1' })).toBeInTheDocument();
	});

	it('says in its chip that it needs the person', async () => {
		render(shown());
		await act(async () => { showChatWindow('a'); setWindowMode('minimized'); });
		expect(screen.getByRole('button', { name: 'Restore the window, 1 open session, it needs you' })).toHaveTextContent('Needs you');
	});

	it('has Run headless for a card, and opens the Chat page to show the run', async () => {
		vi.spyOn(api, 'harnessStatus').mockResolvedValue(status());
		vi.spyOn(api, 'harnessTasks').mockResolvedValue([task('P-1', { id: 't1', workspaceId: 'w1', state: 'running', runId: 'r1' })]);
		vi.spyOn(api, 'harnessRuns').mockResolvedValue([run('r1', 't1', { workspaceId: 'w1' })]);
		vi.spyOn(api, 'harnessApprovals').mockResolvedValue([]);
		vi.spyOn(api, 'harnessCostSummary').mockRejectedValue(new Error('none'));
		vi.spyOn(api, 'harnessRun').mockRejectedValue(new Error('none'));
		vi.spyOn(api, 'loadWorkstreamCheckout').mockResolvedValue({ branch: 'main', items: [] } as never);
		writePreference('chat-stream-open', false);
		render(shown());
		await act(async () => showChatWindow('a'));
		const bar = within(await within(await chatWindow()).findByRole('region', { name: 'Run headless' }));
		expect(bar.getByText('The run of P-1 is working.')).toBeInTheDocument();
		fireEvent.click(bar.getByRole('button', { name: 'Show the run' }));
		expect(onOpenPage).toHaveBeenCalledWith('a', true);
		expect(readPreference('chat-stream-open', (value) => value as boolean, false)).toBe(true);
	});

	it('comes back after a reload', async () => {
		sessionStorage.setItem('kodeStream.sessionWindow.sessions', JSON.stringify({ records: [], chats: ['a'], activeId: 'chat-a' }));
		render(shown());
		act(() => restoreSessionWindow());
		expect(await chatWindow()).toBeInTheDocument();
	});

	it('opens the Chat page on a narrow screen', async () => {
		Object.defineProperty(window, 'innerWidth', { configurable: true, value: 700 });
		render(shown());
		act(() => showChatWindow('a'));
		await waitFor(() => expect(onOpenPage).toHaveBeenCalledWith('a'));
		expect(screen.queryByRole('region', { name: 'Session window' })).not.toBeInTheDocument();
	});
});
