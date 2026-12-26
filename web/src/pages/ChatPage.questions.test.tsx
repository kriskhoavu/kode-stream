import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openRuntimeContext, RuntimeContextProvider } from '../app/runtimeCapabilities';
import type { Chats } from '../features/chat/useChats';
import { chat, FakeEventSource, question } from '../features/chat/testData';
import type { Chat, WorkspaceConfig } from '../lib/types';
import { api, ApiError } from '../shared/api';
import { ChatPage } from './ChatPage';

const workspaces = [
	{ id: 'w1', name: 'Docs', path: '/work/docs', baselineBranch: 'main', sources: [] },
	{ id: 'w2', name: 'Server', path: '/data/server', baselineBranch: 'main', accessMode: 'hosted', sources: [] }
] as unknown as WorkspaceConfig[];
const linked = (change: Partial<Chat> = {}) => chat('a', { level: 'ask', workspace: { id: 'w1', name: 'Docs', linkedBy: 'person' }, ...change });
let chats: Chats;

function open(chatId?: string, ai = true) {
	return render(<RuntimeContextProvider value={{ ...openRuntimeContext, capabilities: { ...openRuntimeContext.capabilities, ai } }}><ChatPage chatId={chatId} chats={chats} workspaces={workspaces} focusComposer={false} onCreated={vi.fn()} onNew={vi.fn()} onOpenItem={vi.fn()} /></RuntimeContextProvider>);
}
const stream = async (...events: Parameters<FakeEventSource['send']>) => act(async () => FakeEventSource.latest().send(...events));
const card = (name: string | RegExp) => within(screen.getByRole('region', { name }));

beforeEach(() => {
	FakeEventSource.instances = [];
	vi.stubGlobal('EventSource', FakeEventSource);
	chats = { list: [], refresh: vi.fn(), put: vi.fn(), rename: vi.fn(), remove: vi.fn(), link: vi.fn(), pick: vi.fn(), pickLevel: vi.fn(), drafts: new Map() };
	vi.spyOn(api, 'chatNotes').mockResolvedValue([]);
	vi.spyOn(api, 'chatTimeline').mockResolvedValue([]);
	vi.spyOn(api, 'chatTurns').mockResolvedValue({ turns: [], before: 0 });
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('a question of the agent', () => {
	const asks = async (change = {}) => {
		open('a');
		const asked = question('q1', change);
		await stream({ type: 'chat', chat: linked() }, { type: 'started', message: 'Add the rollout', at: '2026-01-01T00:00:01.000Z' }, { type: 'tool', tool: asked.tool, text: 'Edit · plan.md', at: '2026-01-01T00:00:02.000Z' }, { type: 'question', question: asked, chat: linked({ state: 'asking', question: asked }), at: '2026-01-01T00:00:02.000Z' });
	};

	it('shows an edit with its file and its change, and keeps the answer', async () => {
		const answer = vi.spyOn(api, 'answerQuestion').mockResolvedValue(linked({ state: 'answering' }));
		await asks();
		const edit = card('Claude asks to edit a file');
		expect(edit.getByText('plans/P-1/plan.md')).toBeInTheDocument();
		expect(edit.getByText(/2 lines added, 1 line removed/)).toBeInTheDocument();
		expect(edit.queryByText(/A flag/)).not.toBeInTheDocument();
		fireEvent.click(edit.getByRole('button', { name: 'Show the change' }));
		expect(edit.getByText(/\+ A flag/)).toBeInTheDocument();
		expect(edit.getByText(/- To do/)).toBeInTheDocument();
		expect(screen.getByText('Claude asks for your permission.')).toBeInTheDocument();
		await act(async () => { fireEvent.click(edit.getByRole('button', { name: 'Allow in this chat' })); });
		expect(answer).toHaveBeenCalledWith('a', 'q1', 'allow_chat');
		// The buttons stay held until the stream says what became of the question.
		expect(edit.getByRole('button', { name: 'Allow' })).toBeDisabled();
		await stream({ type: 'answered', answer: { questionId: 'q1', decision: 'allow_chat' }, chat: linked({ state: 'answering' }) }, { type: 'text', text: 'Done.', at: '2026-01-01T00:00:09.000Z' }, { type: 'ended', chat: linked() });
		expect(card('Claude asks to edit a file').getByText('You allowed it, and later edits in this chat.')).toBeInTheDocument();
		expect(edit.queryByRole('button', { name: 'Deny' })).not.toBeInTheDocument();
	});

	it('shows the command of a shell call, which is allowed once at most', async () => {
		const answer = vi.spyOn(api, 'answerQuestion').mockResolvedValue(linked({ state: 'answering' }));
		await asks({ tool: 'Bash', text: 'Clean the build', files: undefined, input: { command: 'rm -rf build', description: 'Clean the build' }, allowChat: false });
		const command = card('Claude asks to run a command');
		expect(command.getByText('rm -rf build')).toBeInTheDocument();
		expect(command.getByText('Clean the build')).toBeInTheDocument();
		expect(command.queryByRole('button', { name: 'Allow in this chat' })).not.toBeInTheDocument();
		expect(command.queryByRole('button', { name: 'Show the change' })).not.toBeInTheDocument();
		await act(async () => { fireEvent.click(command.getByRole('button', { name: 'Deny' })); });
		expect(answer).toHaveBeenCalledWith('a', 'q1', 'deny');
	});

	it('says that nobody answered in time, and that a stopped reply left it open', async () => {
		await asks();
		await stream({ type: 'answered', answer: { questionId: 'q1', decision: 'deny', timedOut: true }, chat: linked({ state: 'answering' }) }, { type: 'question', question: question('q2', { tool: 'Write' }), chat: linked({ state: 'asking' }), at: '2026-01-01T00:00:05.000Z' });
		expect(card('Claude asks to edit a file').getByText('Nobody answered in time, so it counted as a no.')).toBeInTheDocument();
		await stream({ type: 'ended', chat: linked(), stopped: true });
		expect(card('Claude asks to write a file').getByText('The reply ended before you answered.')).toBeInTheDocument();
	});

	it('gives the buttons back when the server refuses the answer', async () => {
		vi.spyOn(api, 'answerQuestion').mockRejectedValue(new ApiError('this question is no longer open'));
		await asks();
		await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Allow' })); });
		expect(screen.getByRole('alert')).toHaveTextContent('this question is no longer open');
		expect(screen.getByRole('button', { name: 'Allow' })).toBeEnabled();
	});

	it('is drawn from the chat when the page loads while it asks', async () => {
		open('a');
		await stream({ type: 'chat', chat: linked({ state: 'asking', question: question('q1') }) });
		expect(card('Claude asks to edit a file').getByRole('button', { name: 'Allow' })).toBeEnabled();
		expect(screen.getByRole('button', { name: 'Stop the reply' })).toBeInTheDocument();
	});
});

describe('the level of a chat', () => {
	const picker = () => screen.getByRole('button', { name: /^What this chat may do/ });
	const level = (name: RegExp) => screen.getByRole('menuitemradio', { name });

	it('changes between turns', async () => {
		const set = vi.spyOn(api, 'setChatLevel').mockResolvedValue(linked({ level: 'plan' }));
		open('a');
		await stream({ type: 'chat', chat: linked() });
		expect(picker()).toHaveTextContent('Ask before edits');
		fireEvent.click(picker());
		expect(level(/^Ask before edits/)).toHaveAttribute('aria-checked', 'true');
		await act(async () => { fireEvent.click(level(/^Plan/)); });
		expect(set).toHaveBeenCalledWith('a', 'plan');
		expect(chats.put).toHaveBeenLastCalledWith(linked({ level: 'plan' }));
	});

	it('is fixed while the chat answers', async () => {
		open('a');
		await stream({ type: 'chat', chat: linked({ state: 'answering' }) }, { type: 'started', message: 'Hello' });
		fireEvent.click(picker());
		expect(level(/^Edit/)).toBeDisabled();
		expect(level(/^Read only/)).toHaveTextContent('Wait for the answer, or stop it.');
	});

	it('is Read only without a workspace, and says why', () => {
		open();
		expect(picker()).toHaveTextContent('Read only');
		fireEvent.click(picker());
		expect(level(/^Ask before edits/)).toBeDisabled();
		expect(level(/^Ask before edits/)).toHaveTextContent('Link a workspace first.');
	});

	it.each([
		['a server without agents', 'w1', false, 'A chat only reads on this server.'],
		['a hosted workspace', 'w2', true, 'The server owns this workspace']
	])('is Read only on %s', (_, picked, ai, reason) => {
		chats.picked = picked;
		open(undefined, ai);
		expect(picker()).toHaveTextContent('Read only');
		fireEvent.click(picker());
		expect(level(/^Edit/)).toHaveTextContent(reason);
		expect(level(/^Edit/)).toBeDisabled();
	});

	it('is picked for a new chat before its first message', async () => {
		chats.picked = 'w1';
		open();
		fireEvent.click(picker());
		fireEvent.click(level(/^Edit/));
		expect(chats.pickLevel).toHaveBeenCalledWith('edit');
	});
});
