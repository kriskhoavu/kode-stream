import type { Chat, ChatTask, HarnessApprovalGate } from '../../lib/types';
import { stageKindLabels } from '../harness/vocabulary';

export function chatTitle(chat?: Pick<Chat, 'title'>): string {
	return chat?.title || 'New chat';
}

/** How long ago, in the few characters a history item has room for. */
export function chatAge(at: string, now = Date.now()): string {
	const minutes = Math.floor((now - Date.parse(at)) / 60_000);
	if (Number.isNaN(minutes)) return '';
	if (minutes < 1) return 'now';
	if (minutes < 60) return `${minutes} min`;
	if (minutes < 1440) return `${Math.floor(minutes / 60)} h`;
	return `${Math.floor(minutes / 1440)} d`;
}

/** The chat's turn or the run of one of its tasks works. */
export function chatWorks(chat: Chat): boolean {
	return chat.state === 'answering' || Boolean(chat.tasks?.some((task) => task.working));
}

/** The task of a chat whose gate waits on the person. */
export function waitingTask(chat: Chat): ChatTask | undefined {
	return chat.tasks?.find((task) => task.gate);
}

export function waitingChats(chats: Chat[] = []): number {
	return chats.filter(waitingTask).length;
}

const gateWaits: Record<HarnessApprovalGate, string> = { start: 'your start', plan: 'your approval', review: 'your review', question: 'your answer', clarify: 'the reporter', resume: 'your decision' };

/** What a history item says under its title while a task of the chat waits or works. */
export function chatTaskLine(chat: Chat): string {
	const waiting = waitingTask(chat);
	if (waiting?.gate) return `${waiting.key ?? 'A task'} waits for ${gateWaits[waiting.gate]}`;
	const working = chat.tasks?.find((task) => task.working);
	return working ? [working.key, working.stage && stageKindLabels[working.stage]].filter(Boolean).join(' · ') : '';
}
