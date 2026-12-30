import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LeftNav } from '../../app/AppNavigation';
import type { Route } from '../../app/router';
import type { Chat, ClaudeSession } from '../../lib/types';
import { waitingChats } from './chatDisplay';
import { noRoomForPane, type ChatPanes } from './chatPanes';
import { conversationList } from './conversations';
import { chat, claudeSession, panesOf, question } from './testData';

beforeEach(() => localStorage.clear());
afterEach(cleanup);

const shop = { id: 'w2', name: 'Shop' };
const chats = [chat('a', { title: 'Voucher codes', state: 'answering' }), chat('b', { title: 'Invoice export', workspace: { ...shop, linkedBy: 'person' } })];
const sessions = [claudeSession('s', { title: 'Garden notes', source: 'cli', state: 'working', directory: '/home/garden' }), claudeSession('o', { title: 'Cart work', workspace: shop, state: 'open' })];

interface Shown { route?: Route; chats?: Chat[]; sessions?: ClaudeSession[]; workspace?: { id: string; name: string }; collapsed?: boolean; panes?: Partial<ChatPanes> }

function nav(change: Shown = {}) {
	const navigate = vi.fn();
	const open = vi.fn(() => true);
	const draw = ({ route = { name: 'workstream' }, panes, workspace, collapsed = false, ...lists }: Shown) => {
		const own = 'chats' in lists ? lists.chats : chats;
		return <LeftNav route={route} navigate={navigate} activeWorkspace={workspace} collapsed={collapsed} onToggle={vi.fn()} conversations={{ list: own && conversationList(own, lists.sessions ?? sessions), waiting: waitingChats(own), panes: panesOf(route.name === 'chat' ? route.panes : [], { onPage: route.name === 'chat', open, ...panes }) }} />;
	};
	const view = render(draw(change));
	return { navigate, open, show: (next: Shown) => view.rerender(draw(next)) };
}

const section = () => within(screen.getByRole('region', { name: 'Conversations' }));
const row = (name: RegExp) => section().getAllByRole('button', { name }).filter((button) => button.classList.contains('conversation-row'))[0];
const beside = (title: string) => section().getByRole('button', { name: `Open beside: ${title}` });
const rows = (list: HTMLElement[]) => list.filter((button) => button.classList.contains('conversation-row'));
const band = (name: string) => within(section().getByRole('region', { name }));
const bandNames = () => [...document.querySelectorAll('.conversations-band')].map((element) => element.getAttribute('aria-label'));
const titles = () => [...document.querySelectorAll('.conversation-title')].map((title) => title.textContent);
const field = () => section().queryByRole('searchbox', { name: 'Find a conversation' });
const findButton = () => section().getByRole('button', { name: 'Find a conversation' });
const find = (value: string) => {
	if (!field()) fireEvent.click(findButton());
	fireEvent.change(field()!, { target: { value } });
};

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
		expect(rows(band('Working').getAllByRole('button'))).toHaveLength(2);
		expect(rows(band('Recent').getAllByRole('button'))).toHaveLength(2);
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
		// The session's directory is in the tooltip, and the row has one line.
		expect(row(/Garden notes/)).not.toHaveTextContent('/home/garden');
		expect(row(/Garden notes/)).toHaveAttribute('title', expect.stringContaining('/home/garden'));
		expect(within(row(/Cart work/)).getByRole('img', { name: 'Open' })).toBeInTheDocument();
		expect(row(/Cart work/)).not.toHaveTextContent('/work/o');
		expect(within(row(/Invoice export/)).getAllByRole('img')).toHaveLength(1);
		expect(row(/Invoice export/)).toHaveTextContent(/(now| m)$/);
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
		expect(rows(band('Working').getAllByRole('button'))[0]).toHaveTextContent('REQ-3 · Build');
	});

	it('opens a chat, a Claude session and a new chat, and marks the one on the page', () => {
		const { open, show } = nav({ route: { name: 'chat', panes: ['b'] } });
		expect(screen.getAllByRole('button', { current: 'page' })).toEqual([row(/Invoice export/)]);
		expect(document.querySelector('.nav-button.active')).toBeNull();
		fireEvent.click(row(/Voucher codes/));
		expect(open).toHaveBeenLastCalledWith('a', { beside: false });
		fireEvent.click(row(/Cart work/));
		expect(open).toHaveBeenLastCalledWith('claude:o', { beside: false });
		fireEvent.click(section().getByRole('button', { name: 'New chat' }));
		expect(open).toHaveBeenLastCalledWith('new', { beside: false });
		show({ route: { name: 'chat', panes: ['claude:o'] } });
		expect(screen.getAllByRole('button', { current: 'page' })).toEqual([row(/Cart work/)]);
	});

	it('switches between the selected workspace and Workspaces, and keeps the choice', () => {
		const { show } = nav({ workspace: shop });
		const scope = () => within(section().getByRole('group', { name: 'Scope' }));
		expect(scope().getByRole('button', { name: 'Workspaces' })).toHaveAttribute('aria-pressed', 'true');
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

	it('opens the find field in place of the section name, and closes it on Escape, on the cross and when it is left empty', () => {
		nav();
		expect(field()).not.toBeInTheDocument();
		expect(section().getByText('Conversations')).toBeInTheDocument();
		fireEvent.click(findButton());
		expect(field()).toHaveFocus();
		expect(section().queryByText('Conversations')).not.toBeInTheDocument();
		expect(section().getByRole('button', { name: 'New chat' })).toHaveTextContent(/^New$/);
		// Escape clears the words first, and closes the empty field.
		find('garden');
		fireEvent.keyDown(field()!, { key: 'Escape' });
		expect(field()).toHaveValue('');
		fireEvent.keyDown(field()!, { key: 'Escape' });
		expect(field()).not.toBeInTheDocument();
		expect(findButton()).toHaveFocus();
		// The cross closes a field that has words.
		find('garden');
		fireEvent.click(section().getByRole('button', { name: 'Clear the field' }));
		expect(field()).not.toBeInTheDocument();
		expect(titles()).toHaveLength(4);
		// A field with words stays when the person leaves it, and an empty one closes.
		find('garden');
		fireEvent.blur(field()!);
		expect(field()).toHaveValue('garden');
		find('');
		fireEvent.blur(field()!);
		expect(field()).not.toBeInTheDocument();
	});

	it('holds 14 conversations of the last 14 days in Recent, and says so when each one is older', () => {
		const old = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString();
		const { show } = nav({ chats: Array.from({ length: 16 }, (_, index) => chat(`r${index}`, { title: `Recent ${index}` })), sessions: [] });
		expect(titles()).toHaveLength(14);
		show({ chats: [chat('fresh', { title: 'This week' }), chat('old', { title: 'Last month', updatedAt: old })], sessions: [] });
		expect(titles()).toEqual(['This week']);
		show({ chats: [chat('old', { title: 'Last month', updatedAt: old })], sessions: [] });
		expect(section().getByText('No conversation in the last 14 days')).toBeInTheDocument();
		expect(section().getByRole('button', { name: /^All conversations/ })).toHaveTextContent('1');
		show({ chats: [], sessions: [] });
		expect(section().getByText('No conversation yet')).toBeInTheDocument();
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
		const { open, show } = nav({ collapsed: true });
		expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
		expect(document.querySelector('.chat-waiting-count')).toBeNull();
		expect(section().getAllByRole('button')).toHaveLength(2);
		// The button opens the last chat, not a Claude session that was active later.
		fireEvent.click(section().getByRole('button', { name: 'Conversations' }));
		expect(open).toHaveBeenLastCalledWith('a');
		fireEvent.click(section().getByRole('button', { name: 'New chat' }));
		expect(open).toHaveBeenLastCalledWith('new', { beside: false });
		show({ collapsed: true, panes: { keys: ['b', 'claude:o'], focus: 1 } });
		// The page had panes, so the button goes back to them.
		fireEvent.click(section().getByRole('button', { name: 'Conversations' }));
		expect(open).toHaveBeenLastCalledWith('claude:o');
		show({ collapsed: true, route: { name: 'chat', panes: ['claude:o'] }, chats: [chat('q', { state: 'asking' }), chat('p', { state: 'asking' })] });
		expect(section().getByRole('button', { name: 'Conversations, 2 waiting on you' })).toHaveClass('active');
	});

	it('opens a row beside with its split icon, with ⌘ and with Ctrl', () => {
		const { open } = nav({ route: { name: 'chat', panes: ['b'] } });
		fireEvent.click(beside('Voucher codes'));
		expect(open.mock.calls).toEqual([['a', { beside: true }]]);
		fireEvent.click(row(/Cart work/), { metaKey: true });
		expect(open).toHaveBeenLastCalledWith('claude:o', { beside: true });
		fireEvent.click(section().getByRole('button', { name: 'New chat' }), { ctrlKey: true });
		expect(open).toHaveBeenLastCalledWith('new', { beside: true });
	});

	it('numbers the rows that have a pane, marks the one in focus, and gives them no split icon', () => {
		const { show } = nav({ route: { name: 'chat', panes: ['b', 'claude:o'] }, panes: { focus: 1 } });
		expect(within(row(/Invoice export/)).getByRole('img', { name: 'Pane 1' })).toHaveTextContent('1');
		expect(within(row(/Cart work/)).getByRole('img', { name: 'Pane 2' })).toBeInTheDocument();
		expect(row(/Cart work/)).toHaveAttribute('aria-current', 'page');
		expect(row(/Invoice export/)).toHaveAttribute('aria-current', 'true');
		expect(section().getAllByRole('button', { name: /^Open beside/ })).toHaveLength(2);
		show({ route: { name: 'chat', panes: ['b'] } });
		expect(section().queryByRole('img', { name: /^Pane/ })).not.toBeInTheDocument();
	});

	it('offers nothing beside when the page has room for one pane', () => {
		nav({ route: { name: 'chat', panes: ['b'] }, panes: { fit: 1 } });
		expect(section().queryByRole('button', { name: /^Open beside/ })).not.toBeInTheDocument();
		expect(section().getByRole('button', { name: 'New chat' })).toHaveAttribute('title', 'New chat');
		expect(section().getByRole('status')).toBeEmptyDOMElement();
	});

	it('says why it opens nothing beside when there is no room', () => {
		const { open, show } = nav({ route: { name: 'chat', panes: ['b', 'claude:o'] }, panes: { fit: 2 } });
		open.mockReturnValue(false);
		expect(beside('Voucher codes')).toHaveAttribute('aria-disabled', 'true');
		expect(beside('Voucher codes')).toHaveAttribute('title', noRoomForPane);
		expect(section().getByRole('status')).toBeEmptyDOMElement();
		fireEvent.click(beside('Voucher codes'));
		expect(section().getByRole('status')).toHaveTextContent('No room for another pane. Close one first.');
		show({ route: { name: 'chat', panes: ['b'] } });
		expect(section().getByRole('status')).toBeEmptyDOMElement();
		show({ route: { name: 'chat', panes: ['b', 'claude:o'] }, panes: { fit: 2 } });
		fireEvent.pointerEnter(beside('Voucher codes'));
		expect(section().getByRole('status')).toHaveTextContent(noRoomForPane);
		fireEvent.pointerLeave(row(/Voucher codes/).parentElement!);
		expect(section().getByRole('status')).toBeEmptyDOMElement();
	});
});
