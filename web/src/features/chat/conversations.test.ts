import { describe, expect, it } from 'vitest';
import type { Conversation } from './conversations';
import { conversationBands, conversationList, findConversations, shownConversations } from './conversations';
import { chat, claudeSession, question } from './testData';

const shop = { id: 'w2', name: 'Shop' };
const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
const keys = (list: Conversation[]) => list.map(({ key }) => key);

describe('conversationList', () => {
	it('puts the chats and the Claude sessions in one list, last active first', () => {
		const list = conversationList([chat('a', { updatedAt: at(3) }), chat('b', { updatedAt: at(1) })], [claudeSession('c', { updatedAt: at(4), source: 'cli' }), claudeSession('d', { updatedAt: at(2) })]);
		expect(keys(list)).toEqual(['claude:c', 'a', 'claude:d', 'b']);
		expect(list.map(({ origin }) => origin)).toEqual(['cli', 'ks', 'desktop', 'ks']);
	});

	it('calls a chat that continues a Claude session a conversation of Kode Stream', () => {
		expect(conversationList([chat('a', { origin: { session: 's', source: 'desktop' } })])[0].origin).toBe('ks');
	});

	it('gives a chat its state: it waits before it works, and a terminal holds it', () => {
		const list = conversationList([
			chat('asks', { state: 'asking', question: question('q') }),
			chat('gate', { state: 'answering', tasks: [{ id: 't1', key: 'REQ-2', gate: 'plan' }] }),
			chat('answers', { state: 'answering' }),
			chat('task', { tasks: [{ id: 't2', key: 'REQ-3', stage: 'implement', working: true }] }),
			chat('terminal', { terminal: 'embedded-1' }),
			chat('idle')
		]);
		expect(list.map(({ state }) => state)).toEqual(['needs-you', 'needs-you', 'working', 'working', 'open', undefined]);
		expect(list.map(({ live }) => live)).toEqual([true, true, true, true, true, false]);
		expect(list.map(({ line }) => line)).toEqual(['Asks to edit plan.md', 'REQ-2 waits for your approval', '', 'REQ-3 · Build', '', '']);
	});

	it('does not call a chat live that waits at a gate while nothing runs', () => {
		expect(conversationList([chat('gate', { tasks: [{ id: 't', gate: 'plan' }] })])[0]).toMatchObject({ state: 'needs-you', live: false });
	});

	it('names the parent of a session only when the list holds it', () => {
		const list = conversationList([], [claudeSession('top'), claudeSession('kid', { parentId: 'top' }), claudeSession('lost', { parentId: 'gone' }), claudeSession('self', { parentId: 'self' })]);
		expect(list.map(({ parentKey }) => parentKey)).toEqual([undefined, 'claude:top', undefined, undefined]);
	});

	it('says how long each one is', () => {
		expect(conversationList([chat('a', { turns: 1 }), chat('b', { turns: 12 })], [claudeSession('c', { messages: 1200 })]).map(({ size }) => size)).toEqual(['1 turn', '12 turns', '1,200 messages']);
	});
});

describe('conversationBands', () => {
	const bands = (list: Conversation[], options: { workspaceId?: string; shown?: string[] } = {}) => {
		const { needsYou, working, recent } = conversationBands(list, { shown: [], now: Date.parse(at(60)), ...options });
		return { needsYou: keys(needsYou), working: keys(working), recent: keys(recent) };
	};
	const many = Array.from({ length: 16 }, (_, index) => chat(`r${index}`, { updatedAt: at(30 - index) }));
	const first = (count: number) => many.slice(0, count).map(({ id }) => id);

	it('puts what waits first, then what works, then the 14 last active of the rest', () => {
		const list = conversationList([chat('w', { state: 'answering' }), chat('q', { state: 'asking' }), ...many], [claudeSession('s', { state: 'working' }), claudeSession('o', { state: 'open', updatedAt: at(40) })]);
		expect(bands(list)).toEqual({ needsYou: ['q'], working: ['w', 'claude:s'], recent: ['claude:o', ...first(13)] });
	});

	it('leaves what was last active more than 14 days ago out of Recent', () => {
		const days = (count: number) => new Date(Date.parse(at(60)) - count * 24 * 60 * 60 * 1000).toISOString();
		const list = conversationList([chat('week', { updatedAt: days(7) }), chat('edge', { updatedAt: days(14) }), chat('old', { updatedAt: days(15) }), chat('asks', { state: 'asking', updatedAt: days(40) })], [claudeSession('held', { state: 'working', updatedAt: days(30) })]);
		expect(bands(list)).toEqual({ needsYou: ['asks'], working: ['claude:held'], recent: ['week', 'edge'] });
		expect(bands(list, { shown: ['old'] }).recent).toEqual(['week', 'edge', 'old']);
	});

	it('leaves a session that another one started out of Recent, and lists it while it works', () => {
		const family = [claudeSession('top'), claudeSession('idle', { parentId: 'top' }), claudeSession('open', { parentId: 'top', state: 'open' }), claudeSession('busy', { parentId: 'top', state: 'working' }), claudeSession('lost', { parentId: 'gone' })];
		expect(bands(conversationList([], family))).toEqual({ needsYou: [], working: ['claude:busy'], recent: ['claude:top', 'claude:lost'] });
	});

	it('holds the conversation that the page shows, an old one and a started one, and not one outside the scope', () => {
		const list = conversationList(many, [claudeSession('top', { workspace: shop, updatedAt: at(0) }), claudeSession('kid', { parentId: 'top', updatedAt: at(0) })]);
		expect(bands(list, { shown: ['r15'] }).recent).toEqual([...first(14), 'r15']);
		expect(bands(list, { shown: ['claude:kid'] }).recent).toEqual([...first(14), 'claude:kid']);
		expect(bands(list, { shown: ['r2'] }).recent).toEqual(first(14));
		expect(bands(list, { workspaceId: shop.id, shown: ['r15'] }).recent).toEqual(['claude:top']);
		const busy = conversationList([chat('here', { state: 'answering', workspace: { ...shop, linkedBy: 'person' } }), chat('elsewhere', { state: 'answering' })]);
		expect(bands(busy, { workspaceId: shop.id, shown: ['elsewhere'] }).working).toEqual(['here']);
	});

	it('holds the conversations of one workspace, or all of them', () => {
		const list = conversationList([chat('a', { workspace: { ...shop, linkedBy: 'person' } }), chat('b')], [claudeSession('c', { workspace: shop, state: 'working' }), claudeSession('d', { state: 'working' })]);
		expect(bands(list, { workspaceId: shop.id })).toEqual({ needsYou: [], working: ['claude:c'], recent: ['a'] });
		expect(bands(list)).toEqual({ needsYou: [], working: ['claude:c', 'claude:d'], recent: ['a', 'b'] });
	});

	it('holds every chat that waits on the person, whatever the scope', () => {
		const list = conversationList([chat('here', { state: 'asking', workspace: { ...shop, linkedBy: 'person' } }), chat('elsewhere', { state: 'asking', workspace: { id: 'w3', name: 'Billing', linkedBy: 'person' } }), chat('free', { tasks: [{ id: 't', gate: 'plan' }] })]);
		expect(bands(list, { workspaceId: shop.id })).toEqual({ needsYou: ['here', 'elsewhere', 'free'], working: [], recent: [] });
		expect(bands(list)).toEqual(bands(list, { workspaceId: shop.id }));
	});
});

describe('findConversations', () => {
	it('matches the words in a title in any case, the name of an untitled one too', () => {
		const list = conversationList([chat('a', { title: 'Voucher codes' }), chat('b', { title: '' })], [claudeSession('c', { title: 'Old VOUCHER' }), claudeSession('d', { title: '' })]);
		expect(keys(findConversations(list, ' voucher '))).toEqual(['a', 'claude:c']);
		expect(keys(findConversations(list, 'untitled'))).toEqual(['claude:d']);
		expect(keys(findConversations(list, 'new chat'))).toEqual(['b']);
		expect(findConversations(list, '  ')).toHaveLength(4);
	});
});

describe('shownConversations', () => {
	it('is the conversation of every pane but a new chat, and none on another page', () => {
		expect(shownConversations({ name: 'chat', panes: ['a', 'claude:s', 'new'] })).toEqual(['a', 'claude:s']);
		expect(shownConversations({ name: 'conversations' })).toEqual([]);
	});
});
