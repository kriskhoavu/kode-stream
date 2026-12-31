import { useId, useState, type ReactNode } from 'react';
import { Bot, PanelRight, Play } from 'lucide-react';
import type { ItemSummary, WorkspaceConfig } from '../../lib/types';
import { gateAsk } from '../harness/GateCard';
import { startPending } from '../harness/harnessState';
import { hasActiveRun, startingText, type CardWork } from '../workstream/harnessJoin';
import { headlessStart, startableTask } from '../workstream/headlessStart';
import { RunWithHarnessDialog } from '../workstream/RunWithHarnessDialog';
import { planOnCheckout } from '../workstream/useReadyPlan';
import type { TaskStream } from './TaskCard';
import { useCardItem } from './useCardItem';
import type { ChatCard } from './useChatTasks';
import type { ChatView } from './useChatView';

/** Whether the Chat page's panel is open. The person's choice is kept. */
export const streamOpenKey = 'chat-stream-open';

interface Line { lead: string; text: string }

/** The run of the card, once there is one. A stopped task has none: it can start again. */
function runLine(key: string, { task, run, status, stageLabel, waiting, waitsForRole }: CardWork, state: ChatView['chatTasks']['harness']['state']): Line {
	switch (status) {
		case 'queued': return { lead: `The run of ${key} waits.`, text: startingText(task, state) };
		case 'starting': return { lead: `The run of ${key} is starting.`, text: '' };
		case 'waiting': return { lead: `The run of ${key} needs you.`, text: waiting[0] ? gateAsk(waiting[0]) : '' };
		case 'reporter': return { lead: `The run of ${key} waits for the reporter.`, text: '' };
		case 'done':
		case 'manual': return { lead: `The run of ${key} has finished.`, text: '' };
		case 'working': return waitsForRole ? { lead: `The run of ${key} waits for the ${waitsForRole}.`, text: stageLabel } : { lead: `The run of ${key} is working.`, text: stageLabel };
		default: return { lead: run?.state === 'failed' ? `The run of ${key} did not pass.` : `The run of ${key} has stopped.`, text: '' };
	}
}

/** Why no run can start while the chat works on the same checkout. */
function chatRefusal({ chat, conversation, answering }: ChatView): string {
	if (chat?.terminal) return 'This conversation is open in a terminal. End that terminal to start a run.';
	if (conversation.chat?.state === 'asking') return 'Claude waits for your answer. Answer it to start a run.';
	return answering ? 'Claude is answering. A run can start when the answer is there.' : '';
}

function itemWithoutPlan({ key, workspaceId }: ChatCard, workspaceName = ''): ItemSummary {
	return { id: '', workspaceId, workspaceName, branch: '', scope: '', identifier: key, title: key, status: 'unsorted', tags: [], metadataSource: '' };
}

/** What Run headless does for the chat's card, over the composer: how a run starts, why it cannot, or the run there is. */
export function ChatHeadlessBar({ view, card, workspaces, stream, onOpenRun }: { view: ChatView; card: ChatCard; workspaces: WorkspaceConfig[]; stream?: TaskStream; /** Opens the place that shows a run, where this one has no panel. */ onOpenRun?: () => void }) {
	const { chat, chatTasks: { harness, work }, answering } = view;
	const { state } = harness;
	const { key } = card;
	const { item, read, failed } = useCardItem(card, `${chat?.turns}|${answering}|${chat?.terminal ?? ''}`);
	const [dialog, setDialog] = useState(false);
	const textId = useId();
	if (!state.loaded) return state.error ? <Bar id={textId} lead={`${key} cannot run headless now.`} text={state.error} /> : null;

	const task = work?.task;
	if (work && task && task.state !== 'cancelled' && (task.runId || startPending(task) || hasActiveRun(task, work.run))) {
		const shows = stream?.shownId === task.id;
		const show = stream ? () => stream.show(task.id) : task.runId ? onOpenRun : undefined;
		return <Bar id={textId} {...runLine(key, work, state)} live>
			{show && !shows && <button type="button" className="secondary hx-small-button" aria-describedby={textId} onClick={show}><PanelRight size={14} aria-hidden="true" />Show the run</button>}
		</Bar>;
	}

	const queued = startableTask(work);
	const start = headlessStart(harness, work, { offCheckout: item?.sourceMode === 'snapshot', onRunWithHarness: () => setDialog(true) });
	if ('disabledReason' in start) return <Bar id={textId} lead={`${key} cannot run headless now.`} text={start.disabledReason}><RunButton describedBy={textId} /></Bar>;
	if (!read) return null;
	if (failed) return <Bar id={textId} lead={`${key} cannot run headless now.`} text="Its plan could not be read. Reload the page to try again."><RunButton describedBy={textId} /></Bar>;

	const ready = Boolean(planOnCheckout(item, key) || queued?.plan);
	const refusal = chatRefusal(view);
	const workspace = workspaces.find((candidate) => candidate.id === card.workspaceId);
	const begins = ready ? 'at the plan check' : 'at the Planner';
	const line: Line = task?.state === 'cancelled'
		? { lead: `The run of ${key} is stopped.`, text: `A new run starts ${begins}.` }
		: { lead: ready ? `${key} has a plan.` : `${key} has no plan.`, text: `A run starts ${begins}.` };
	return <>
		<Bar id={textId} lead={line.lead} text={refusal || line.text}><RunButton describedBy={textId} onClick={refusal || view.busy ? undefined : start.onStart} /></Bar>
		{dialog && <RunWithHarnessDialog item={item ?? itemWithoutPlan(card, workspace?.name)} task={queued} workspace={workspace} harness={harness} onClose={() => setDialog(false)} onStarted={(started) => {
			setDialog(false);
			void harness.refresh();
			// The person may only have queued it. Then there is no run to show yet.
			if (queued || startPending(started)) stream?.show(started.id);
			void view.noteTask(started.id);
		}} />}
	</>;
}

function Bar({ id, lead, text, live, children }: Line & { id: string; live?: boolean; children?: ReactNode }) {
	return <section className="chat-headless hx" aria-label="Run headless">
		<Bot size={16} aria-hidden="true" />
		<p id={id} role={live ? 'status' : undefined}><strong>{lead}</strong>{text && ` ${text}`}</p>
		{children}
	</section>;
}

function RunButton({ describedBy, onClick }: { describedBy: string; onClick?: () => void }) {
	return <button type="button" className="secondary hx-small-button" aria-describedby={describedBy} disabled={!onClick} onClick={onClick}><Play size={14} aria-hidden="true" />Run headless</button>;
}
