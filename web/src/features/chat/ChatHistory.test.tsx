import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LeftNav } from '../../app/AppNavigation';
import type { Route } from '../../app/router';
import type { Chat } from '../../lib/types';
import { waitingChats } from './chatDisplay';
import { chat, question } from './testData';

afterEach(cleanup);

const list = [chat('a', { title: 'Voucher codes', state: 'answering' }), chat('b', { title: 'Invoice export' })];

function nav({ route = { name: 'workstream' }, chats = { list, waiting: 0 }, collapsed = false }: { route?: Route; chats?: { list?: Chat[]; waiting: number } | null; collapsed?: boolean } = {}) {
	const navigate = vi.fn();
	render(<LeftNav route={route} navigate={navigate} collapsed={collapsed} onToggle={vi.fn()} chats={chats ?? undefined} />);
	return navigate;
}

describe('the Chats section of the left nav', () => {
	it('is not there without the chat capability', () => {
		nav({ chats: null });
		expect(screen.queryByRole('region', { name: 'Chats' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'New chat' })).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Workstream' })).toBeInTheDocument();
	});

	it('puts every chat under No Workspace, and marks the open one and no Workspace item', () => {
		const navigate = nav({ route: { name: 'chat', chatId: 'b' } });
		const section = screen.getByRole('region', { name: 'Chats' });
		expect(within(section).getByRole('button', { name: /^No Workspace/ })).toHaveTextContent('2');
		expect(within(section).getByRole('button', { name: /Invoice export/ })).toHaveAttribute('aria-current', 'page');
		expect(within(section).getByRole('button', { name: /Voucher codes/ })).not.toHaveAttribute('aria-current');
		expect(document.querySelector('.nav-button.active')).toBeNull();
		fireEvent.click(within(section).getByRole('button', { name: /Voucher codes/ }));
		expect(navigate).toHaveBeenLastCalledWith({ name: 'chat', chatId: 'a' });
		fireEvent.click(within(section).getByRole('button', { name: 'New chat' }));
		expect(navigate).toHaveBeenLastCalledWith({ name: 'chat' });
	});

	it('shows a running dot on the chat that answers, and on its group when that is folded', () => {
		nav();
		expect(within(screen.getByRole('button', { name: /Voucher codes/ })).getByRole('img', { name: 'Running' })).toBeInTheDocument();
		expect(screen.getAllByRole('img', { name: 'Running' })).toHaveLength(1);
		fireEvent.click(screen.getByRole('button', { name: /^No Workspace/ }));
		expect(screen.queryByRole('button', { name: /Voucher codes/ })).not.toBeInTheDocument();
		expect(within(screen.getByRole('button', { name: /^No Workspace/ })).getByRole('img', { name: 'Running' })).toBeInTheDocument();
	});

	it('shows the hand on a chat that asks, with what it asks for', () => {
		const asking = [chat('q', { title: 'Rollout', state: 'asking', question: question('q1') }), chat('c', { title: 'Clean up', state: 'asking', question: question('q2', { tool: 'Bash', files: undefined, input: { command: 'make clean' } }) })];
		nav({ chats: { list: asking, waiting: waitingChats(asking) } });
		const row = screen.getByRole('button', { name: /Rollout/ });
		expect(within(row).getByRole('img', { name: 'Waiting on you' })).toBeInTheDocument();
		expect(within(row).queryByRole('img', { name: 'Running' })).not.toBeInTheDocument();
		expect(row).toHaveTextContent('Asks to edit plan.md');
		expect(screen.getByRole('button', { name: /Clean up/ })).toHaveTextContent('Asks to run a command');
		expect(screen.getByTitle('2 waiting on you')).toBeInTheDocument();
	});

	it('shows the hand before the dot, with what the task waits for or does', () => {
		const tasks = [
			chat('w', { title: 'Invoice export', state: 'answering', tasks: [{ id: 't1', key: 'REQ-1', stage: 'implement', working: true }, { id: 't2', key: 'REQ-2', gate: 'plan', stage: 'plan_approval' }] }),
			chat('r', { title: 'Voucher codes', tasks: [{ id: 't3', key: 'REQ-3', stage: 'implement', working: true }] }),
			chat('d', { title: 'Old wish', tasks: [{ id: 't4' }] })
		];
		nav({ chats: { list: tasks, waiting: waitingChats(tasks) } });
		const waits = screen.getByRole('button', { name: /Invoice export/ });
		expect(within(waits).getByRole('img', { name: 'Waiting on you' })).toBeInTheDocument();
		expect(within(waits).queryByRole('img', { name: 'Running' })).not.toBeInTheDocument();
		expect(waits).toHaveTextContent('REQ-2 waits for your approval');
		const works = screen.getByRole('button', { name: /Voucher codes/ });
		expect(within(works).getByRole('img', { name: 'Running' })).toBeInTheDocument();
		expect(works).toHaveTextContent('REQ-3 · Build');
		expect(within(screen.getByRole('button', { name: /Old wish/ })).queryByRole('img')).not.toBeInTheDocument();
		expect(screen.getByTitle('1 waiting on you')).toBeInTheDocument();
		const group = screen.getByRole('button', { name: /^No Workspace/ });
		fireEvent.click(group);
		expect(within(group).getByRole('img', { name: 'Waiting on you' })).toBeInTheDocument();
		expect(within(group).queryByRole('img', { name: 'Running' })).not.toBeInTheDocument();
	});

	it('filters by title, and Escape clears the filter', () => {
		nav();
		const filter = screen.getByRole('searchbox', { name: 'Search chats' });
		fireEvent.change(filter, { target: { value: 'VOUCHER' } });
		expect(screen.getByRole('button', { name: /Voucher codes/ }).querySelector('mark')).toHaveTextContent('Voucher');
		expect(screen.queryByRole('button', { name: /Invoice export/ })).not.toBeInTheDocument();
		fireEvent.change(filter, { target: { value: 'tax' } });
		expect(screen.getByText('No chat matches “tax”.')).toBeInTheDocument();
		fireEvent.keyDown(filter, { key: 'Escape' });
		expect(screen.getByRole('button', { name: /Invoice export/ })).toBeInTheDocument();
	});

	it('groups the chats by workspace, each group folding, and unfolds the group the open chat moves to', () => {
		const shop = { id: 'w2', name: 'Shop', linkedBy: 'agent' as const };
		const docs = { id: 'w1', name: 'Docs', linkedBy: 'person' as const };
		const chats = [chat('a', { title: 'Voucher codes', workspace: shop, state: 'answering' }), chat('b', { title: 'Invoice export', workspace: docs }), chat('c', { title: 'An idea' })];
		const show = (list: Chat[]) => <LeftNav route={{ name: 'chat', chatId: 'c' }} navigate={vi.fn()} collapsed={false} onToggle={vi.fn()} chats={{ list, waiting: 0 }} />;
		const view = render(show(chats));
		const heads = () => screen.getAllByRole('button', { expanded: undefined }).filter((button) => button.classList.contains('chat-group-head')).map((button) => button.querySelector('.chat-group-name')?.textContent);
		expect(heads()).toEqual(['No Workspace', 'Docs', 'Shop']);
		fireEvent.click(screen.getByRole('button', { name: /^Shop/ }));
		expect(screen.queryByRole('button', { name: /Voucher codes/ })).not.toBeInTheDocument();
		expect(within(screen.getByRole('button', { name: /^Shop/ })).getByRole('img', { name: 'Running' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: /Invoice export/ })).toBeInTheDocument();
		view.rerender(show(chats.map((item) => (item.id === 'c' ? { ...item, workspace: shop } : item))));
		expect(screen.getByText('No chats here')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: /^Shop/ })).toHaveAttribute('aria-expanded', 'true');
		expect(screen.getByRole('button', { name: /Voucher codes/ })).toBeInTheDocument();
		fireEvent.change(screen.getByRole('searchbox', { name: 'Search chats' }), { target: { value: 'invoice' } });
		expect(heads()).toEqual(['Docs']);
	});

	it('is two buttons when collapsed, and shows a count only when a chat waits', () => {
		const navigate = nav({ collapsed: true });
		expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
		expect(document.querySelector('.chat-waiting-count')).toBeNull();
		fireEvent.click(screen.getByRole('button', { name: 'Chats' }));
		expect(navigate).toHaveBeenLastCalledWith({ name: 'chat', chatId: 'a' });
		fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
		expect(navigate).toHaveBeenLastCalledWith({ name: 'chat' });
		cleanup();
		nav({ collapsed: true, chats: { list, waiting: 2 } });
		expect(screen.getByRole('button', { name: 'Chats, 2 waiting on you' })).toBeInTheDocument();
	});
});
