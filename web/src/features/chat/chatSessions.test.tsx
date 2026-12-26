import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Chat, SafeSessionRecord } from '../../lib/types';
import { api, ApiError } from '../../shared/api';
import { SessionLifecycle } from '../ai-session/SessionLifecycle';
import { SessionRow } from '../ai-session/SessionRow';
import { stopSession } from '../ai-session/stopSession';
import { cardChatsMovedEvent, closeWindowChat, setChatPlace, useSessionWindow } from '../ai-session/terminalSessions';
import { SessionCard } from '../sessions/SessionCard';
import { AgentCluster, AgentsTab } from '../workstream/AgentsPanel';
import { useItemSessions } from '../workstream/useItemSessions';
import { ChatsContext, startCardChat } from './chatSessions';
import { chat, question } from './testData';
import { useChats } from './useChats';

Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });

const now = new Date().toISOString();
const record = (change: Partial<SafeSessionRecord> = {}): SafeSessionRecord => ({ id: 'chat-a', workspaceId: 'w1', planRef: { itemId: 'p1', itemPath: 'plans/KS-1', branchKey: 'main' }, provider: 'claude', intent: 'chat', requestedBranch: 'main', state: 'running', startedAt: now, lastKnownAt: now, live: true, ...change } as SafeSessionRecord);
const ended = (state: SafeSessionRecord['state'] = 'exited') => record({ state, live: false });
const cardChat = (change: Partial<Chat> = {}) => chat('a', { title: 'Fix the retry', level: 'ask', itemKey: 'KS-1', workspace: { id: 'w1', name: 'Docs', linkedBy: 'person' }, state: 'answering', ...change });
const asking = cardChat({ state: 'asking', question: question('q1') });
const agents = (live: SafeSessionRecord[], past: SafeSessionRecord[] = []) => ({ key: '', live, ended: past, transcripts: [] });

function Held() { return <output>{useSessionWindow().chats.join()}</output>; }
const withChats = (list: Chat[] | undefined, node: React.ReactNode) => render(<ChatsContext.Provider value={list}>{node}<Held /></ChatsContext.Provider>);
const held = () => screen.getByRole('status').textContent;

beforeEach(() => { localStorage.clear(); setChatPlace(undefined); });
afterEach(() => {
	act(() => { closeWindowChat('a'); });
	cleanup();
	vi.restoreAllMocks();
});

describe('a chat of a card in the lists of sessions', () => {
	it('is a row that names the chat, what it needs and its window', () => {
		withChats([asking], <SessionRow record={record()} />);
		const row = screen.getByRole('button', { name: /Claude · KS-1/ });
		expect(row).toHaveTextContent('Fix the retry');
		expect(row).toHaveTextContent('Needs you: allow it to edit plan.md');
		expect(row).toHaveTextContent('No window open');
		fireEvent.click(row);
		expect(held()).toBe('a');
		expect(row).toHaveTextContent('In its window');
	});

	it('needs nobody while it answers, and is a row before the chats are read', () => {
		withChats([cardChat()], <SessionRow record={record()} />);
		expect(screen.getByRole('button', { name: /Claude/ })).not.toHaveTextContent('Needs you');
		cleanup();
		withChats(undefined, <SessionRow record={record()} />);
		expect(screen.getByRole('button', { name: /Claude/ })).toHaveTextContent('Works in its chat');
	});

	it('marks the chip of the card, which shows the window', () => {
		withChats([asking], <AgentCluster agents={agents([record()])} title="KS-1" onOpen={vi.fn()} />);
		fireEvent.click(screen.getByRole('button', { name: 'Open the Claude chat that needs you' }));
		expect(held()).toBe('a');
	});

	it('opens its window between its turns too, from the Agents tab', () => {
		const onFocus = vi.fn();
		withChats([cardChat({ state: 'idle' })], <AgentsTab itemId="p1" agents={agents([], [ended(), record({ id: 'embedded-1', intent: 'card_context', state: 'exited', live: false })])} onFocus={onFocus} onError={vi.fn()} />);
		fireEvent.click(screen.getByRole('button', { name: /Earlier/ }));
		const row = screen.getByRole('button', { name: /Fix the retry/ });
		expect(row).toHaveTextContent('Answered');
		fireEvent.click(row);
		expect(held()).toBe('a');
		expect(onFocus).not.toHaveBeenCalled();
	});

	it('reads as answered in Sessions, and its detail shows the chat', () => {
		withChats([cardChat({ state: 'idle' })], <ul><SessionCard row={{ record: ended(), workspaceName: 'Docs', checkoutBranch: 'main', planTitle: 'Retries' }} selected={false} tabIndex={0} cardRef={() => undefined} onSelect={vi.fn()} onKeyDown={vi.fn()} /><SessionLifecycle record={ended()} classPrefix="x" /></ul>);
		expect(screen.getByRole('button', { name: 'Retries, Answered' })).toHaveTextContent('Claude · Chat');
		expect(screen.getByText('The chat waits for your next message')).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Show the chat' }));
		expect(held()).toBe('a');
		cleanup();
		withChats([], <SessionLifecycle record={ended('interrupted')} classPrefix="x" />);
		expect(screen.getByText('The last answer of the chat was interrupted')).toBeInTheDocument();
	});

	it('stops the turn of a chat and the process of a terminal', async () => {
		const stop = vi.spyOn(api, 'stopChat').mockResolvedValue(cardChat());
		const cancel = vi.spyOn(api, 'cancelEmbeddedAISession').mockResolvedValue({} as never);
		await stopSession(record());
		expect(stop).toHaveBeenCalledWith('a');
		expect(cancel).not.toHaveBeenCalled();
		await stopSession(record({ id: 'embedded-1', intent: 'card_context' }));
		expect(cancel).toHaveBeenCalledWith('embedded-1');
	});

	it('moves on the card as soon as its turn starts or ends', async () => {
		const read = vi.spyOn(api, 'aiSessionRecords').mockResolvedValue([record()]);
		vi.spyOn(api, 'claudeTranscripts').mockResolvedValue([]);
		const listed = vi.spyOn(api, 'chats').mockResolvedValue([cardChat()]);
		const moved = vi.fn();
		window.addEventListener(cardChatsMovedEvent, moved);
		const chats = renderHook(() => useChats(true));
		await waitFor(() => expect(moved).toHaveBeenCalledOnce());
		const items = renderHook(() => useItemSessions('w1', 'main'));
		await waitFor(() => expect(items.result.current.byItem.get('p1')?.live).toHaveLength(1));
		read.mockResolvedValue([ended()]);
		listed.mockResolvedValue([cardChat({ state: 'idle' })]);
		act(() => chats.result.current.put(asking));
		expect(moved).toHaveBeenCalledOnce();
		act(() => chats.result.current.put(cardChat({ state: 'idle' })));
		expect(moved).toHaveBeenCalledTimes(2);
		await waitFor(() => expect(items.result.current.byItem.get('p1')?.ended).toHaveLength(1));
		window.removeEventListener(cardChatsMovedEvent, moved);
	});
});

describe('starting a chat on a card', () => {
	const input = { provider: 'claude', contextMode: 'card_context' as const, promptDraft: 'Check the plan' };
	beforeEach(() => { vi.spyOn(api, 'cardPrompt').mockResolvedValue({ workspaceId: 'w1', itemKey: 'KS-1', title: 'KS-1 · Greet', prompt: 'The card is at plans/KS-1. Check the plan' }); });

	it("asks before edits and sends the terminal's prompt as the first message", async () => {
		const create = vi.spyOn(api, 'createChat').mockResolvedValue(cardChat({ state: 'idle', turns: 0 }));
		const send = vi.spyOn(api, 'sendChatMessage').mockResolvedValue(cardChat());
		const rename = vi.spyOn(api, 'renameChat').mockResolvedValue(cardChat({ state: 'idle', turns: 0 }));
		await expect(startCardChat('p1', input)).resolves.toEqual(cardChat());
		expect(rename).toHaveBeenCalledWith('a', 'KS-1 · Greet');
		expect(api.cardPrompt).toHaveBeenCalledWith('p1', input);
		expect(create).toHaveBeenCalledWith({ workspaceId: 'w1', itemKey: 'KS-1', level: 'ask' });
		expect(send).toHaveBeenCalledWith('a', 'The card is at plans/KS-1. Check the plan');
	});

	it('leaves no chat behind when the message is refused', async () => {
		vi.spyOn(api, 'createChat').mockResolvedValue(cardChat({ state: 'idle', turns: 0 }));
		vi.spyOn(api, 'renameChat').mockResolvedValue(cardChat({ state: 'idle', turns: 0 }));
		vi.spyOn(api, 'sendChatMessage').mockRejectedValue(new ApiError('Too many chats answer'));
		const remove = vi.spyOn(api, 'deleteChat').mockResolvedValue(undefined);
		await expect(startCardChat('p1', input)).rejects.toThrow('Too many chats answer');
		expect(remove).toHaveBeenCalledWith('a');
	});
});
