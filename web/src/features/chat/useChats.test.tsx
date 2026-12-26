import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LeftNav } from '../../app/AppNavigation';
import { api } from '../../shared/api';
import { conversationList } from './conversations';
import { chat, panesOf } from './testData';
import { idlePollMs, useChats } from './useChats';

beforeEach(() => { localStorage.clear(); vi.useFakeTimers(); });
afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

function Nav() {
	const { list, problem } = useChats(true);
	return <LeftNav route={{ name: 'workstream' }} navigate={vi.fn()} collapsed={false} onToggle={vi.fn()} conversations={{ list: list && conversationList(list), problem, waiting: 0, panes: panesOf([], { onPage: false }) }} />;
}
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

it('says why the first read failed where the list stands, reads again by itself, and keeps a list that it has', async () => {
	const read = vi.spyOn(api, 'chats').mockRejectedValueOnce(new Error('The database is locked')).mockResolvedValueOnce([chat('a')]).mockRejectedValue(new Error('Gone'));
	render(<Nav />);
	expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	await pass(0);
	expect(screen.getByRole('alert')).toHaveTextContent('The conversations did not load: The database is locked. Kode Stream tries again every few seconds.');
	await pass(idlePollMs);
	expect(read).toHaveBeenCalledTimes(2);
	expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	expect(screen.getByText('Chat a')).toBeInTheDocument();
	await pass(idlePollMs);
	expect(read).toHaveBeenCalledTimes(3);
	expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	expect(screen.getByText('Chat a')).toBeInTheDocument();
});
