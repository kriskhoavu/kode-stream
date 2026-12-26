import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { conversationList } from '../features/chat/conversations';
import { chat, claudeSession } from '../features/chat/testData';
import type { Chat, ClaudeSession } from '../lib/types';
import { ConversationsPage } from './ConversationsPage';

afterEach(cleanup);

const shop = { id: 'w2', name: 'Shop' };
const docs = { id: 'w1', name: 'Docs' };
const chats = [chat('a', { title: 'Voucher codes', state: 'asking', workspace: { ...shop, linkedBy: 'person' }, turns: 3 }), chat('b', { title: 'An idea' })];
const sessions = [
	claudeSession('g', { title: 'Garden notes', source: 'cli' }),
	claudeSession('w', { title: 'Cart work', workspace: shop, state: 'working' }),
	claudeSession('o', { title: 'Release page', workspace: docs, state: 'open' })
];

function page({ q, own = chats, theirs = sessions }: { q?: string; own?: Chat[]; theirs?: ClaudeSession[] } = {}) {
	const onOpen = vi.fn();
	const draw = (words?: string) => <ConversationsPage conversations={conversationList(own, theirs)} location={{ name: 'conversations', q: words }} onOpen={onOpen} />;
	const view = render(draw(q));
	return { onOpen, go: (words?: string) => view.rerender(draw(words)) };
}

const groups = () => [...document.querySelectorAll('.conversations-page-group th')].map((group) => group.textContent);
const titles = () => [...document.querySelectorAll('.conversations-page-open')].map((title) => title.textContent);
const line = (title: string) => screen.getByRole('button', { name: title }).closest('tr') as HTMLTableRowElement;
const choose = (group: string, name: string) => fireEvent.click(within(screen.getByRole('group', { name: group })).getByRole('button', { name }));

describe('the page All conversations', () => {
	it('groups every conversation by workspace, with No workspace last', () => {
		page();
		expect(groups()).toEqual(['Docs1', 'Shop2', 'No workspace2']);
		expect(titles()).toEqual(['Release page', 'Voucher codes', 'Cart work', 'An idea', 'Garden notes']);
		expect(screen.getByText(/did not change in the last 14 days is not listed/)).toBeInTheDocument();
	});

	it('shows where each one started, its state, its size and its age', () => {
		page();
		expect([...line('Voucher codes').cells].slice(1).map((cell) => cell.textContent)).toEqual(['Kode Stream', 'Needs you', '3 turns', expect.stringMatching(/ d$/)]);
		expect([...line('Cart work').cells].slice(1, 4).map((cell) => cell.textContent)).toEqual(['Claude Desktop', 'Working', '2 messages']);
		expect([...line('Release page').cells][2]).toHaveTextContent('Open');
		expect([...line('Garden notes').cells].slice(1, 3).map((cell) => cell.textContent)).toEqual(['Claude CLI', '']);
	});

	it('opens a conversation once, from its title and from its row', () => {
		const { onOpen } = page();
		fireEvent.click(screen.getByRole('button', { name: 'Cart work' }));
		expect(onOpen.mock.calls).toEqual([[{ name: 'claude-session', sessionId: 'w' }]]);
		fireEvent.click(line('An idea'));
		expect(onOpen).toHaveBeenLastCalledWith({ name: 'chat', chatId: 'b' });
	});

	it('filters by title, and keeps the words in the address', () => {
		const { go } = page({ q: 'cart' });
		const field = screen.getByRole('searchbox', { name: 'Search titles' });
		expect(field).toHaveValue('cart');
		expect(titles()).toEqual(['Cart work']);
		fireEvent.change(field, { target: { value: 'GARDEN ' } });
		expect(field).toHaveValue('GARDEN ');
		expect(titles()).toEqual(['Garden notes']);
		expect(window.location.pathname + window.location.search).toBe('/chat/all?q=GARDEN');
		fireEvent.change(field, { target: { value: 'tax' } });
		expect(screen.getByRole('status')).toHaveTextContent('No conversation matches these filters.');
		// The left nav opens the page again with the words that it had before.
		go('cart');
		expect(field).toHaveValue('cart');
		go();
		expect(titles()).toHaveLength(5);
	});

	it('filters by where a conversation started and by its state', () => {
		page();
		choose('Started in', 'Kode Stream');
		expect(titles()).toEqual(['Voucher codes', 'An idea']);
		choose('Started in', 'CLI');
		expect(titles()).toEqual(['Garden notes']);
		choose('Started in', 'Desktop');
		expect(titles()).toEqual(['Release page', 'Cart work']);
		choose('State', 'Needs you');
		expect(screen.getByRole('status')).toBeInTheDocument();
		choose('Started in', 'All');
		expect(titles()).toEqual(['Voucher codes']);
		choose('State', 'Live');
		expect(titles()).toEqual(['Release page', 'Voucher codes', 'Cart work']);
		choose('State', 'Any state');
		expect(titles()).toHaveLength(5);
	});

	it('puts a session under the session that started it, folded, in the group of that session', () => {
		const { onOpen } = page({ own: [], theirs: [
			claudeSession('kid', { title: 'Write the docs', parentId: 'top', directory: '/tmp/elsewhere' }),
			claudeSession('top', { title: 'Plan the release', workspace: shop }),
			claudeSession('grandkid', { title: 'Check a link', parentId: 'kid', workspace: shop }),
			claudeSession('lost', { title: 'Its parent is gone', parentId: 'unlisted', workspace: shop })
		] });
		expect(groups()).toEqual(['Shop4']);
		// The session that started others comes first: the newest of them was active last.
		expect(titles()).toEqual(['Plan the release', 'Its parent is gone']);
		const top = screen.getByRole('button', { name: '1 started from Plan the release' });
		expect(top).toHaveAttribute('aria-expanded', 'false');
		fireEvent.click(top);
		expect(titles()).toEqual(['Plan the release', 'Write the docs', 'Its parent is gone']);
		fireEvent.click(screen.getByRole('button', { name: '1 started from Write the docs' }));
		expect(titles()).toEqual(['Plan the release', 'Write the docs', 'Check a link', 'Its parent is gone']);
		fireEvent.click(top);
		expect(titles()).toEqual(['Plan the release', 'Its parent is gone']);
		expect(onOpen).not.toHaveBeenCalled();
	});

	it('unfolds what a filter finds, and shows a found session without the one above it', () => {
		page({ q: 'the', own: [], theirs: [claudeSession('top', { title: 'Plan the release', workspace: shop }), claudeSession('kid', { title: 'Write the docs', parentId: 'top' })] });
		expect(titles()).toEqual(['Plan the release', 'Write the docs']);
		expect(groups()).toEqual(['Shop2']);
		fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'docs' } });
		expect(titles()).toEqual(['Write the docs']);
		expect(groups()).toEqual(['No workspace1']);
	});

	it('says that it reads the list, and that the list is empty', () => {
		render(<ConversationsPage location={{ name: 'conversations' }} onOpen={vi.fn()} />);
		expect(screen.getByText('Reading the conversations…')).toBeInTheDocument();
		cleanup();
		page({ own: [], theirs: [] });
		expect(screen.getByRole('status')).toHaveTextContent('No conversation yet.');
	});
});
