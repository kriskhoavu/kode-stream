import type { Chat, ClaudeSession } from '../../lib/types';
import { claudeSessionKey, newChatKey, type Route } from '../../app/router';
import { chatTaskLine, chatTitle, chatWaits, chatWorks, claudeSessionSize, claudeSessionTitle } from './chatDisplay';

export type ConversationOrigin = 'ks' | ClaudeSession['source'];
export type ConversationState = 'needs-you' | 'working' | 'open';

/** A chat or a Claude session, as a row of either list draws it. */
export interface Conversation {
	/** The chat's id, or `claude:<session id>`. */
	key: string;
	origin: ConversationOrigin;
	title: string;
	/** What a chat asks, or what its task waits for or does. */
	line: string;
	/** Where a Claude session runs. */
	directory?: string;
	workspace?: { id: string; name: string };
	/** `open` is a conversation that a process holds without working. */
	state?: ConversationState;
	/** It works, or a process holds it. */
	live: boolean;
	size: string;
	updatedAt: string;
	/** The listed session that started this one. */
	parentKey?: string;
}

export const conversationOrigins: Record<ConversationOrigin, string> = { ks: 'Kode Stream', desktop: 'Claude Desktop', cli: 'Claude CLI' };
export const conversationStates: Record<ConversationState, string> = { 'needs-you': 'Needs you', working: 'Working', open: 'Open' };

/** What a list says in place of its rows while the chats cannot be read. The poll of `useChats` reads them again. */
export function chatsUnread(problem: string): string {
	return `The conversations did not load: ${problem.replace(/[.\s]+$/, '')}. Kode Stream tries again every few seconds.`;
}

/** The conversations that the panes of a route show, without a new chat. */
export function shownConversations(route: Route): string[] {
	return route.name === 'chat' ? route.panes.filter((key) => key !== newChatKey) : [];
}

/** One list of the chats and the Claude sessions, last active first. */
export function conversationList(chats: Chat[] = [], sessions: ClaudeSession[] = []): Conversation[] {
	const listed = new Set(sessions.map((session) => session.id));
	return [
		...chats.map(fromChat),
		...sessions.map((session) => fromSession(session, session.parentId !== session.id && listed.has(session.parentId ?? '') ? session.parentId : undefined))
	].sort((a, b) => lastActive(b) - lastActive(a));
}

const lastActive = ({ updatedAt }: Conversation) => Date.parse(updatedAt) || 0;

function fromChat(chat: Chat): Conversation {
	const works = chatWorks(chat);
	const held = Boolean(chat.terminal);
	return {
		key: chat.id, origin: 'ks', title: chatTitle(chat), line: chatTaskLine(chat), workspace: chat.workspace,
		state: chatWaits(chat) ? 'needs-you' : works ? 'working' : held ? 'open' : undefined, live: works || held,
		size: `${chat.turns.toLocaleString('en')} ${chat.turns === 1 ? 'turn' : 'turns'}`, updatedAt: chat.updatedAt
	};
}

function fromSession(session: ClaudeSession, parentId?: string): Conversation {
	return {
		key: claudeSessionKey(session.id), origin: session.source, title: claudeSessionTitle(session), line: '', directory: session.directory, workspace: session.workspace,
		state: session.state, live: session.state !== undefined, size: claudeSessionSize(session), updatedAt: session.updatedAt,
		parentKey: parentId && claudeSessionKey(parentId)
	};
}

export interface ConversationBands { needsYou: Conversation[]; working: Conversation[]; recent: Conversation[]; }

/** Recent holds what was active in the last `recentDays` days, and `recentShown` of them at most. */
export const recentShown = 14;
export const recentDays = 14;
const day = 24 * 60 * 60 * 1000;

/**
 * The nav's three bands for a list that comes last active first. `workspaceId` leaves out what belongs elsewhere,
 * except what waits on the person. A conversation of `shown`, which the page shows, is in the bands whatever its age
 * and its parent, when the scope holds it.
 */
export function conversationBands(list: Conversation[], { workspaceId, shown, now = Date.now() }: { workspaceId?: string; shown: string[]; now?: number }): ConversationBands {
	const bands: ConversationBands = { needsYou: [], working: [], recent: [] };
	const since = now - recentDays * day;
	let recent = 0;
	for (const conversation of list) {
		const onPage = shown.includes(conversation.key);
		const inScope = !workspaceId || conversation.workspace?.id === workspaceId;
		if (conversation.state === 'needs-you') bands.needsYou.push(conversation);
		else if (!inScope) continue;
		else if (conversation.state === 'working') bands.working.push(conversation);
		else {
			// A session that another one started stands under that one on All conversations.
			const counts = !conversation.parentKey && recent < recentShown && lastActive(conversation) >= since;
			if (counts) recent++;
			if (counts || onPage) bands.recent.push(conversation);
		}
	}
	return bands;
}

/** The conversations whose title holds the words. No words match every one. */
export function findConversations(list: Conversation[], words: string): Conversation[] {
	const asked = words.trim().toLowerCase();
	return asked ? list.filter(({ title }) => title.toLowerCase().includes(asked)) : list;
}
