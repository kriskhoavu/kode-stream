import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '../../shared/api';
import { chat } from '../chat/testData';
import { task } from '../harness/testData';
import { TaskChatRow } from './TaskChatRow';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const request = task('REQ-3', { channel: 'chat' });

describe('the chat that created a task', () => {
	it('shows with Open chat', async () => {
		vi.spyOn(api, 'taskChat').mockResolvedValue(chat('a', { title: 'Invoice export' }));
		const onOpenChat = vi.fn();
		render(<TaskChatRow task={request} onOpenChat={onOpenChat} />);
		expect(await screen.findByText('Invoice export')).toBeInTheDocument();
		expect(screen.getByText(/^Chat · Claude Code · created REQ-3 · last message/)).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
		expect(onOpenChat).toHaveBeenCalledWith('a');
	});

	it('has no row for a deleted chat, and asks only for a task that came from one', async () => {
		const taskChat = vi.spyOn(api, 'taskChat').mockRejectedValue(new ApiError('not found', undefined, undefined, { status: 404 }));
		const { container, rerender } = render(<TaskChatRow task={request} onOpenChat={vi.fn()} />);
		await act(async () => undefined);
		expect(container).toBeEmptyDOMElement();
		rerender(<TaskChatRow task={task('PM-1', { channel: 'dashboard' })} onOpenChat={vi.fn()} />);
		expect(taskChat).toHaveBeenCalledTimes(1);
	});
});
