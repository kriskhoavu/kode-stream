import { useEffect, useState } from 'react';
import { Link2, Undo2, Unlink } from 'lucide-react';
import type { TranscriptInsert } from '../ai-session/TranscriptTurns';
import type { Chat, ChatDecision, ChatTimelineEvent, ClaudeTurn, HarnessApproval, WorkspaceConfig } from '../../lib/types';
import { api } from '../../shared/api';
import { GateCard } from '../harness/GateCard';
import type { Conversation } from './conversation';
import { QuestionCard } from './QuestionCard';
import { TaskCard, type TaskPlaces, type TaskStream } from './TaskCard';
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
function eventPosition({ turns = [], live = [], older }: Pick<Conversation, 'turns' | 'live' | 'older'>, at: string): number | undefined {
	const all: ClaudeTurn[] = [...turns, ...live];
	const time = Date.parse(at);
	const later = all.findIndex((turn) => turn.at !== undefined && Date.parse(turn.at) > time);
	// Before the first message the header says it already. Before the first turn that is read, a line would stand wrong.
	if (later === 0 || all.length === 0) return undefined;
	return (later < 0 ? all.length : later) - older;
}

/** The position after the answer that an event happened in: the next message of the person, or the end. */
function answerEnd({ turns = [], live = [], older }: Pick<Conversation, 'turns' | 'live' | 'older'>, from: number): number {
	const all: ClaudeTurn[] = [...turns, ...live];
	const next = all.findIndex((turn, index) => index >= from + older && turn.role === 'user');
	return (next < 0 ? all.length : next) - older;
}

/** An insert that knows when it happened, so what stands at one position keeps its order. */
type TimedInsert = TranscriptInsert & { time: number };

function linkText(event: ChatTimelineEvent, previous?: ChatTimelineEvent): { before: string; name?: string } {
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

/** The agent's questions, each under the tool call that it stopped. */
export function questionCards(conversation: Conversation, onAnswer: (questionId: string, decision: ChatDecision) => Promise<boolean>): TimedInsert[] {
	const end = (conversation.turns?.length ?? 0) + (conversation.live?.length ?? 0) - conversation.older;
	return conversation.questions.flatMap((asked) => {
		const { id } = asked.question;
		const at = asked.at === undefined ? undefined : eventPosition(conversation, asked.at);
		// An open question shows wherever it stands, because the agent waits for its answer.
		if (at === undefined && (asked.answer || asked.closed)) return [];
		return [{ id: `question-${id}`, at: at ?? end, time: asked.at === undefined ? Number.MAX_SAFE_INTEGER : Date.parse(asked.at), node: <li className="chat-card"><QuestionCard asked={asked} onAnswer={onAnswer} /></li> }];
	});
}

/** The cards of the chat's tasks, each under the answer that created it, and their gates, each where the run came to wait. */
export function taskCards(events: ChatTimelineEvent[], conversation: Conversation, { harness, tasks }: ChatTasksView, workspaces: WorkspaceConfig[], places: TaskPlaces, stream?: TaskStream): TimedInsert[] {
	const { state, approve, reject } = harness;
	const end = (conversation.turns?.length ?? 0) + (conversation.live?.length ?? 0) - conversation.older;
	const gates = Object.values({ ...Object.fromEntries(Object.values(state.details).flatMap((detail) => detail.approvals.map((approval) => [approval.id, approval]))), ...state.approvals });
	return tasks.flatMap((created): TimedInsert[] => {
		const event = events.find((candidate) => candidate.taskId === created.id);
		// The card stands under the whole answer, so the agent's words about the request come first.
		const during = event && eventPosition(conversation, event.at);
		const at = during === undefined ? undefined : answerEnd(conversation, during);
		const { task } = created;
		const card = event && at !== undefined ? [{ id: `event-${event.id}`, at, time: Date.parse(event.at), node: <li className="chat-card"><TaskCard key={task?.resetAt} created={created} harness={harness} workspaceName={workspaces.find((workspace) => workspace.id === task?.workspaceId)?.name} places={places} stream={stream} /></li> }] : [];
		if (!task) return card;
		return [...card, ...gates.filter((approval) => approval.taskId === task.id && isShown(approval, task.resetAt)).flatMap((approval): TimedInsert[] => {
			const position = eventPosition(conversation, approval.requestedAt);
			// A gate that waits shows also when the page does not hold the turns it stands between.
			if (position === undefined && approval.state !== 'requested') return [];
			return [{ id: `gate-${approval.id}`, at: Math.max(position ?? end, at ?? 0), time: Date.parse(approval.requestedAt), node: <li className="chat-card hx">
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
