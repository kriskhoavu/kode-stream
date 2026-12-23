import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LeftNav } from '../../app/AppNavigation';
import type { Route } from '../../app/router';
import type { ClaudeSession } from '../../lib/types';
import { api } from '../../shared/api';
import { chat, claudeSession } from './testData';
import { useClaudeSessions } from './useClaudeSessions';
import { idlePollMs } from './useChats';

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const shop = { id: 'w2', name: 'Shop' };
const docs = { id: 'w1', name: 'Docs' };
const list = [
	claudeSession('a', { title: 'Garden notes', source: 'cli', directory: '/home/garden' }),
	claudeSession('b', { title: 'Cart work', workspace: shop, state: 'working' }),
	claudeSession('c', { title: 'Release page', workspace: docs, state: 'open' }),
	claudeSession('d', { title: '', workspace: shop })
];

function Nav({ route, sessions, collapsed, navigate }: { route: Route; sessions?: ClaudeSession[]; collapsed: boolean; navigate: (route: Route) => void }) {
	const [open, setOpen] = useState(false);
	return <LeftNav route={route} navigate={navigate} collapsed={collapsed} onToggle={vi.fn()} chats={{ list: [chat('x', { title: 'Voucher codes' })], waiting: 0 }} claudeSessions={{ list: sessions, open, setOpen }} />;
}

function nav({ route = { name: 'workstream' }, sessions = list, collapsed = false }: { route?: Route; sessions?: ClaudeSession[]; collapsed?: boolean } = {}) {
	const navigate = vi.fn();
	render(<Nav route={route} sessions={sessions} collapsed={collapsed} navigate={navigate} />);
	return navigate;
}

const section = () => within(screen.getByRole('region', { name: 'Claude sessions' }));
const head = () => section().getByRole('button', { name: /^Claude sessions/ });
const row = (name: RegExp) => section().getByRole('button', { name });

describe('the Claude sessions section of the left nav', () => {
	it('is collapsed at first and shows its count', () => {
		nav();
		expect(head()).toHaveAttribute('aria-expanded', 'false');
		expect(head()).toHaveTextContent('4');
		expect(section().queryByRole('button', { name: /Cart work/ })).not.toBeInTheDocument();
	});

	it('groups the sessions by workspace, with Other folders last', () => {
		nav();
		fireEvent.click(head());
		expect([...document.querySelectorAll('.claude-sessions .chat-group-name')].map((name) => name.textContent)).toEqual(['Docs', 'Shop', 'Other folders']);
		expect(row(/^Shop/)).toHaveTextContent('2');
		fireEvent.click(row(/^Shop/));
		expect(section().queryByRole('button', { name: /Cart work/ })).not.toBeInTheDocument();
		expect(row(/Garden notes/)).toBeInTheDocument();
	});

	it('shows the source and the state as words, and never the running dot', () => {
		nav();
		fireEvent.click(head());
		expect(row(/Cart work/)).toHaveTextContent(/Desktop.*Working/);
		expect(row(/Release page/)).toHaveTextContent(/Desktop.*Open/);
		expect(row(/Garden notes/)).toHaveTextContent('CLI');
		expect(row(/Garden notes/)).not.toHaveTextContent(/Working|Open/);
		expect(row(/Untitled session/)).toBeInTheDocument();
		expect(section().queryByRole('img')).not.toBeInTheDocument();
		fireEvent.click(row(/^Shop/));
		expect(section().queryByRole('img')).not.toBeInTheDocument();
	});

	it('opens a session, and marks the open one and no chat', () => {
		const navigate = nav({ route: { name: 'claude-session', sessionId: 'c' } });
		fireEvent.click(head());
		expect(row(/Release page/)).toHaveAttribute('aria-current', 'page');
		expect(screen.getAllByRole('button', { current: 'page' })).toHaveLength(1);
		fireEvent.click(row(/Cart work/));
		expect(navigate).toHaveBeenLastCalledWith({ name: 'claude-session', sessionId: 'b' });
	});

	it('is searched with the chats, also while it is collapsed', () => {
		nav();
		const filter = screen.getByRole('searchbox', { name: 'Search chats' });
		fireEvent.change(filter, { target: { value: 'CART' } });
		expect(row(/Cart work/).querySelector('mark')).toHaveTextContent('Cart');
		expect(head()).toHaveTextContent('1');
		expect(section().queryByRole('button', { name: /Release page/ })).not.toBeInTheDocument();
		fireEvent.change(filter, { target: { value: 'voucher' } });
		expect(screen.queryByRole('region', { name: 'Claude sessions' })).not.toBeInTheDocument();
		fireEvent.change(filter, { target: { value: '' } });
		expect(head()).toHaveAttribute('aria-expanded', 'false');
	});

	it('puts a session under the session that started it, in the group of that session', () => {
		const family = [
			claudeSession('kid', { title: 'Write the docs', parentId: 'top', directory: '/tmp/elsewhere' }),
			claudeSession('top', { title: 'Plan the release', workspace: shop }),
			claudeSession('grandkid', { title: 'Check a link', parentId: 'kid', workspace: shop }),
			claudeSession('lost', { title: 'Its parent is gone', parentId: 'unlisted', workspace: shop })
		];
		nav({ sessions: family });
		fireEvent.click(head());
		expect([...document.querySelectorAll('.claude-sessions .chat-group-name')].map((name) => name.textContent)).toEqual(['Shop']);
		expect(row(/^Shop/)).toHaveTextContent('4');
		// The sessions that a session started are folded at first.
		expect(section().queryByRole('button', { name: /^Write the docs/ })).not.toBeInTheDocument();
		expect(section().getByRole('button', { name: 'Sessions started from Plan the release' })).toHaveAttribute('aria-expanded', 'false');
		// The session that started others comes first: the newest of them was active last.
		expect([...document.querySelectorAll('.claude-sessions .chat-group > ul > li > .chat-item .chat-item-title')].map((title) => title.textContent)).toEqual(['Plan the release', 'Its parent is gone']);

		fireEvent.click(section().getByRole('button', { name: 'Sessions started from Plan the release' }));
		const top = row(/^Plan the release/).closest('li') as HTMLElement;
		expect(within(top).getByRole('button', { name: /^Write the docs/ })).toBeInTheDocument();
		expect(within(top).queryByRole('button', { name: /^Check a link/ })).not.toBeInTheDocument();
		expect(within(top).queryByRole('button', { name: /^Its parent is gone/ })).not.toBeInTheDocument();
		fireEvent.click(section().getByRole('button', { name: 'Sessions started from Write the docs' }));
		expect(within(within(top).getByRole('button', { name: /^Write the docs/ }).closest('li') as HTMLElement).getByRole('button', { name: /^Check a link/ })).toBeInTheDocument();

		fireEvent.click(section().getByRole('button', { name: 'Sessions started from Plan the release' }));
		expect(section().queryByRole('button', { name: /^Write the docs/ })).not.toBeInTheDocument();
		expect(row(/^Plan the release/)).toBeInTheDocument();
	});

	it('unfolds what is above the open session, and shows a found session without the one above it', () => {
		const family = [claudeSession('top', { title: 'Plan the release', workspace: shop }), claudeSession('kid', { title: 'Write the docs', parentId: 'top', workspace: shop })];
		const navigate = vi.fn();
		const view = render(<Nav route={{ name: 'workstream' }} sessions={family} collapsed={false} navigate={navigate} />);
		fireEvent.click(head());
		expect(section().queryByRole('button', { name: /^Write the docs/ })).not.toBeInTheDocument();
		view.rerender(<Nav route={{ name: 'claude-session', sessionId: 'kid' }} sessions={family} collapsed={false} navigate={navigate} />);
		expect(row(/^Write the docs/)).toHaveAttribute('aria-current', 'page');

		fireEvent.change(screen.getByRole('searchbox', { name: 'Search chats' }), { target: { value: 'docs' } });
		expect(row(/^Write the docs/)).toBeInTheDocument();
		expect(section().queryByRole('button', { name: /Plan the release/ })).not.toBeInTheDocument();
	});

	it('says that there is none, and has no place in the collapsed left nav', () => {
		nav({ sessions: [] });
		fireEvent.click(head());
		expect(section().getByText('No Claude session in the last 14 days')).toBeInTheDocument();
		cleanup();
		nav({ collapsed: true, route: { name: 'claude-session', sessionId: 'c' } });
		expect(screen.queryByRole('region', { name: 'Claude sessions' })).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Chats' })).toHaveClass('active');
	});
});

describe('useClaudeSessions', () => {
	it('reads once for the count, and polls only while someone sees the list', async () => {
		vi.useFakeTimers();
		const read = vi.spyOn(api, 'claudeSessions').mockResolvedValue(list);
		const hook = renderHook(({ enabled, navShown, pageOpen }) => useClaudeSessions(enabled, { navShown, pageOpen }), { initialProps: { enabled: false, navShown: true, pageOpen: false } });
		const pass = () => act(async () => { await vi.advanceTimersByTimeAsync(idlePollMs); });
		await pass();
		expect(read).not.toHaveBeenCalled();
		hook.rerender({ enabled: true, navShown: true, pageOpen: false });
		await pass();
		expect(read).toHaveBeenCalledTimes(1);
		expect(hook.result.current.list).toHaveLength(4);
		act(() => hook.result.current.setOpen(true));
		expect(read).toHaveBeenCalledTimes(2);
		await pass();
		expect(read).toHaveBeenCalledTimes(3);
		hook.rerender({ enabled: true, navShown: false, pageOpen: false });
		await pass();
		expect(read).toHaveBeenCalledTimes(3);
		hook.rerender({ enabled: true, navShown: false, pageOpen: true });
		await pass();
		expect(read).toHaveBeenCalledTimes(5);
	});
});
