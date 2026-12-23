import { useEffect, useState } from 'react';
import { Link2, Undo2, Unlink } from 'lucide-react';
import type { TranscriptInsert } from '../ai-session/TranscriptTurns';
import type { Chat, ChatTimelineEvent, ClaudeTurn, HarnessApproval, WorkspaceConfig } from '../../lib/types';
import { api } from '../../shared/api';
import { GateCard } from '../harness/GateCard';
import type { Conversation } from './conversation';
import { TaskCard, type TaskPlaces } from './TaskCard';
import type { ChatTasksView } from './useChatTasks';

/** What happened to a chat between its messages. It is read again each time the chat's link changes or it creates a task. */
export function useTimeline(chatId: string | undefined, chat: Pick<Chat, 'workspace' | 'tasks'> | undefined): ChatTimelineEvent[] {
	const [events, setEvents] = useState<ChatTimelineEvent[]>([]);
	const { workspace, tasks } = chat ?? {};
	useEffect(() => {
		if (!chatId) return;
		const controller = new AbortController();
		void api.chatTimeline(chatId, controller.signal).then((read) => { if (!controller.signal.aborted) setEvents(read); }).catch(() => undefined);
		return () => controller.abort();
	}, [chatId, workspace?.id, workspace?.linkedBy, tasks?.length]);
	return events;
}

/** The position an event stands before: the first turn that is later. Unset when it is older than what the page holds. */
export function eventPosition({ turns = [], live = [], older }: Pick<Conversation, 'turns' | 'live' | 'older'>, at: string): number | undefined {
	const all: ClaudeTurn[] = [...turns, ...live];
	const time = Date.parse(at);
	const later = all.findIndex((turn) => turn.at !== undefined && Date.parse(turn.at) > time);
	// Before the first message the header says it already. Before the first turn that is read, a line would stand wrong.
	if (later === 0 || all.length === 0) return undefined;
	return (later < 0 ? all.length : later) - older;
}

/** An insert that knows when it happened, so what stands at one position keeps its order. */
export type TimedInsert = TranscriptInsert & { time: number };

export function linkText(event: ChatTimelineEvent, previous?: ChatTimelineEvent): { before: string; name?: string } {
	const name = event.workspaceName;
	const target = name ? '' : 'a workspace that is no longer here';
	if (event.kind === 'unlinked') return event.actor ? { before: `You removed the link to ${target}`, name } : { before: 'The linked workspace was removed from Kode Stream, so this chat has no workspace now' };
	if (event.actor === 'agent') return { before: `The agent linked this chat to ${target}`, name };
	return { before: `${previous?.kind === 'linked' ? 'You moved this chat to' : 'You linked this chat to'} ${target}`, name };
}

/** The lines of the links, each at its time. Only the agent's link that still holds can be undone. */
export function linkLines(events: ChatTimelineEvent[], conversation: Conversation, workspace: Chat['workspace'], busy: boolean, onUndo: () => void): TimedInsert[] {
	const links = events.filter((event) => event.kind === 'linked' || event.kind === 'unlinked');
	return links.flatMap((event, index) => {
		const at = eventPosition(conversation, event.at);
		if (at === undefined) return [];
		const text = linkText(event, links[index - 1]);
		const undo = index === links.length - 1 && event.kind === 'linked' && event.actor === 'agent' && workspace?.linkedBy === 'agent' && workspace.id === event.workspaceId;
		return [{ id: `event-${event.id}`, at, time: Date.parse(event.at), node: <li className="chat-link-line"><span>
			{event.kind === 'linked' ? <Link2 size={14} aria-hidden="true" /> : <Unlink size={14} aria-hidden="true" />}
			<span>{text.before}{text.name && <strong>{text.name}</strong>}</span>
			{undo && <button type="button" disabled={busy} onClick={onUndo}><Undo2 size={13} aria-hidden="true" />Undo</button>}
		</span></li> }];
	});
}

/** The cards of the chat's tasks, each where the agent created it, and their gates, each where the run came to wait. */
export function taskCards(events: ChatTimelineEvent[], conversation: Conversation, { harness, tasks }: ChatTasksView, workspaces: WorkspaceConfig[], places: TaskPlaces): TimedInsert[] {
	const { state, approve, reject } = harness;
	const end = (conversation.turns?.length ?? 0) + (conversation.live?.length ?? 0) - conversation.older;
	const gates = Object.values({ ...Object.fromEntries(Object.values(state.details).flatMap((detail) => detail.approvals.map((approval) => [approval.id, approval]))), ...state.approvals });
	return tasks.flatMap((created): TimedInsert[] => {
		const event = events.find((candidate) => candidate.taskId === created.id);
		const at = event && eventPosition(conversation, event.at);
		const { task } = created;
		const card = event && at !== undefined ? [{ id: `event-${event.id}`, at, time: Date.parse(event.at), node: <li className="chat-card"><TaskCard key={task?.resetAt} created={created} harness={harness} workspaceName={workspaces.find((workspace) => workspace.id === task?.workspaceId)?.name} places={places} /></li> }] : [];
		if (!task) return card;
		return [...card, ...gates.filter((approval) => approval.taskId === task.id && isShown(approval, task.resetAt)).flatMap((approval): TimedInsert[] => {
			const position = eventPosition(conversation, approval.requestedAt);
			// A gate that waits shows also when the page does not hold the turns it stands between.
			if (position === undefined && approval.state !== 'requested') return [];
			return [{ id: `gate-${approval.id}`, at: position ?? end, time: Date.parse(approval.requestedAt), node: <li className="chat-card hx">
				<GateCard inline approval={approval} task={task} sent={state.decisions[approval.id]} openLabel={approval.gate === 'review' ? 'See the change' : 'See the plan'} onOpen={() => places.open(task, 'agents')} onApprove={(reason) => void approve(approval, reason)} onReject={(reason, decision) => void reject(approval, reason, decision)} />
			</li> }];
		})];
	});
}

// A start is no question to the person: they pressed Start. A gate of a run that a reset took away is gone too.
function isShown(approval: HarnessApproval, resetAt?: string): boolean {
	if (approval.gate === 'start' || approval.state === 'expired' || approval.state === 'superseded') return false;
	return !resetAt || Date.parse(approval.requestedAt) > Date.parse(resetAt);
}
