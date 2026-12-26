import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Chats } from '../features/chat/useChats';
import { FakeEventSource, panesOf } from '../features/chat/testData';
import type { ChatNote, WorkspaceConfig } from '../lib/types';
import { api } from '../shared/api';
import { ChatPage } from './ChatPage';

const workspaces = [{ id: 'w1', name: 'Docs', path: '/work/docs', baselineBranch: 'main', sources: [] }] as unknown as WorkspaceConfig[];
const note = (id: string, change: Partial<ChatNote> = {}): ChatNote => ({ id, x: 20, y: 16, width: 200, height: 120, color: 'yellow', text: '', ...change });
let chats: Chats;

function open(chatId?: string) {
	return render(<ChatPage panes={panesOf([chatId ?? 'new'])} chats={chats} workspaces={workspaces} compose={false} onOpenItem={vi.fn()} />);
}
/** Lets the page read what it asked for, then lets the wait before a save pass. */
const settle = async (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
	vi.useFakeTimers();
	FakeEventSource.instances = [];
	vi.stubGlobal('EventSource', FakeEventSource);
	chats = { list: [], refresh: vi.fn(), put: vi.fn(), rename: vi.fn(), remove: vi.fn(), link: vi.fn(), pick: vi.fn(), pickLevel: vi.fn(), drafts: new Map() };
	vi.spyOn(api, 'chatTimeline').mockResolvedValue([]);
	vi.spyOn(api, 'chatTurns').mockResolvedValue({ turns: [], before: 0 });
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('ChatPage notes', () => {
	it('opens the board of a chat that has notes, and saves the whole board a moment after a change', async () => {
		vi.spyOn(api, 'chatNotes').mockResolvedValue([note('n1', { text: 'Ask about the cart.', color: 'blue' })]);
		const save = vi.spyOn(api, 'saveChatNotes').mockImplementation(async (_id, board) => board);
		open('a');
		await settle();
		const board = within(screen.getByRole('complementary', { name: 'Notes' }));
		const first = within(board.getByRole('group', { name: 'Note 1' }));
		expect(first.getByRole('textbox', { name: 'Text of note 1' })).toHaveValue('Ask about the cart.');
		expect(first.getByRole('button', { name: 'Blue' })).toHaveAttribute('aria-pressed', 'true');

		// A letter does not save. The board goes once, after the person stops.
		fireEvent.change(first.getByRole('textbox', { name: 'Text of note 1' }), { target: { value: 'Ask about the cart, then the order.' } });
		fireEvent.click(first.getByRole('button', { name: 'Pink' }));
		await settle(300);
		expect(save).not.toHaveBeenCalled();
		expect(board.getByRole('status')).toHaveTextContent('Saving the notes…');
		await settle(600);
		expect(save).toHaveBeenCalledTimes(1);
		expect(save).toHaveBeenLastCalledWith('a', [note('n1', { text: 'Ask about the cart, then the order.', color: 'pink' })]);
		expect(board.getByRole('status')).toHaveTextContent('Notes saved');

		// A new note takes the color of the last one, and the keyboard is in it.
		fireEvent.click(board.getByRole('button', { name: 'Note' }));
		const second = within(board.getByRole('group', { name: 'Note 2' }));
		expect(second.getByRole('textbox', { name: 'Text of note 2' })).toHaveFocus();
		expect(second.getByRole('button', { name: 'Pink' })).toHaveAttribute('aria-pressed', 'true');

		// The keyboard moves and resizes a note from its bar, and Delete removes it.
		const grip = first.getByRole('button', { name: 'Move note 1' });
		fireEvent.keyDown(grip, { key: 'ArrowRight' });
		fireEvent.keyDown(grip, { key: 'ArrowDown', shiftKey: true });
		fireEvent.keyDown(second.getByRole('button', { name: 'Move note 2' }), { key: 'Delete' });
		await settle(600);
		expect(save).toHaveBeenLastCalledWith('a', [expect.objectContaining({ id: 'n1', x: 28, y: 16, width: 200, height: 128 })]);
		expect(board.queryByRole('group', { name: 'Note 2' })).not.toBeInTheDocument();
	});

	it('keeps the board closed for a chat without notes until the person asks, and says when a save failed', async () => {
		vi.spyOn(api, 'chatNotes').mockResolvedValue([]);
		const save = vi.spyOn(api, 'saveChatNotes').mockRejectedValueOnce(new Error('offline')).mockImplementation(async (_id, board) => board);
		open('a');
		await settle();
		expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
		const board = within(screen.getByRole('complementary', { name: 'Notes' }));
		expect(board.getByText(/This chat has no notes yet/)).toBeInTheDocument();
		fireEvent.click(board.getByRole('button', { name: 'Note' }));
		fireEvent.change(board.getByRole('textbox', { name: 'Text of note 1' }), { target: { value: 'First' } });
		await settle(600);
		expect(board.getByRole('status')).toHaveTextContent('The notes are not saved. The next change tries again.');
		fireEvent.change(board.getByRole('textbox', { name: 'Text of note 1' }), { target: { value: 'First thought' } });
		await settle(600);
		expect(save).toHaveBeenCalledTimes(2);
		expect(save.mock.calls[1][1]).toEqual([expect.objectContaining({ text: 'First thought', color: 'yellow' })]);
		expect(board.getByRole('status')).toHaveTextContent('Notes saved');

		const toggle = screen.getByRole('button', { name: 'Notes 1 note' });
		expect(toggle).toHaveAttribute('aria-expanded', 'true');
		fireEvent.click(toggle);
		expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
		expect(toggle).toHaveAttribute('aria-expanded', 'false');
	});

	it('lets the person drag the board wider or closed, keeps the width in this browser, and gives the usual width back', async () => {
		// An earlier test closed the board, and the browser keeps that choice.
		localStorage.clear();
		vi.spyOn(api, 'chatNotes').mockResolvedValue([note('n1')]);
		const { container } = open('a');
		await settle();
		const page = container.querySelector<HTMLElement>('.chat-pane-body')!;
		Object.defineProperty(page, 'clientWidth', { value: 1400, configurable: true });
		const board = screen.getByRole('complementary', { name: 'Notes' });
		board.getBoundingClientRect = () => ({ width: 500 }) as DOMRect;
		const asked = () => page.style.getPropertyValue('--chat-stream-asked');
		expect(asked()).toBe('');

		// The handle is on the board's left edge: 200 px to the left is 200 px wider.
		const handle = screen.getByRole('button', { name: 'Resize the notes' });
		fireEvent.pointerDown(handle, { clientX: 900 });
		fireEvent.pointerMove(window, { clientX: 700 });
		expect(asked()).toBe('700px');
		fireEvent.pointerUp(window);
		expect(localStorage.getItem('kodeStream.chatStreamWidth')).toBe('700');

		// The conversation keeps 380 px of the page's 1,400, and the board is never under 360.
		fireEvent.pointerDown(handle, { clientX: 900 });
		fireEvent.pointerMove(window, { clientX: -400 });
		expect(asked()).toBe('1020px');
		fireEvent.pointerMove(window, { clientX: 1100 });
		expect(asked()).toBe('360px');
		// Past the half of that width the board closes, as its button closes it. The drag back opens it again.
		fireEvent.pointerMove(window, { clientX: 1300 });
		expect(screen.queryByRole('complementary', { name: 'Notes' })).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Notes 1 note' })).toHaveAttribute('aria-expanded', 'false');
		fireEvent.pointerMove(window, { clientX: 1100 });
		expect(screen.getByRole('complementary', { name: 'Notes' })).toBeInTheDocument();
		// A board that the drag leaves closed keeps the width it had before the drag.
		fireEvent.pointerMove(window, { clientX: 1300 });
		fireEvent.pointerUp(window);
		expect(screen.queryByRole('complementary', { name: 'Notes' })).not.toBeInTheDocument();
		expect(asked()).toBe('700px');
		expect(localStorage.getItem('kodeStream.chatStreamWidth')).toBe('700');

		fireEvent.click(screen.getByRole('button', { name: 'Notes 1 note' }));
		const again = screen.getByRole('complementary', { name: 'Notes' });
		again.getBoundingClientRect = () => ({ width: 500 }) as DOMRect;
		const handleAgain = screen.getByRole('button', { name: 'Resize the notes' });
		fireEvent.keyDown(handleAgain, { key: 'ArrowLeft' });
		expect(asked()).toBe('524px');
		fireEvent.doubleClick(handleAgain);
		expect(asked()).toBe('');
		expect(localStorage.getItem('kodeStream.chatStreamWidth')).toBeNull();
	});

	it('offers no notes in a chat that the server does not know yet, or when the notes cannot be read', async () => {
		const read = vi.spyOn(api, 'chatNotes').mockRejectedValue(new Error('not found'));
		const { unmount } = open();
		await settle();
		expect(read).not.toHaveBeenCalled();
		expect(screen.queryByRole('button', { name: 'Notes' })).not.toBeInTheDocument();
		unmount();
		open('a');
		await settle();
		fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
		const board = within(screen.getByRole('complementary', { name: 'Notes' }));
		expect(board.getByRole('button', { name: 'Note' })).toBeDisabled();
		expect(board.getByRole('status')).toHaveTextContent('Notes are not available.');
	});
});
