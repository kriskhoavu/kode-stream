import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LeftNav } from '../app/AppNavigation';
import { chatRoute, claudeSessionOf, pathForRoute, type Route } from '../app/router';
import { openRuntimeContext, RuntimeContextProvider } from '../app/runtimeCapabilities';
import { SessionWindow } from '../features/ai-session/SessionWindow';
import { closeWindowChat, setChatPlace, setWindowMode, showChatWindow } from '../features/ai-session/terminalSessions';
import { useChatPanes } from '../features/chat/chatPanes';
import { conversationList, shownConversations } from '../features/chat/conversations';
import { chat, claudeSession, FakeEventSource } from '../features/chat/testData';
import type { Chats } from '../features/chat/useChats';
import { status } from '../features/harness/testData';
import type { ChatNote, WorkspaceConfig } from '../lib/types';
import { api } from '../shared/api';
import { ChatPage } from './ChatPage';

const workspaces = [{ id: 'w1', name: 'Docs', path: '/work/docs', baselineBranch: 'main', sources: [] }] as unknown as WorkspaceConfig[];
const onCard = (id: string) => chat(id, { level: 'ask', itemKey: `KS-${id}`, workspace: { id: 'w1', name: 'Docs', linkedBy: 'person' } });
const sessions = [claudeSession('s', { title: 'Cart work' })];
let chats: Chats;
let width: number;
let route: Route;

/** The parts of the application that show conversations: the left nav, the page and the session window. */
function Shell({ start }: { start: string[] }) {
	const [at, go] = useState<Route>(() => chatRoute(...start));
	route = at;
	const panes = useChatPanes({ route: at, navigate: go, replace: go, pageId: 'app-main' });
	const conversations = conversationList(chats.list!, sessions);
	return <RuntimeContextProvider value={{ ...openRuntimeContext, capabilities: { ...openRuntimeContext.capabilities, harness: true } }}>
		<LeftNav route={at} navigate={go} collapsed={false} onToggle={vi.fn()} conversations={{ list: conversations, waiting: 0, panes }} />
		<main id="app-main">{at.name === 'chat' && <ChatPage panes={panes} chats={chats} sessions={sessions} conversations={conversations} workspaces={workspaces} compose onOpenItem={vi.fn()} />}</main>
		<SessionWindow workspaces={workspaces} chat={{ chats, pageChats: shownConversations(at).filter((key) => claudeSessionOf(key) === undefined), onOpenPage: (id, run) => { panes.open(id, { run }); }, onOpenItem: vi.fn() }} />
	</RuntimeContextProvider>;
}
async function shell(...start: string[]) {
	const view = render(<Shell start={start} />);
	await act(async () => { await Promise.resolve(); });
	return view;
}
const drawn = () => [...document.querySelectorAll('.chat-pane')].map((pane) => pane.getAttribute('aria-label'));
const pane = (name: string) => screen.getByRole('region', { name });
const inFocus = () => document.querySelector('.chat-pane.is-focus')?.getAttribute('aria-label');
const nav = () => within(screen.getByRole('region', { name: 'Conversations' }));
const row = (title: string) => nav().getByText(title).closest('button') as HTMLButtonElement;
const beside = (title: string) => nav().getByRole('button', { name: `Open beside: ${title}` });
const click = (element: HTMLElement, change = {}) => act(async () => { fireEvent.click(element, change); });
const streams = () => FakeEventSource.instances.filter(({ readyState }) => readyState !== FakeEventSource.CLOSED).map(({ url }) => url.split('?')[0]).sort();

beforeAll(async () => { await import('../features/chat/ChatWindow'); });

beforeEach(() => {
	width = 1500;
	Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
	vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
	vi.stubGlobal('ResizeObserver', class { observe() { /* the width of a test stays */ } unobserve() { /* the same */ } disconnect() { /* the same */ } });
	localStorage.clear();
	sessionStorage.clear();
	FakeEventSource.instances = [];
	vi.stubGlobal('EventSource', FakeEventSource);
	chats = { list: ['a', 'b', 'c', 'd'].map(onCard), refresh: vi.fn(), put: vi.fn(), rename: vi.fn(), remove: vi.fn(), link: vi.fn(), pick: vi.fn(), pickLevel: vi.fn(), drafts: new Map() };
	vi.spyOn(api, 'chatTurns').mockImplementation(async (id) => ({ turns: [{ role: 'user', text: `Text of ${id}` }], before: 0 }));
	vi.spyOn(api, 'claudeSessionTurns').mockResolvedValue({ turns: [{ role: 'user', text: 'Text of the session' }], before: 0 });
	vi.spyOn(api, 'chatNotes').mockResolvedValue([{ id: 'n', x: 0, y: 0, width: 200, height: 120, color: 'yellow', text: '' } as ChatNote]);
	vi.spyOn(api, 'chatTimeline').mockResolvedValue([]);
	vi.spyOn(api, 'harnessStatus').mockResolvedValue(status());
	vi.spyOn(api, 'harnessTasks').mockResolvedValue([]);
	vi.spyOn(api, 'harnessRuns').mockResolvedValue([]);
	vi.spyOn(api, 'harnessApprovals').mockResolvedValue([]);
	vi.spyOn(api, 'harnessCostSummary').mockRejectedValue(new Error('none'));
	vi.spyOn(api, 'loadWorkstreamCheckout').mockResolvedValue({ branch: 'main', items: [] } as never);
	vi.spyOn(api, 'items').mockResolvedValue([]);
});

afterEach(() => {
	act(() => { for (const id of ['a', 'b', 'c', 'd']) closeWindowChat(id); setWindowMode('floating'); });
	cleanup();
	setChatPlace([]);
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('the panes of the Chat page', () => {
	it('is one conversation without a number and without a close button', async () => {
		await shell('a');
		expect(drawn()).toEqual(['Chat a']);
		expect(screen.queryByRole('button', { name: 'Close this pane' })).not.toBeInTheDocument();
		expect(screen.queryByRole('navigation', { name: 'Panes' })).not.toBeInTheDocument();
	});

	it('opens a chat, a session and a new chat side by side, and says why there is no fourth', async () => {
		await shell('a');
		await click(beside('Cart work'));
		await click(nav().getByRole('button', { name: 'New chat' }), { metaKey: true });
		expect(drawn()).toEqual(['Pane 1, Chat a', 'Pane 2, Cart work', 'Pane 3, New chat']);
		expect(decodeURIComponent(pathForRoute(route))).toBe('/chat/a?beside=claude:s,new');
		expect(inFocus()).toBe('Pane 3, New chat');
		expect(await screen.findByText('Text of the session')).toBeInTheDocument();
		await click(row('Chat b'), { ctrlKey: true });
		expect(drawn()).toHaveLength(3);
		expect(nav().getByRole('status')).toHaveTextContent('No room for another pane. Close one first.');
	});

	it('opens a row in the pane in focus, which a click in a pane moves', async () => {
		await shell('a', 'b');
		expect(inFocus()).toBe('Pane 1, Chat a');
		fireEvent.pointerDown(pane('Pane 2, Chat b'));
		expect(inFocus()).toBe('Pane 2, Chat b');
		await click(row('Chat c'));
		expect(drawn()).toEqual(['Pane 1, Chat a', 'Pane 2, Chat c']);
		// A conversation that has a pane gets the focus, and no second pane.
		await click(row('Chat a'), { metaKey: true });
		expect(drawn()).toEqual(['Pane 1, Chat a', 'Pane 2, Chat c']);
		expect(inFocus()).toBe('Pane 1, Chat a');
	});

	it('gives the keyboard to the composer of a pane that a command opens', async () => {
		await shell('a');
		await click(beside('Chat b'));
		await waitFor(() => expect(within(pane('Pane 2, Chat b')).getByRole('textbox', { name: 'Message' })).toHaveFocus());
		await click(row('Chat a'));
		await waitFor(() => expect(within(pane('Pane 1, Chat a')).getByRole('textbox', { name: 'Message' })).toHaveFocus());
	});

	it('closes a pane without a stop, and the other stays', async () => {
		const stop = vi.spyOn(api, 'stopChat');
		await shell('a', 'b');
		await click(within(pane('Pane 1, Chat a')).getByRole('button', { name: 'Close this pane' }));
		expect(drawn()).toEqual(['Chat b']);
		expect(stop).not.toHaveBeenCalled();
		expect(streams().filter((url) => url.includes('/api/chat/'))).toEqual(['/api/chat/sessions/b/events']);
	});

	it('draws the panes that fit, with a tab for each one', async () => {
		width = 800;
		await shell('a', 'b', 'claude:s');
		expect(drawn()).toEqual(['Pane 1, Chat a', 'Pane 2, Chat b']);
		const tabs = within(screen.getByRole('navigation', { name: 'Panes' }));
		expect(tabs.getAllByRole('button').map((tab) => tab.title)).toEqual(['Chat a', 'Chat b', 'Cart work']);
		// The pane of this row has no room, so its tab says where a click goes.
		fireEvent.pointerEnter(row('Cart work').parentElement!);
		expect(tabs.getByRole('button', { name: /Cart work/ })).toHaveClass('will-focus');
		fireEvent.pointerLeave(row('Cart work').parentElement!);
		expect(tabs.getByRole('button', { name: /Cart work/ })).not.toHaveClass('will-focus');
		await click(tabs.getByRole('button', { name: /Cart work/ }));
		expect(drawn()).toEqual(['Pane 2, Chat b', 'Pane 3, Cart work']);
		// A header shows the number of its pane, which is not its place among the panes drawn.
		expect([...document.querySelectorAll<HTMLElement>('.chat-pane')].map((drawnPane) => drawnPane.style.counterReset)).toEqual(['chat-pane 2', 'chat-pane 3']);
		expect(tabs.getByRole('button', { current: true })).toHaveAttribute('title', 'Cart work');
		// A pane that is not drawn reads nothing.
		expect(streams().filter((url) => url.includes('/api/chat/'))).toEqual(['/api/chat/sessions/b/events']);
	});

	it('shows what a click on a row changes, and moves nothing for it', async () => {
		await shell('a', 'b');
		const before = drawn();
		const at = row('Chat c').parentElement!;
		fireEvent.pointerEnter(at);
		expect(pane('Pane 1, Chat a')).toHaveClass('will-replace');
		expect(pane('Pane 1, Chat a')).toHaveTextContent('Opens here, in place of this one');
		fireEvent.pointerEnter(beside('Chat c'));
		expect(document.querySelector('.will-replace')).toBeNull();
		expect(document.querySelector('.chat-pane-edge')).toHaveTextContent('Opens beside');
		expect(drawn()).toEqual(before);
		fireEvent.pointerLeave(at);
		expect(document.querySelector('.chat-pane-edge')).toBeNull();
		fireEvent.pointerEnter(row('Chat b').parentElement!);
		expect(pane('Pane 2, Chat b')).toHaveClass('will-focus');
		fireEvent.pointerLeave(row('Chat b').parentElement!);
	});

	it('opens the panel beside a chat alone, and over a pane only when the person asks, until the focus leaves', async () => {
		await shell('a');
		expect(await screen.findByRole('complementary', { name: 'Notes' })).toBeInTheDocument();
		await click(beside('Chat b'));
		expect(screen.queryByRole('complementary', { name: 'Notes' })).not.toBeInTheDocument();
		await click(within(pane('Pane 2, Chat b')).getByRole('button', { name: /^Notes/ }));
		expect(within(pane('Pane 2, Chat b')).getByRole('complementary', { name: 'Notes' })).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Resize the notes' })).not.toBeInTheDocument();
		fireEvent.pointerDown(pane('Pane 1, Chat a'));
		expect(screen.queryByRole('complementary', { name: 'Notes' })).not.toBeInTheDocument();
	});
});

describe('a chat in one place', () => {
	it('leaves the session window while a pane shows it', async () => {
		await shell('a');
		await act(async () => showChatWindow('b'));
		const chatWindow = await screen.findByRole('region', { name: 'Chat' });
		expect(within(chatWindow).getByRole('heading', { name: 'Claude · KS-b' })).toBeInTheDocument();
		await click(beside('Chat b'));
		expect(screen.queryByRole('region', { name: 'Session window' })).not.toBeInTheDocument();
		expect(streams().filter((url) => url === '/api/chat/sessions/b/events')).toHaveLength(1);
	});

	it('gets the focus in its pane when another place asks for its window', async () => {
		await shell('a', 'b');
		await act(async () => showChatWindow('b'));
		expect(inFocus()).toBe('Pane 2, Chat b');
		expect(screen.queryByRole('region', { name: 'Session window' })).not.toBeInTheDocument();
	});
});

// A browser gives a server six connections over HTTP/1.1, and each open stream holds one.
describe('the streams of the page', () => {
	it('are five at most: three panes of chats with a card, the window with a fourth, and one of the harness', async () => {
		const reads = () => [api.harnessStatus, api.harnessTasks, api.harnessRuns, api.harnessApprovals, api.harnessCostSummary].map((read) => vi.mocked(read).mock.calls.length);
		await shell('a', 'b', 'c');
		// The panes read one snapshot, and one more when the stream opens. The window reads none of its own.
		expect(reads()).toEqual([1, 1, 1, 1, 1]);
		await act(async () => FakeEventSource.instances.find(({ url }) => url.startsWith('/api/harness/events'))?.onopen?.());
		expect(reads()).toEqual([2, 2, 2, 2, 2]);
		await act(async () => showChatWindow('d'));
		await screen.findByRole('region', { name: 'Chat' });
		for (const source of [...FakeEventSource.instances]) {
			const id = /sessions\/(\w)\/events/.exec(source.url)?.[1];
			if (id) await act(async () => source.send({ type: 'chat', chat: onCard(id) }));
		}
		await waitFor(() => expect(streams()).toContain('/api/harness/events'));
		expect(streams()).toEqual([...['a', 'b', 'c', 'd'].map((id) => `/api/chat/sessions/${id}/events`), '/api/harness/events']);
		expect(FakeEventSource.instances.filter(({ url }) => url.startsWith('/api/harness/events'))).toHaveLength(1);
		expect(reads()).toEqual([2, 2, 2, 2, 2]);
	});
});
