import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openRuntimeContext, RuntimeContextProvider } from '../app/runtimeCapabilities';
import { closeWindowSession, useSessionWindow } from '../features/ai-session/terminalSessions';
import type { Chats } from '../features/chat/useChats';
import { chat, FakeEventSource } from '../features/chat/testData';
import type { Chat } from '../lib/types';
import { api, ApiError } from '../shared/api';
import { ChatPage } from './ChatPage';

const onCard = (change: Partial<Chat> = {}) => chat('a', { level: 'ask', itemKey: 'KS-1', onCheckout: true, workspace: { id: 'w1', name: 'Docs', linkedBy: 'person' }, ...change });
const session = { id: 'embedded-1', itemId: 'p1', itemIdentifier: 'KS-1', workspaceId: 'w1', provider: 'claude', intent: 'resume', state: 'running', startedAt: '2026-01-01T00:00:00.000Z' };
let chats: Chats;

function Held() { return <output data-testid="held">{useSessionWindow().sessions.map(({ record }) => record.id).join()}</output>; }
const page = (ai = true) => <RuntimeContextProvider value={{ ...openRuntimeContext, capabilities: { ...openRuntimeContext.capabilities, ai } }}><ChatPage chatId="a" chats={chats} workspaces={[]} focusComposer={false} onCreated={vi.fn()} onNew={vi.fn()} onOpenItem={vi.fn()} /><Held /></RuntimeContextProvider>;
const stream = async (...events: Parameters<FakeEventSource['send']>) => act(async () => FakeEventSource.latest().send(...events));
const menu = () => fireEvent.click(screen.getByRole('button', { name: 'More for this chat' }));

beforeEach(() => {
	Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
	FakeEventSource.instances = [];
	vi.stubGlobal('EventSource', FakeEventSource);
	chats = { list: undefined, refresh: vi.fn(), put: vi.fn(), rename: vi.fn(), remove: vi.fn(), link: vi.fn(), pick: vi.fn(), pickLevel: vi.fn(), drafts: new Map() };
	vi.spyOn(api, 'chatNotes').mockResolvedValue([]);
	vi.spyOn(api, 'chatTimeline').mockResolvedValue([]);
	vi.spyOn(api, 'chatTurns').mockResolvedValue({ turns: [{ role: 'user', text: 'Hello' }, { role: 'assistant', text: 'Hi there' }], before: 0 });
	vi.spyOn(api, 'embeddedAISession').mockResolvedValue(session as never);
	vi.spyOn(api, 'embeddedAISessionGrant').mockResolvedValue({ sessionId: 'embedded-1', token: 't', expiresAt: '' });
});

afterEach(() => {
	act(() => { closeWindowSession('embedded-1'); });
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('a chat and its terminal', () => {
	it('opens the conversation in a terminal in the window', async () => {
		const open = vi.spyOn(api, 'openChatTerminal').mockResolvedValue(onCard({ terminal: 'embedded-1' }));
		render(page());
		await stream({ type: 'chat', chat: onCard() });
		menu();
		await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: /Open in terminal/ })); });
		expect(open).toHaveBeenCalledWith('a');
		expect(chats.put).toHaveBeenCalledWith(onCard({ terminal: 'embedded-1' }));
		expect(screen.getByTestId('held')).toHaveTextContent('embedded-1');
	});

	it('says why the server refuses a terminal', async () => {
		vi.spyOn(api, 'openChatTerminal').mockRejectedValue(new ApiError('this conversation is open in a terminal'));
		render(page());
		await stream({ type: 'chat', chat: onCard() });
		menu();
		await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: /Open in terminal/ })); });
		expect(screen.getByRole('alert')).toHaveTextContent('this conversation is open in a terminal');
	});

	it('offers the terminal between turns, for a conversation on the checkout', async () => {
		render(page());
		await stream({ type: 'chat', chat: onCard({ onCheckout: undefined }) });
		menu();
		expect(screen.getByRole('menuitem', { name: /does not run on the checkout yet/ })).toBeDisabled();
		await stream({ type: 'started', message: 'Go', at: '2026-01-01T00:00:01.000Z' });
		expect(screen.getByRole('menuitem', { name: /Claude is answering/ })).toBeDisabled();
		cleanup();
		render(page(false));
		await stream({ type: 'chat', chat: onCard() });
		expect(screen.queryByRole('button', { name: 'More for this chat' })).not.toBeInTheDocument();
	});

	it('has no composer while the terminal lives, names its window, and reads the text again when it ends', async () => {
		chats.list = [onCard({ terminal: 'embedded-1' })];
		const shown = render(page());
		await stream({ type: 'chat', chat: onCard({ terminal: 'embedded-1' }) });
		expect(await screen.findByText('Hi there')).toBeInTheDocument();
		expect(screen.queryByRole('textbox', { name: 'Message' })).not.toBeInTheDocument();
		const note = screen.getByRole('region', { name: 'Open in a terminal' });
		expect(note).toHaveTextContent('open in the terminal Claude · KS-1');
		expect(note).toHaveTextContent('No window open');
		await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Show the terminal' })); });
		expect(screen.getByTestId('held')).toHaveTextContent('embedded-1');
		expect(note).toHaveTextContent('In its window');

		vi.mocked(api.chatTurns).mockResolvedValue({ turns: [{ role: 'user', text: 'Hello' }, { role: 'assistant', text: 'Hi there' }, { role: 'user', text: 'Typed in the terminal' }], before: 0 });
		chats = { ...chats, list: [onCard()] };
		await act(async () => { shown.rerender(page()); });
		expect(await screen.findByText('Typed in the terminal')).toBeInTheDocument();
		expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument();
	});
});
