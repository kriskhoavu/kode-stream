import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LeftNav } from '../../app/AppNavigation';
import type { Route } from '../../app/router';
import type { Chat, ClaudeSession } from '../../lib/types';
import { waitingChats } from './chatDisplay';
import { conversationList } from './conversations';
import { chat, claudeSession, question } from './testData';

beforeEach(() => localStorage.clear());
afterEach(cleanup);

const shop = { id: 'w2', name: 'Shop' };
const chats = [chat('a', { title: 'Voucher codes', state: 'answering' }), chat('b', { title: 'Invoice export', workspace: { ...shop, linkedBy: 'person' } })];
const sessions = [claudeSession('s', { title: 'Garden notes', source: 'cli', state: 'working', directory: '/home/garden' }), claudeSession('o', { title: 'Cart work', workspace: shop, state: 'open' })];

interface Shown { route?: Route; chats?: Chat[]; sessions?: ClaudeSession[]; workspace?: { id: string; name: string }; collapsed?: boolean }

function nav(change: Shown = {}) {
	const navigate = vi.fn();
	const draw = ({ route = { name: 'workstream' }, workspace, collapsed = false, ...lists }: Shown) => {
		const own = 'chats' in lists ? lists.chats : chats;
		return <LeftNav route={route} navigate={navigate} activeWorkspace={workspace} collapsed={collapsed} onToggle={vi.fn()} conversations={{ list: own && conversationList(own, lists.sessions ?? sessions), waiting: waitingChats(own) }} />;
	};
	const view = render(draw(change));
	return { navigate, show: (next: Shown) => view.rerender(draw(next)) };
}

const section = () => within(screen.getByRole('region', { name: 'Conversations' }));
const row = (name: RegExp) => section().getByRole('button', { name });
const band = (name: string) => within(section().getByRole('region', { name }));
const bandNames = () => [...document.querySelectorAll('.conversations-band')].map((element) => element.getAttribute('aria-label'));
const titles = () => [...document.querySelectorAll('.conversation-title')].map((title) => title.textContent);
const find = (value: string) => fireEvent.change(section().getByRole('searchbox', { name: 'Find a conversation' }), { target: { value } });

describe('the Conversations section of the left nav', () => {
	it('is not there without the chat capability', () => {
		render(<LeftNav route={{ name: 'workstream' }} navigate={vi.fn()} collapsed={false} onToggle={vi.fn()} />);
		expect(screen.queryByRole('region', { name: 'Conversations' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'New chat' })).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Workstream' })).toBeInTheDocument();
	});

	it('lists chats and Claude sessions together in bands, without a band that has no row', () => {
		const { show } = nav();
		expect(bandNames()).toEqual(['Working', 'Recent']);
		expect(band('Working').getAllByRole('button')).toHaveLength(2);
		expect(band('Recent').getAllByRole('button')).toHaveLength(2);
		show({ chats: [chat('q', { title: 'Rollout', state: 'asking' })], sessions: [] });
		expect(bandNames()).toEqual(['Needs you']);
	});

	it('marks where each conversation started', () => {
		nav();
		expect(within(row(/Voucher codes/)).getByRole('img', { name: 'Kode Stream' })).toBeInTheDocument();
		expect(within(row(/Garden notes/)).getByRole('img', { name: 'Claude CLI' })).toBeInTheDocument();
		expect(within(row(/Cart work/)).getByRole('img', { name: 'Claude Desktop' })).toBeInTheDocument();
	});

	it('shows the state of a conversation, and its age when it has none', () => {
		nav();
		expect(within(row(/Voucher codes/)).getByRole('img', { name: 'Working' })).toBeInTheDocument();
		expect(within(row(/Garden notes/)).getByRole('img', { name: 'Working' })).toBeInTheDocument();
		expect(row(/Garden notes/)).toHaveTextContent('/home/garden');
		expect(within(row(/Cart work/)).getByRole('img', { name: 'Open' })).toBeInTheDocument();
		expect(row(/Cart work/)).not.toHaveTextContent('/work/o');
		expect(within(row(/Invoice export/)).getAllByRole('img')).toHaveLength(1);
		expect(row(/Invoice export/)).toHaveTextContent(/ d$/);
	});

	it('shows the hand on a chat that asks or whose task waits, with what it waits for', () => {
		nav({ sessions: [], chats: [
			chat('q', { title: 'Rollout', state: 'asking', question: question('q1') }),
			chat('c', { title: 'Clean up', state: 'asking', question: question('q2', { tool: 'Bash', files: undefined, input: { command: 'make clean' } }) }),
			chat('w', { title: 'Invoice export', state: 'answering', tasks: [{ id: 't1', key: 'REQ-1', stage: 'implement', working: true }, { id: 't2', key: 'REQ-2', gate: 'plan', stage: 'plan_approval' }] }),
			chat('r', { title: 'Voucher codes', tasks: [{ id: 't3', key: 'REQ-3', stage: 'implement', working: true }] })
		] });
		expect(band('Needs you').getAllByRole('img', { name: 'Needs you' })).toHaveLength(3);
		expect(band('Needs you').queryByRole('img', { name: 'Working' })).not.toBeInTheDocument();
		expect(row(/Rollout/)).toHaveTextContent('Asks to edit plan.md');
		expect(row(/Clean up/)).toHaveTextContent('Asks to run a command');
		expect(row(/Invoice export/)).toHaveTextContent('REQ-2 waits for your approval');
		expect(band('Working').getByRole('button')).toHaveTextContent('REQ-3 · Build');
	});

	it('opens a chat, a Claude session and a new chat, and marks the one on the page', () => {
		const { navigate, show } = nav({ route: { name: 'chat', chatId: 'b' } });
		expect(screen.getAllByRole('button', { current: 'page' })).toEqual([row(/Invoice export/)]);
		expect(document.querySelector('.nav-button.active')).toBeNull();
		fireEvent.click(row(/Voucher codes/));
		expect(navigate).toHaveBeenLastCalledWith({ name: 'chat', chatId: 'a' });
		fireEvent.click(row(/Cart work/));
		expect(navigate).toHaveBeenLastCalledWith({ name: 'claude-session', sessionId: 'o' });
		fireEvent.click(section().getByRole('button', { name: 'New chat' }));
		expect(navigate).toHaveBeenLastCalledWith({ name: 'chat' });
		show({ route: { name: 'claude-session', sessionId: 'o' } });
		expect(screen.getAllByRole('button', { current: 'page' })).toEqual([row(/Cart work/)]);
	});

	it('switches between the selected workspace and Everywhere, and keeps the choice', () => {
		const { show } = nav({ workspace: shop });
		const scope = () => within(section().getByRole('group', { name: 'Scope' }));
		expect(scope().getByRole('button', { name: 'Everywhere' })).toHaveAttribute('aria-pressed', 'true');
		expect(titles()).toHaveLength(4);
		fireEvent.click(scope().getByRole('button', { name: 'Shop' }));
		expect(titles().sort()).toEqual(['Cart work', 'Invoice export']);
		show({ workspace: { id: 'w3', name: 'Docs' } });
		expect(section().getByText('No conversation in Docs')).toBeInTheDocument();
		cleanup();
		nav({ workspace: shop });
		expect(scope().getByRole('button', { name: 'Shop' })).toHaveAttribute('aria-pressed', 'true');
		expect(titles()).toHaveLength(2);
		cleanup();
		nav();
		expect(section().queryByRole('group', { name: 'Scope' })).not.toBeInTheDocument();
		expect(titles()).toHaveLength(4);
	});

	it('finds eight of every conversation by title, and opens the rest with the same words', () => {
		localStorage.setItem('kodeStream.conversationScope', 'workspace');
		const many = Array.from({ length: 10 }, (_, index) => chat(`v${index}`, { title: `Voucher ${index}` }));
		const { navigate } = nav({ chats: many, sessions, workspace: shop });
		expect(titles()).toEqual(['Cart work']);
		find('VOUCHER');
		expect(titles()).toHaveLength(8);
		expect(row(/Voucher 3/).querySelector('mark')).toHaveTextContent('Voucher');
		expect(section().queryByRole('group', { name: 'Scope' })).not.toBeInTheDocument();
		const all = section().getByRole('button', { name: /^All conversations with “VOUCHER”/ });
		expect(all).toHaveTextContent('10');
		fireEvent.click(all);
		expect(navigate).toHaveBeenLastCalledWith({ name: 'conversations', q: 'VOUCHER' });
		find('garden');
		expect(titles()).toEqual(['Garden notes']);
		find('tax');
		expect(section().getByText('No conversation matches “tax”.')).toBeInTheDocument();
		fireEvent.keyDown(section().getByRole('searchbox'), { key: 'Escape' });
		expect(titles()).toEqual(['Cart work']);
	});

	it('opens All conversations with its count, and marks it on that page', () => {
		const { navigate, show } = nav();
		const all = () => section().getByRole('button', { name: /^All conversations/ });
		expect(all()).toHaveTextContent('4');
		expect(all()).not.toHaveAttribute('aria-current');
		fireEvent.click(all());
		expect(navigate).toHaveBeenLastCalledWith({ name: 'conversations' });
		show({ route: { name: 'conversations' } });
		expect(all()).toHaveAttribute('aria-current', 'page');
	});

	it('says nothing while the chats load, and then that there is none', () => {
		const { show } = nav({ chats: undefined });
		expect(section().queryByText('No conversation yet')).not.toBeInTheDocument();
		expect(section().queryByRole('button', { name: /^All conversations/ })).not.toBeInTheDocument();
		show({ chats: [], sessions: [] });
		expect(section().getByText('No conversation yet')).toBeInTheDocument();
	});

	it('is two buttons when collapsed, and shows a count only when a chat waits', () => {
		const { navigate, show } = nav({ collapsed: true });
		expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
		expect(document.querySelector('.chat-waiting-count')).toBeNull();
		expect(section().getAllByRole('button')).toHaveLength(2);
		// The button opens the last chat, not a Claude session that was active later.
		fireEvent.click(section().getByRole('button', { name: 'Conversations' }));
		expect(navigate).toHaveBeenLastCalledWith({ name: 'chat', chatId: 'a' });
		fireEvent.click(section().getByRole('button', { name: 'New chat' }));
		expect(navigate).toHaveBeenLastCalledWith({ name: 'chat' });
		show({ collapsed: true, route: { name: 'claude-session', sessionId: 'o' }, chats: [chat('q', { state: 'asking' }), chat('p', { state: 'asking' })] });
		expect(section().getByRole('button', { name: 'Conversations, 2 waiting on you' })).toHaveClass('active');
	});
});
