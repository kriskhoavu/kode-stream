import type { Chat, ChatState, ChatTask, ClaudeSession, HarnessApprovalGate } from '../../lib/types';
import { stageKindLabels } from '../harness/vocabulary';
import { questionAsk } from './question';

export function chatTitle(chat?: Pick<Chat, 'title'>): string {
	return chat?.title || 'New chat';
}

/** What a chat's window and its tab are called. A card's chat has the card's key. */
export function chatWindowTitle(chat?: Pick<Chat, 'title' | 'itemKey'>): string {
	return chat ? `Claude · ${chat.itemKey ?? chatTitle(chat)}` : 'Claude';
}

export const chatStateLabels: Record<ChatState, string> = { idle: 'Ready', answering: 'Working', asking: 'Needs you', interrupted: 'Interrupted', failed: 'Failed' };

/** How long ago, in the few characters a history item has room for. */
export function chatAge(at: string, now = Date.now()): string {
	const minutes = Math.floor((now - Date.parse(at)) / 60_000);
	if (Number.isNaN(minutes)) return '';
	if (minutes < 1) return 'now';
	if (minutes < 60) return `${minutes} min`;
	if (minutes < 1440) return `${Math.floor(minutes / 60)} h`;
	return `${Math.floor(minutes / 1440)} d`;
}

/** The chat's turn runs. It also runs while it waits for the person's answer to a question. */
export function chatAnswers(chat?: Pick<Chat, 'state'>): boolean {
	return chat?.state === 'answering' || chat?.state === 'asking';
}

/** The chat's turn or the run of one of its tasks works. */
export function chatWorks(chat: Chat): boolean {
	return chatAnswers(chat) || Boolean(chat.tasks?.some((task) => task.working));
}

/** The task of a chat whose gate waits on the person. */
export function waitingTask(chat: Chat): ChatTask | undefined {
	return chat.tasks?.find((task) => task.gate);
}

/** The chat or the gate of one of its tasks waits on the person. */
export function chatWaits(chat: Chat): boolean {
	return chat.state === 'asking' || Boolean(waitingTask(chat));
}

export function waitingChats(chats: Chat[] = []): number {
	return chats.filter(chatWaits).length;
}

const gateWaits: Record<HarnessApprovalGate, string> = { start: 'your start', plan: 'your approval', review: 'your review', question: 'your answer', clarify: 'the reporter', resume: 'your decision' };

/** What a history item says under its title while the chat asks, or a task of it waits or works. */
export function chatTaskLine(chat: Chat): string {
	if (chat.state === 'asking') return chat.question ? questionAsk(chat.question) : 'Waits for your answer';
	const waiting = waitingTask(chat);
	if (waiting?.gate) return `${waiting.key ?? 'A task'} waits for ${gateWaits[waiting.gate]}`;
	const working = chat.tasks?.find((task) => task.working);
	return working ? [working.key, working.stage && stageKindLabels[working.stage]].filter(Boolean).join(' · ') : '';
}

export const claudeSources: Record<ClaudeSession['source'], string> = { desktop: 'Desktop', cli: 'CLI' };
export const claudeStates: Record<NonNullable<ClaudeSession['state']>, string> = { working: 'Working', open: 'Open' };

export function claudeSessionTitle(session: Pick<ClaudeSession, 'title'>): string {
	return session.title || 'Untitled session';
}

/** How long a session is, in the messages of both sides that the list counts. */
export function claudeSessionSize({ messages }: Pick<ClaudeSession, 'messages'>): string {
	return `${messages.toLocaleString('en')} ${messages === 1 ? 'message' : 'messages'}`;
}

/** What belongs to a workspace, by the workspace's name, and what belongs to none. */
export function byWorkspace<T extends { workspace?: { id: string; name: string } }>(items: T[]): { linked: { id: string; name: string; items: T[] }[]; free: T[] } {
	const linked = new Map<string, { id: string; name: string; items: T[] }>();
	const free: T[] = [];
	for (const item of items) {
		if (!item.workspace) { free.push(item); continue; }
		const { id, name } = item.workspace;
		const group = linked.get(id) ?? { id, name, items: [] };
		group.items.push(item);
		linked.set(id, group);
	}
	return { linked: [...linked.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)), free };
}
