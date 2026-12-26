import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Bot, SquareTerminal } from 'lucide-react';
import { api } from '../../shared/api';
import type { GlobalSessionRow, HarnessRunDetail, HarnessTask, ItemStatus, VerificationJob } from '../../lib/types';
import { stopSession } from '../ai-session/stopSession';
import { AISessionLaunchControl } from '../ai-session/AISessionLaunchControl';
import { AgentModeTile, agentModeHints as modeHints } from '../ai-session/AgentModeTile';
import type { HarnessController } from '../harness/useHarness';
import type { HarnessSessionRow, TerminalSessionRow } from '../sessions/agentSessions';
import { HarnessSessionDetail } from '../sessions/HarnessSessionDetail';
import { SessionBrowser } from '../sessions/SessionBrowser';
import { hasActiveRun, type CardWork } from '../workstream/harnessJoin';
import { canStartTask, startPending } from '../harness/harnessState';
import type { ItemAgents } from '../workstream/useItemSessions';
import { KeyHeader } from './KeyHeader';
import type { AgentsFrame } from './PlanWorkspace';
import { TaskChatRow } from './TaskChatRow';
import { useAgentsFrame } from './useAgentsFrame';
import { useItemPhases } from '../plan-flow/usePhases';
import { itemPipeline } from '../plan-flow/itemPipeline';
import { AgentStream } from '../harness/AgentStream';
import { readPreference, writePreference } from '../../shared/preferences/store';
import { providerLabel } from '../ai-session/providerDisplay';
import { transcriptActive } from '../workstream/useItemSessions';
import './keyPage.css';

// HeadlessStart is what the New agent row's Headless button does here, or why it cannot.
export type HeadlessStart = { onStart: () => void; label?: string } | { disabledReason: string };

// ItemAgentsView is an item page with its agents: Agent Space's session list and detail, kept to the agents of one
// plan or task. Interactive sessions, conversations in the person's own terminal and the headless run share it. In
// the plan page's panels it stays on the page while another Work Item tab is chosen, so a change of tab keeps the
// panels and the chosen agent.
export function ItemAgentsView({ title, path, actions, shown = true, otherLabel, above, frame, itemId, workspaceId, workspaceName, branch, planKey, agents, work, harness, headless, interactiveDisabledReason, planFlow = false, itemStatus = 'in_progress', verification, onOpenQuality, onOpenChat, onReloadAgents, onBack }: {
	title: string;
	path: ReactNode;
	actions?: ReactNode;
	/** The Agents tab is chosen. While it is not, the panels show the file and the other Work Item tab. */
	shown?: boolean;
	/** The page's name while another tab is chosen. */
	otherLabel?: string;
	/** Shown over the New agent row where the page has no panels to hold it. */
	above?: ReactNode;
	/** The plan page's panels: the agent goes in the middle and the list in the side panel. Without it the list and the
	 * agent sit side by side. */
	frame?: (agents: AgentsFrame) => ReactNode;
	/** The item an interactive session attaches to. */
	itemId: string;
	workspaceId?: string;
	workspaceName?: string;
	branch: string;
	planKey?: string;
	agents?: ItemAgents;
	work?: CardWork;
	harness: HarnessController;
	headless: HeadlessStart;
	interactiveDisabledReason?: string;
	/** Shows the plan's progress above an interactive or terminal agent: true where `itemId` is a plan. */
	planFlow?: boolean;
	/** The plan's status in plan.yaml, for the Done step of its progress. */
	itemStatus?: ItemStatus;
	/** The page's latest verify, for the Check step of its progress. */
	verification?: VerificationJob | null;
	onOpenQuality?: () => void;
	onOpenChat?: (chatId: string) => void;
	onReloadAgents: () => Promise<unknown> | void;
	onBack: () => void;
}) {
	const [message, setMessage] = useState('');
	const [error, setError] = useState('');
	const [focusId, setFocusId] = useState<string>();
	const agentsFrame = useAgentsFrame(harness.client);
	// An agent is read and drawn once the Agents tab has been open, then kept.
	const [visited, setVisited] = useState(shown);
	if (shown && !visited) setVisited(true);
	const { showAgent } = agentsFrame;
	useEffect(() => { if (shown) showAgent(); }, [shown, showAgent]);

	const rows = useMemo<GlobalSessionRow[]>(() => [...(agents?.live ?? []), ...(agents?.ended ?? [])].map((record) => ({ record, workspaceName: workspaceName ?? 'Workspace', checkoutBranch: branch, planTitle: title, planKey })), [agents?.live, agents?.ended, branch, planKey, title, workspaceName]);
	const terminals = useMemo<TerminalSessionRow[]>(() => (workspaceId ? (agents?.transcripts ?? []).map((transcript) => ({ transcript, workspaceId, itemId, planKey, planTitle: title })) : []), [agents?.transcripts, itemId, planKey, title, workspaceId]);
	const harnessRows = useItemHarnessRows(harness, visited ? work : undefined);

	const opened = async (sessionId: string) => {
		await Promise.resolve(onReloadAgents());
		setFocusId(sessionId);
		agentsFrame.showAgent();
	};
	const stop = async (row: GlobalSessionRow) => {
		await stopSession(row.record);
		await Promise.resolve(onReloadAgents());
	};
	const remove = async (row: GlobalSessionRow) => {
		await api.deleteSession(row.record.id);
		await Promise.resolve(onReloadAgents());
	};

	const toolbar = <div className="item-agents-new" role="group" aria-label="New agent">
		<span className="item-agents-new-label">New agent</span>
		<div className="agent-modes">
			{interactiveDisabledReason
				? <AgentModeTile icon={SquareTerminal} label="Interactive" hint={modeHints.interactive} title={interactiveDisabledReason} disabled />
				: <AISessionLaunchControl itemId={itemId} buttonLabel="Interactive" onLaunched={setMessage} onError={(caught) => setError(caught instanceof Error ? caught.message : 'The session could not be started.')} onOpened={(sessionId) => void opened(sessionId)} />}
			{'onStart' in headless
				? <AgentModeTile icon={Bot} label={headless.label ?? 'Headless'} hint={modeHints.headless} title="Headless plans, builds, tests and drafts a pull request in its own worktree" onClick={headless.onStart} />
				: <AgentModeTile icon={Bot} label="Headless" hint={modeHints.headless} title={headless.disabledReason} disabled />}
		</div>
		{'disabledReason' in headless && <p className="item-agents-new-note">{headless.disabledReason}</p>}
		{message && <p className="item-agents-new-note" role="status">{message}</p>}
		{error && <p className="error" role="alert">{error}</p>}
	</div>;

	return (
		<section className={frame ? 'workspace-page' : 'workspace-page item-agents-page hx'} aria-label={shown ? `${title}, agents` : otherLabel}>
			<KeyHeader title={title} path={path} actions={actions} onBack={onBack} />
			<SessionBrowser
				rows={rows}
				terminals={terminals}
				harness={harness.state.status?.enabled ? harnessRows : undefined}
				planFlow={planFlow ? <ItemPlanFlow itemId={itemId} planKey={planKey} agents={agents} status={itemStatus} verification={verification} onOpenQuality={onOpenQuality} onSelectAgent={(id) => { setFocusId(undefined); window.setTimeout(() => { setFocusId(id); agentsFrame.showAgent(); }); }} /> : undefined}
				renderHarnessDetail={(row) => <HarnessSessionDetail row={row} client={harness.client} onStopRun={harness.cancelRun} decide={{ approve: harness.approve, reject: harness.reject, decisions: harness.state.decisions }} hideBranch onRunShown={agentsFrame.onRunShown} />}
				onTerminalResumed={(result) => opened(result.session.id)}
				grouping="plan"
				hideGroupTitles
				openLatest
				toolbar={<>{!frame && above}{toolbar}{work && onOpenChat && <TaskChatRow task={work.task} onOpenChat={onOpenChat} />}</>}
				focusId={focusId}
				persistKey={`item:${itemId}`}
				onStop={stop}
				onRemove={remove}
				onReload={onReloadAgents}
				emptyMessage="No agent has worked on this yet. Start one with New agent."
				onChoose={agentsFrame.showAgent}
				layout={frame && ((parts) => { const panels = agentsFrame.frameOf(parts); return frame(visited ? panels : { ...panels, center: null }); })}
			/>
		</section>
	);
}

// Headless row of this key: its runs, newest first, each read again when its revision moves.
function useItemHarnessRows(harness: HarnessController, work?: CardWork): HarnessSessionRow[] {
	const { state, loadRun } = harness;
	const task = work?.task;
	const runs = useMemo(() => (task ? Object.values(state.runs).filter((run) => run.taskId === task.id).sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)) : []), [state.runs, task]);
	const revisions = runs.map((run) => `${run.id}:${run.revision}`).join(',');
	useEffect(() => {
		for (const run of runs) {
			const detail = state.details[run.id];
			if (!detail || detail.run.revision !== run.revision) void loadRun(run.id);
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [revisions]);
	return useMemo(() => {
		if (!task) return [];
		const details = runs.map((run) => state.details[run.id] ? { ...state.details[run.id], run } as HarnessRunDetail : undefined).filter((detail): detail is HarnessRunDetail => Boolean(detail));
		return details.length ? [{ key: task.source.key, task: state.tasks[task.id] ?? task, runs: details }] : [];
	}, [runs, state.details, state.tasks, task]);
}

// headlessStart says what Headless does for this key: open the run dialog, which starts its queued task or hands its
// plan to Headless, or why neither can happen now. `startableTask` is the task that dialog starts.
export function headlessStart(harness: HarnessController, work: CardWork | undefined, options: { offCheckout?: boolean; onRunWithHarness?: () => void } = {}): HeadlessStart {
	if (!harness.state.status?.enabled) return { disabledReason: 'Headless is off for this workspace. Turn it on in Settings, Headless.' };
	const task = work?.task;
	if (task) {
		if (hasActiveRun(task, work?.run)) return { disabledReason: 'Headless is already working on this.' };
		if (canStartTask(task)) {
			if (startPending(task)) return { disabledReason: 'The headless run is starting.' };
			return options.onRunWithHarness ? { onStart: options.onRunWithHarness } : { disabledReason: 'Headless cannot run this item.' };
		}
		return { disabledReason: task.state === 'done' ? 'Headless has finished this task.' : 'Headless is not taking this task now.' };
	}
	if (options.offCheckout) return { disabledReason: 'This plan is on another branch. Switch the checkout to it to start an agent.' };
	return options.onRunWithHarness ? { onStart: options.onRunWithHarness } : { disabledReason: 'Headless cannot run this item.' };
}

// The key's task while Headless can start it: queued, and not asked to start yet.
export function startableTask(work: CardWork | undefined): HarnessTask | undefined {
	const task = work?.task;
	return task && !hasActiveRun(task, work?.run) && canStartTask(task) && !startPending(task) ? task : undefined;
}

const flowOpenKey = 'plan-flow-open';
const livePollMs = 4000;
const idlePollMs = 15000;

// ItemPlanFlow is the plan's progress above an interactive or terminal agent, as an Agent Stream, folded away when the
// person wants the room.
function ItemPlanFlow({ itemId, planKey, agents, status, verification, onOpenQuality, onSelectAgent }: { itemId: string; planKey?: string; agents?: ItemAgents; status: ItemStatus; verification?: VerificationJob | null; onOpenQuality?: () => void; onSelectAgent: (id: string) => void }) {
	const [open, setOpen] = useState(() => readPreference<boolean>(flowOpenKey, (value) => typeof value === 'boolean' ? value : undefined, true));
	const flowAgents = [
		...(agents?.live ?? []).map((record) => ({ id: record.id, label: `Interactive · ${providerLabel(record.provider)}`, live: true })),
		...(agents?.transcripts ?? []).map((transcript) => ({ id: `terminal:${transcript.sessionId}`, label: `Terminal · ${transcript.topic || 'Claude Code'}`, live: transcriptActive(transcript) })),
		...(agents?.ended ?? []).map((record) => ({ id: record.id, label: `Interactive · ${providerLabel(record.provider)}`, live: false })),
	].sort((a, b) => Number(b.live) - Number(a.live));
	const live = flowAgents.some((agent) => agent.live);
	// The checkout's plan is read again while it is open, often while an agent works, so its ticks show uncommitted.
	const phases = useItemPhases(open ? itemId : undefined, undefined, live ? livePollMs : idlePollMs);
	const model = itemPipeline({ phases, agent: live ? flowAgents[0].label : undefined, verification, status });
	return <details className="session-plan-flow" open={open} onToggle={(event) => { const next = event.currentTarget.open; if (next !== open) { setOpen(next); writePreference(flowOpenKey, next); } }}>
		<summary>Progress</summary>
		{open && <div className="session-plan-progress">
			<div className="session-harness-steps session-plan-pipeline">
				{/* Drawn once the plan is read, so a step already done does not glow as if it just finished. */}
				{phases.state !== 'loading' && <AgentStream
					model={model}
					label={`Steps of ${planKey || 'this plan'}`}
					legend={false}
					hint=""
					onSelect={(card) => {
						if (card.id === 'build' && flowAgents.length) onSelectAgent(flowAgents[0].id);
						else if (card.id === 'check') onOpenQuality?.();
					}}
				/>}
				<p className="session-harness-hint">Build opens the agent, and Check opens Quality.</p>
			</div>
		</div>}
	</details>;
}
