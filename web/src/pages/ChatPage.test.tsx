import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { Chats } from '../features/chat/useChats';
import { chat, FakeEventSource, panesOf } from '../features/chat/testData';
import type { ChatTimelineEvent, ClaudeTurn, WorkspaceConfig } from '../lib/types';
import { api, ApiError } from '../shared/api';
import { ChatPage } from './ChatPage';

const user = (text: string): ClaudeTurn => ({ role: 'user', text });
const claude = (text: string): ClaudeTurn => ({ role: 'assistant', text });

const workspaces = [{ id: 'w1', name: 'Docs', path: '/work/docs', baselineBranch: 'main', sources: [] }] as unknown as WorkspaceConfig[];
let chats: Chats;
const onCreated = vi.fn();
const open = vi.fn(() => true);

function show(chatId?: string) {
	return render(<ChatPage panes={panesOf([chatId ?? 'new'], { created: onCreated, open })} chats={chats} workspaces={workspaces} compose={false} onOpenItem={vi.fn()} />);
}
const stream = async (...events: Parameters<FakeEventSource['send']>) => act(async () => FakeEventSource.latest().send(...events));
const write = (text: string) => fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: text } });

beforeEach(() => {
	FakeEventSource.instances = [];
	vi.stubGlobal('EventSource', FakeEventSource);
	chats = { list: [], refresh: vi.fn(), put: vi.fn(), rename: vi.fn(), remove: vi.fn(), link: vi.fn(), pick: vi.fn(), pickLevel: vi.fn(), drafts: new Map() };
	vi.spyOn(api, 'chatNotes').mockResolvedValue([]);
	vi.spyOn(api, 'chatTimeline').mockResolvedValue([]);
	onCreated.mockReset();
	open.mockClear();
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('ChatPage', () => {
	it('opens the stream before it reads the text, and joins a running turn', async () => {
		const turns = vi.spyOn(api, 'chatTurns').mockResolvedValue({ turns: [user('First'), claude('One')], before: 0 });
		show('a');
		expect(FakeEventSource.latest().url).toBe('/api/chat/sessions/a/events');
		expect(turns).not.toHaveBeenCalled();
		await stream({ type: 'chat', chat: chat('a', { state: 'answering' }) }, { type: 'started', message: 'Second' }, { type: 'text', text: 'Two' });
		expect(turns).toHaveBeenCalledTimes(1);
		expect(await screen.findByText('One')).toBeInTheDocument();
		expect(screen.getByText('Second')).toBeInTheDocument();
		await stream({ type: 'text', text: ' and more' });
		expect(await screen.findByText('Two and more')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Stop the reply' })).toBeInTheDocument();
	});

	it('reads the text again after a turn ended by itself', async () => {
		const turns = vi.spyOn(api, 'chatTurns').mockResolvedValueOnce({ turns: [], before: 0 }).mockResolvedValue({ turns: [user('Hello'), { role: 'thinking', text: 'A greeting' }, claude('Hi')], before: 0 });
		show('a');
		await stream({ type: 'chat', chat: chat('a') });
		await stream({ type: 'started', message: 'Hello' }, { type: 'text', text: 'Hi' });
		await stream({ type: 'ended', chat: chat('a') });
		expect(turns).toHaveBeenCalledTimes(2);
		expect(await screen.findByText('1 thought')).toBeInTheDocument();
		expect(screen.getAllByText('Hi')).toHaveLength(1);
		expect(screen.getByText('Claude answered.')).toBeInTheDocument();
	});

	it('keeps a stopped answer and does not read the text again', async () => {
		const turns = vi.spyOn(api, 'chatTurns').mockResolvedValue({ turns: [], before: 0 });
		const stop = vi.spyOn(api, 'stopChat').mockResolvedValue(chat('a'));
		show('a');
		await stream({ type: 'chat', chat: chat('a') });
		await stream({ type: 'started', message: 'Tell me a story' }, { type: 'text', text: 'Once upon' });
		await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop the reply' })); });
		expect(stop).toHaveBeenCalledWith('a');
		await stream({ type: 'ended', chat: chat('a'), stopped: true });
		expect(turns).toHaveBeenCalledTimes(1);
		expect(screen.getByText('Once upon')).toBeInTheDocument();
		expect(screen.getAllByText('You stopped this reply.')).toHaveLength(1);
	});

	it('shows an interrupted turn, a failed turn and a lost transcript as a line', async () => {
		vi.spyOn(api, 'chatTurns').mockResolvedValue({ turns: [user('Hello')], before: 0 });
		show('a');
		await stream({ type: 'chat', chat: chat('a', { state: 'interrupted' }) });
		expect(await screen.findByText(/The server stopped during the last turn/)).toBeInTheDocument();
		await stream({ type: 'started', message: 'Again' }, { type: 'ended', chat: chat('a', { state: 'failed', failure: 'engine_error' }), error: 'overloaded' });
		expect(screen.getByText(/Claude Code reported an error/)).toHaveTextContent('overloaded');
		cleanup();
		vi.spyOn(api, 'chatTurns').mockResolvedValue({ turns: [], before: 0 });
		show('b');
		await stream({ type: 'chat', chat: chat('b', { transcriptMissing: true }) });
		expect(await screen.findByText(/The text of this chat is gone/)).toBeInTheDocument();
	});

	it('creates a new chat with its first message', async () => {
		const create = vi.spyOn(api, 'createChat').mockResolvedValue(chat('made', { title: '', turns: 0 }));
		const send = vi.spyOn(api, 'sendChatMessage').mockResolvedValue(chat('made', { state: 'answering' }));
		show();
		expect(FakeEventSource.instances).toHaveLength(0);
		expect(screen.getByRole('heading', { name: 'What do you want to work on?' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
		write('Hello');
		expect(create).not.toHaveBeenCalled();
		fireEvent.keyDown(screen.getByRole('textbox', { name: 'Message' }), { key: 'Enter', shiftKey: true });
		expect(create).not.toHaveBeenCalled();
		fireEvent.keyDown(screen.getByRole('textbox', { name: 'Message' }), { key: 'Enter' });
		await waitFor(() => expect(onCreated).toHaveBeenCalledWith('made'));
		expect(send).toHaveBeenCalledWith('made', 'Hello');
		expect(chats.drafts.has('')).toBe(false);
	});

	it('removes the empty chat of a refused first message and keeps the text', async () => {
		vi.spyOn(api, 'createChat').mockResolvedValue(chat('made', { title: '' }));
		vi.spyOn(api, 'sendChatMessage').mockRejectedValue(new ApiError('Too many chats answer at once.', 'Wait for one to end.'));
		const remove = vi.spyOn(api, 'deleteChat').mockResolvedValue(undefined);
		show();
		write('Hello');
		fireEvent.click(screen.getByRole('button', { name: 'Send' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Too many chats answer at once. Wait for one to end.');
		expect(remove).toHaveBeenCalledWith('made');
		expect(onCreated).not.toHaveBeenCalled();
		expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('Hello');
	});

	it('sends a message once when the person leaves and comes back before the server takes it, and then empties the composer', async () => {
		const create = vi.spyOn(api, 'createChat').mockResolvedValue(chat('made', { title: '' }));
		let accept = (_chat: ReturnType<typeof chat>) => {};
		const send = vi.spyOn(api, 'sendChatMessage').mockImplementation(() => new Promise((resolve) => { accept = resolve; }));
		const left = show();
		write('Hello');
		fireEvent.click(screen.getByRole('button', { name: 'Send' }));
		await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
		left.unmount();
		show();
		expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('Hello');
		expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
		fireEvent.keyDown(screen.getByRole('textbox', { name: 'Message' }), { key: 'Enter' });
		await act(async () => accept(chat('made', { state: 'answering' })));
		expect(create).toHaveBeenCalledTimes(1);
		expect(send).toHaveBeenCalledTimes(1);
		expect(onCreated).toHaveBeenCalledTimes(1);
		expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('');
	});

	it('says why a message was refused also to a person who left and came back, and keeps what they typed since', async () => {
		let refuse = (_error: Error) => {};
		vi.spyOn(api, 'sendChatMessage').mockImplementation(() => new Promise((_resolve, reject) => { refuse = reject; }));
		const left = show('a');
		await stream({ type: 'chat', chat: chat('a', { turns: 0 }) });
		write('Hello');
		fireEvent.click(screen.getByRole('button', { name: 'Send' }));
		await act(async () => undefined);
		left.unmount();
		show('a');
		write('Hello again');
		await act(async () => refuse(new ApiError('Too many chats answer at once.', 'Wait for one to end.')));
		expect(screen.getByRole('alert')).toHaveTextContent('Too many chats answer at once. Wait for one to end.');
		expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('Hello again');
	});

	it.each(['first', 'last'])('keeps a turn that ended while the text of missed turns was on its way, when that text comes %s', async (order) => {
		const missed = [user('First'), claude('One'), user('Second'), claude('Two')];
		const all = [...missed, user('Third'), { role: 'thinking', text: 'A thought' } as ClaudeTurn, claude('Three')];
		const page = (turns: ClaudeTurn[]) => ({ turns, before: 0 });
		const pending: ((page: { turns: ClaudeTurn[]; before: number }) => void)[] = [];
		vi.spyOn(api, 'chatTurns').mockResolvedValueOnce(page([user('First'), claude('One')]))
			.mockImplementationOnce(() => new Promise((resolve) => { pending.push(resolve); }))
			.mockImplementationOnce(() => new Promise((resolve) => { pending.push(resolve); }))
			.mockResolvedValue(page(all));
		show('a');
		await stream({ type: 'chat', chat: chat('a', { turns: 1 }) });
		// The stream was away for the second turn. The third one runs while the page reads the text of the second.
		await stream({ type: 'chat', chat: chat('a', { turns: 2 }) });
		await stream({ type: 'started', message: 'Third' }, { type: 'text', text: 'Three' });
		await stream({ type: 'ended', chat: chat('a', { turns: 3 }) });
		expect(pending).toHaveLength(2);
		const answers = [() => pending[0](page(missed)), () => pending[1](page(all))];
		for (const answer of order === 'first' ? answers : answers.reverse()) await act(async () => answer());
		expect(await screen.findByText('Two')).toBeInTheDocument();
		expect(screen.getByText('Third')).toBeInTheDocument();
		expect(screen.getByText('Three')).toBeInTheDocument();
	});

	it('says that a chat does not exist, and tries again when only the connection is lost', async () => {
		vi.spyOn(api, 'chat').mockRejectedValue(new ApiError('Not found', undefined, undefined, { status: 404 }));
		show('gone');
		await act(async () => FakeEventSource.latest().refuse());
		fireEvent.click(await screen.findByRole('button', { name: 'New chat' }));
		expect(open).toHaveBeenCalledWith('new');
		cleanup();
		vi.spyOn(api, 'chat').mockRejectedValue(new TypeError('Failed to fetch'));
		show('b');
		const opened = FakeEventSource.instances.length;
		await act(async () => FakeEventSource.latest().refuse());
		expect(await screen.findByText(/connection to the server is lost/)).toBeInTheDocument();
		await waitFor(() => expect(FakeEventSource.instances.length).toBe(opened + 1), { timeout: 4000 });
	});

	it('asks for older turns at the start of the list', async () => {
		const turns = vi.spyOn(api, 'chatTurns').mockImplementation((_id, before) => Promise.resolve(before ? { turns: [user('A'), claude('a')], before: 0 } : { turns: [user('B'), claude('b')], before: 2 }));
		show('a');
		await stream({ type: 'chat', chat: chat('a') });
		expect(await screen.findByText('A')).toBeInTheDocument();
		expect(turns.mock.calls.map(([, before]) => before)).toEqual([undefined, 2]);
		expect(screen.getAllByRole('listitem').map((item) => item.querySelector('p')?.textContent)).toEqual(['A', 'a', 'B', 'b']);
	});

	describe('a chat that continues a Claude session', () => {
		const fork = (change: Parameters<typeof chat>[1] = {}) => chat('a', { turns: 0, origin: { session: 's', source: 'desktop' }, ...change });
		const own = [user('From the session'), claude('Its answer'), user('Go on'), claude('Gladly')];
		const texts = () => [...document.querySelectorAll('.agent-turn')].map((turn) => turn.querySelector('p, .agent-turn-text')?.textContent);
		let history: MockInstance<typeof api.claudeSessionTurns>;
		let turns: MockInstance<typeof api.chatTurns>;
		beforeEach(() => {
			history = vi.spyOn(api, 'claudeSessionTurns').mockImplementation(async (_id, before) => (before === 1 ? { turns: [user('Long ago')], before: 0 } : { turns: [user('From the session')], before: 1 }));
			turns = vi.spyOn(api, 'chatTurns').mockResolvedValue({ turns: own, before: 0 });
		});

		it('shows the history of the session until its first turn ended, and its own text after it', async () => {
			show('a');
			await stream({ type: 'chat', chat: fork() });
			await screen.findByText('Long ago');
			expect(history.mock.calls.map(([id, before]) => [id, before])).toEqual([['s', undefined], ['s', 1]]);
			expect(turns).not.toHaveBeenCalled();
			// The history ends with a message that has no answer yet. Nobody stopped a reply in this chat.
			expect(screen.queryByText('You stopped this reply.')).not.toBeInTheDocument();
			expect(document.querySelector('.has-claude-history')).toBeInTheDocument();
			await stream({ type: 'started', message: 'Go on' }, { type: 'text', text: 'Gladly' });
			expect(texts()).toEqual(['Long ago', 'From the session', 'Go on', 'Gladly']);
			await stream({ type: 'ended', chat: fork({ turns: 1 }) });
			expect(turns.mock.calls).toEqual([['a', undefined, expect.anything()]]);
			expect(texts()).toEqual(['From the session', 'Its answer', 'Go on', 'Gladly']);
			expect(history).toHaveBeenCalledTimes(2);
		});

		it('keeps the history and the message of a first turn that was refused', async () => {
			show('a');
			await stream({ type: 'chat', chat: fork() });
			await stream({ type: 'started', message: 'Go on' }, { type: 'ended', chat: fork({ state: 'failed', failure: 'engine_error' }), error: 'No conversation found with session ID: s' });
			expect(texts()).toEqual(['Long ago', 'From the session', 'Go on']);
			expect(screen.getByText(/Claude Code reported an error/)).toHaveTextContent('No conversation found with session ID: s');
			expect(turns).not.toHaveBeenCalled();
			write('Again');
			expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
		});

		it('keeps a stopped first answer, and reads what is older from where the history came from', async () => {
			history.mockImplementation(async (_id, before) => (before ? new Promise(() => undefined) : { turns: [user('From the session')], before: 1 }));
			show('a');
			await stream({ type: 'chat', chat: fork() });
			await stream({ type: 'started', message: 'Go on' }, { type: 'text', text: 'Glad' }, { type: 'ended', chat: fork({ turns: 1 }), stopped: true });
			await stream({ type: 'started', message: 'Once more' }, { type: 'text', text: 'Sure' });
			turns.mockResolvedValue({ turns: [user('Go on'), user('Once more'), claude('Sure')], before: 0 });
			await stream({ type: 'ended', chat: fork({ turns: 2 }) });
			expect(texts()).toEqual(['From the session', 'Go on', 'Glad', 'Once more', 'Sure']);
			expect(history).toHaveBeenLastCalledWith('s', 1);
			expect(turns.mock.calls.every(([, before]) => before === undefined)).toBe(true);
		});

		it('reads its own text when it has had a turn', async () => {
			show('a');
			await stream({ type: 'chat', chat: fork({ turns: 3 }) });
			expect(await screen.findByText('Its answer')).toBeInTheDocument();
			expect(history).not.toHaveBeenCalled();
		});

		it('says so when the session is not in the list any more', async () => {
			history.mockRejectedValue(new ApiError('no Claude session has this id', undefined, undefined, { status: 404 }));
			show('a');
			await stream({ type: 'chat', chat: fork() });
			expect(await screen.findByText(/no longer lists the Claude session/)).toBeInTheDocument();
			write('Go on');
			expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
		});
	});

	describe('the link', () => {
		const at = (minute: number) => `2026-01-01T10:${String(minute).padStart(2, '0')}:00.000Z`;
		const said = [{ ...user('First'), at: at(1) }, { ...claude('One'), at: at(3) }, { ...user('Second'), at: at(5) }, { ...claude('Two'), at: at(7) }];
		const event = (id: number, minute: number, change: Partial<ChatTimelineEvent>): ChatTimelineEvent => ({ id, kind: 'linked', actor: 'person', workspaceId: 'w1', workspaceName: 'Docs', at: at(minute), ...change });
		const lines = () => [...document.querySelectorAll('.agent-turn, .chat-link-line')].map((line) => (line.classList.contains('chat-link-line') ? line.textContent : '·'));

		it('stands between the turns by its time, and only the agent\'s last link has Undo', async () => {
			vi.spyOn(api, 'chatTurns').mockResolvedValue({ turns: said, before: 0 });
			vi.spyOn(api, 'chatTimeline').mockResolvedValue([event(1, 0, {}), event(2, 2, { actor: 'agent' }), event(3, 4, { workspaceName: 'Shop', workspaceId: 'w2' }), event(4, 6, { kind: 'unlinked', actor: undefined, workspaceName: undefined }), event(5, 8, { actor: 'agent' })]);
			show('a');
			await stream({ type: 'chat', chat: chat('a', { workspace: { id: 'w1', name: 'Docs', linkedBy: 'agent' } }) });
			await screen.findAllByRole('button', { name: 'Undo' });
			expect(lines()).toEqual(['·', 'The agent linked this chat to Docs', '·', 'You moved this chat to Shop', '·', 'The linked workspace was removed from Kode Stream, so this chat has no workspace now', '·', 'The agent linked this chat to DocsUndo']);
			fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
			expect(chats.link).toHaveBeenCalledWith('a', null);
		});

		it('leaves out what is older than the turns it has read', async () => {
			vi.spyOn(api, 'chatTurns').mockResolvedValueOnce({ turns: said.slice(2), before: 2 }).mockReturnValue(new Promise(() => undefined));
			vi.spyOn(api, 'chatTimeline').mockResolvedValue([event(2, 2, { actor: 'agent' }), event(3, 6, { kind: 'unlinked' })]);
			show('a');
			await stream({ type: 'chat', chat: chat('a') });
			await screen.findByText(/You removed the link to/);
			expect(lines()).toEqual(['·', 'You removed the link to Docs', '·']);
		});

		it('comes in while the agent answers', async () => {
			vi.spyOn(api, 'chatTurns').mockResolvedValue({ turns: [], before: 0 });
			show('a');
			await stream({ type: 'chat', chat: chat('a') }, { type: 'started', message: 'The docs button', at: at(1) }, { type: 'tool', tool: 'x', text: 'Kode Stream · Link this chat to a workspace', at: at(2) });
			vi.spyOn(api, 'chatTimeline').mockResolvedValue([event(1, 3, { actor: 'agent' })]);
			const linked = chat('a', { state: 'answering', workspace: { id: 'w1', name: 'Docs', linkedBy: 'agent' } });
			await stream({ type: 'link', link: event(1, 3, { actor: 'agent' }), chat: linked, at: at(3) }, { type: 'text', text: 'I linked it.', at: at(4) });
			expect(chats.put).toHaveBeenLastCalledWith(linked);
			await screen.findByRole('button', { name: 'Undo' });
			expect(lines()).toEqual(['·', '·', 'The agent linked this chat to DocsUndo', '·']);
			expect(screen.getByRole('button', { name: 'What this chat may do: Read only' })).toBeInTheDocument();
		});

		it('is made for a new chat before its first message', async () => {
			chats.picked = 'w1';
			const calls: string[] = [];
			vi.spyOn(api, 'createChat').mockImplementation(async (asked) => { calls.push(`create ${asked?.workspaceId} ${asked?.level}`); return chat('n'); });
			vi.spyOn(api, 'sendChatMessage').mockImplementation(async () => { calls.push('send'); return chat('n', { state: 'answering' }); });
			show();
			expect(screen.getByText(/This chat is linked to/)).toHaveTextContent('Docs. It asks you before each edit');
			write('Hello');
			await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })); });
			expect(calls).toEqual(['create w1 ask', 'send']);
			expect(chats.pick).toHaveBeenCalledWith(undefined);
			expect(onCreated).toHaveBeenCalledWith('n');
		});

		it('lets the person read a file that the agent read', async () => {
			vi.spyOn(api, 'chatTurns').mockResolvedValue({ turns: [user('Q'), { role: 'tool', text: 'Read · /work/docs/src/a.ts' }, { role: 'tool', text: 'Read · /etc/hosts' }, claude('A')], before: 0 });
			const file = vi.spyOn(api, 'workspaceFile').mockRejectedValue(new Error('File not found'));
			show('a');
			await stream({ type: 'chat', chat: chat('a', { workspace: { id: 'w1', name: 'Docs', linkedBy: 'person' } }) });
			fireEvent.click(await screen.findByRole('button', { name: 'a.ts' }));
			expect(file).toHaveBeenCalledWith('w1', 'src/a.ts');
			expect(await screen.findByText('File not found')).toBeInTheDocument();
			fireEvent.keyDown(window, { key: 'Escape' });
			expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
			expect(screen.queryByRole('button', { name: 'hosts' })).not.toBeInTheDocument();
		});
	});
});
