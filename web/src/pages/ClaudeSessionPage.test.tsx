import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chat, claudeSession } from '../features/chat/testData';
import { sessionPollMs, withNewest } from '../features/chat/useClaudeSession';
import type { ClaudeSession, ClaudeTurn } from '../lib/types';
import { api, ApiError } from '../shared/api';
import { ClaudeSessionPage } from './ClaudeSessionPage';

const user = (text: string): ClaudeTurn => ({ role: 'user', text });
const claude = (text: string): ClaudeTurn => ({ role: 'assistant', text });
const thought: ClaudeTurn = { role: 'thinking', text: 'A secret thought' };
const gone = () => new ApiError('This session is not in the list.', undefined, undefined, { status: 404, code: 'not_found' });

const onNew = vi.fn();
const put = vi.fn();
const onContinued = vi.fn();
const page = (session?: ClaudeSession) => <ClaudeSessionPage sessionId="a" session={session} chats={{ put }} onContinued={onContinued} onNew={onNew} />;
const pass = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
let visibility: DocumentVisibilityState;
const show = (state: DocumentVisibilityState) => { visibility = state; document.dispatchEvent(new Event('visibilitychange')); };

beforeEach(() => {
	vi.useFakeTimers();
	visibility = 'visible';
	vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
	for (const call of [onNew, put, onContinued]) call.mockReset();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('ClaudeSessionPage', () => {
	it('shows the messages and the tool calls, the source and the directory, and no composer and no thought', async () => {
		vi.spyOn(api, 'claudeSessionTurns').mockResolvedValue({ turns: [user('Look at the cart'), thought, { role: 'tool', text: 'Read · cart.go' }, claude('It is empty')], before: 0 });
		render(page(claudeSession('a', { source: 'cli', directory: '/work/shop' })));
		await pass();
		expect(screen.getByText('Look at the cart')).toBeInTheDocument();
		expect(screen.getByText('It is empty')).toBeInTheDocument();
		expect(screen.getByText('1 tool call')).toBeInTheDocument();
		expect(screen.queryByText(/thought/)).not.toBeInTheDocument();
		expect(screen.getByText('CLI')).toBeInTheDocument();
		expect(screen.getByText('/work/shop')).toBeInTheDocument();
		expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
	});

	it('loads the older turns, past a page that holds thoughts alone', async () => {
		const read = vi.spyOn(api, 'claudeSessionTurns').mockImplementation(async (_id, before) => {
			if (before === undefined) return { turns: [thought, thought], before: 4 };
			return before === 4 ? { turns: [claude('The newer answer'), thought], before: 2 } : { turns: [user('First'), claude('One')], before: 0 };
		});
		render(page(claudeSession('a')));
		await pass();
		// The list has no height here, so the page also asks for what is above the first turn.
		expect(read.mock.calls.map(([, before]) => before)).toEqual([undefined, 4, 2]);
		expect([...document.querySelectorAll('.agent-turn')].map((turn) => turn.textContent)).toEqual(['YouFirst', 'ClaudeOne', 'ClaudeThe newer answer']);
	});

	it('reads the newest turns again while the session runs, and not while the page is hidden', async () => {
		const read = vi.spyOn(api, 'claudeSessionTurns').mockResolvedValue({ turns: [user('Go')], before: 0 });
		const view = render(page(claudeSession('a', { state: 'working' })));
		await pass();
		expect(read).toHaveBeenCalledTimes(1);
		read.mockResolvedValue({ turns: [user('Go'), claude('Done')], before: 0 });
		await pass(sessionPollMs);
		expect(read).toHaveBeenCalledTimes(2);
		expect(screen.getByText('Done')).toBeInTheDocument();
		act(() => show('hidden'));
		await pass(sessionPollMs * 4);
		expect(read).toHaveBeenCalledTimes(2);
		act(() => show('visible'));
		await pass();
		expect(read).toHaveBeenCalledTimes(3);
		// The last lines may come after the last read, so the end of the process asks once more.
		view.rerender(page(claudeSession('a')));
		await pass(sessionPollMs * 4);
		expect(read).toHaveBeenCalledTimes(4);
	});

	it('continues the session in a new chat, and shows its size beside the button', async () => {
		vi.spyOn(api, 'claudeSessionTurns').mockResolvedValue({ turns: [user('Go')], before: 0 });
		const created = chat('new', { turns: 0, origin: { session: 'a', source: 'desktop' } });
		const create = vi.spyOn(api, 'continueClaudeSession').mockRejectedValueOnce(gone()).mockResolvedValue(created);
		render(page(claudeSession('a', { messages: 1234 })));
		await pass();
		expect(screen.getByText('1,234 messages')).toBeInTheDocument();
		const button = screen.getByRole('button', { name: 'Continue in Kode Stream' });
		fireEvent.click(button);
		expect(button).toBeDisabled();
		await pass();
		expect(screen.getByRole('alert')).toHaveTextContent('This session is not in the list.');
		expect(onContinued).not.toHaveBeenCalled();
		fireEvent.click(button);
		await pass();
		expect(create).toHaveBeenLastCalledWith('a');
		expect(put).toHaveBeenCalledWith(created);
		expect(onContinued).toHaveBeenCalledWith('new');
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('says that a session is gone, and stops', async () => {
		const read = vi.spyOn(api, 'claudeSessionTurns').mockRejectedValue(gone());
		render(page());
		await pass(sessionPollMs * 4);
		expect(screen.getByRole('alert')).toHaveTextContent('This session is no longer on this machine.');
		expect(read).toHaveBeenCalledTimes(1);
		fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
		expect(onNew).toHaveBeenCalled();
	});

	it('says so when a session goes while it is open', async () => {
		const read = vi.spyOn(api, 'claudeSessionTurns').mockResolvedValue({ turns: [user('Go')], before: 0 });
		render(page(claudeSession('a', { state: 'open' })));
		await pass();
		read.mockRejectedValue(gone());
		await pass(sessionPollMs);
		expect(screen.getByRole('alert')).toHaveTextContent('This session is no longer on this machine.');
		expect(screen.queryByText('Go')).not.toBeInTheDocument();
	});

	it('tries again when the server does not answer', async () => {
		const read = vi.spyOn(api, 'claudeSessionTurns').mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ turns: [user('Go')], before: 0 });
		render(page(claudeSession('a')));
		await pass();
		expect(screen.getByRole('status')).toHaveTextContent('The page tries again.');
		await pass(sessionPollMs);
		expect(screen.getByText('Go')).toBeInTheDocument();
		await pass(sessionPollMs * 4);
		expect(read).toHaveBeenCalledTimes(2);
	});
});

describe('withNewest', () => {
	const held = { turns: [user('1'), claude('2'), user('3')], before: 10, older: 1 };

	it('adds what is new and keeps the older turns', () => {
		expect(withNewest(held, { turns: [user('3'), claude('4')], before: 12 })).toEqual({ turns: [user('1'), claude('2'), user('3'), claude('4')], before: 10, older: 1 });
		expect(withNewest(held, { turns: [claude('4')], before: 13 }).turns).toHaveLength(4);
	});

	it('is the same object when nothing is new', () => {
		expect(withNewest(held, { turns: [claude('2'), user('3')], before: 11 })).toBe(held);
	});

	it('starts again after a gap, or with another file', () => {
		expect(withNewest(held, { turns: [claude('9')], before: 20 })).toEqual({ turns: [claude('9')], before: 20, older: 0 });
		expect(withNewest(held, { turns: [user('1')], before: 0 })).toEqual({ turns: [user('1')], before: 0, older: 0 });
	});
});
