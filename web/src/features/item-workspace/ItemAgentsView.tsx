import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Bot, SquareTerminal } from 'lucide-react';
import { api } from '../../shared/api';
import type { EmbeddedAISessionResult, GlobalSessionRow, HarnessRunDetail, HarnessTask, ItemStatus, VerificationJob } from '../../lib/types';
import { AISessionLaunchControl } from '../ai-session/AISessionLaunchControl';
import { AgentModeTile, agentModeHints as modeHints } from '../ai-session/AgentModeTile';
import type { HarnessController } from '../harness/useHarness';
import type { HarnessSessionRow, TerminalSessionRow } from '../sessions/agentSessions';
import { HarnessSessionDetail } from '../sessions/HarnessSessionDetail';
import { SessionBrowser } from '../sessions/SessionBrowser';
import { hasActiveRun, type CardWork } from '../workstream/harnessJoin';
import { canStartTask, startPending } from '../harness/harnessState';
import type { ItemAgents } from '../workstream/useItemSessions';
import { KeyHeader } from './KeyTabs';
import type { AgentsFrame } from './PlanWorkspace';
import { TaskChatRow } from './TaskChatRow';
import { useAgentsFrame } from './useAgentsFrame';
import { FlowModeSwitch, PlanFlow, useFlowMode, useItemPhases } from '../plan-flow/PlanFlow';
import { itemPipeline } from '../plan-flow/itemPipeline';
import { PipelineStepper } from '../harness/PipelineStepper';
import { readPreference, writePreference } from '../../shared/preferences/store';
import { providerLabel } from '../ai-session/providerDisplay';
import { transcriptActive } from '../workstream/useItemSessions';
import './keyPage.css';

// HeadlessStart is what the New agent row's Headless button does here, or why it cannot.
export type HeadlessStart = { onStart: () => void; label?: string } | { disabledReason: string };

// ItemAgentsView is an item page's Agents tab: Agent Space's session list and detail, kept to the agents of one
// plan or task. Interactive sessions, conversations in the person's own terminal and the headless run share it.
export function ItemAgentsView({ title, path, tabs, actions, frame, itemId, workspaceId, workspaceName, branch, planKey, agents, work, harness, headless, interactiveDisabledReason, planFlow = false, itemStatus = 'in_progress', verification, onOpenQuality, onOpenChat, onReloadAgents, onBack }: {
	title: string;
	path: ReactNode;
	tabs: ReactNode;
	actions?: ReactNode;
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
	/** Shows the plan's flow above an interactive or terminal agent: true where `itemId` is a plan. */
	planFlow?: boolean;
	/** The plan's status in plan.yaml, for the pipeline's Done step. */
	itemStatus?: ItemStatus;
	/** The page's latest verify, for the pipeline's Check step. */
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

	const rows = useMemo<GlobalSessionRow[]>(() => [...(agents?.live ?? []), ...(agents?.ended ?? [])].map((record) => ({ record, workspaceName: workspaceName ?? 'Workspace', checkoutBranch: branch, planTitle: title, planKey })), [agents?.live, agents?.ended, branch, planKey, title, workspaceName]);
	const terminals = useMemo<TerminalSessionRow[]>(() => (workspaceId ? (agents?.transcripts ?? []).map((transcript) => ({ transcript, workspaceId, itemId, planKey, planTitle: title })) : []), [agents?.transcripts, itemId, planKey, title, workspaceId]);
	const harnessRows = useItemHarnessRows(harness, work);

	const launched = async (result: EmbeddedAISessionResult) => {
		await Promise.resolve(onReloadAgents());
		setFocusId(result.session.id);
		agentsFrame.showAgent();
	};
	const stop = async (row: GlobalSessionRow) => {
		await api.cancelEmbeddedAISession(row.record.id);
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
				: <AISessionLaunchControl itemId={itemId} buttonLabel="Interactive" onLaunched={setMessage} onError={(caught) => setError(caught instanceof Error ? caught.message : 'The session could not be started.')} onEmbeddedLaunched={(result) => void launched(result)} />}
			{'onStart' in headless
				? <AgentModeTile icon={Bot} label={headless.label ?? 'Headless'} hint={modeHints.headless} title="Headless plans, builds, tests and drafts a pull request in its own worktree" onClick={headless.onStart} />
				: <AgentModeTile icon={Bot} label="Headless" hint={modeHints.headless} title={headless.disabledReason} disabled />}
		</div>
		{'disabledReason' in headless && <p className="item-agents-new-note">{headless.disabledReason}</p>}
		{message && <p className="item-agents-new-note" role="status">{message}</p>}
		{error && <p className="error" role="alert">{error}</p>}
	</div>;

	return (
		<section className={frame ? 'workspace-page item-agents-page item-agents-framed hx' : 'workspace-page item-agents-page hx'} aria-label={`${title}, agents`}>
			<KeyHeader title={title} path={path} tabs={tabs} actions={actions} onBack={onBack} />
			<SessionBrowser
				rows={rows}
				terminals={terminals}
				harness={harness.state.status?.enabled ? harnessRows : undefined}
				planFlow={planFlow ? <ItemPlanFlow itemId={itemId} planKey={planKey} title={title} agents={agents} status={itemStatus} verification={verification} onOpenQuality={onOpenQuality} onSelectAgent={(id) => { setFocusId(undefined); window.setTimeout(() => { setFocusId(id); agentsFrame.showAgent(); }); }} /> : undefined}
				renderHarnessDetail={(row) => <HarnessSessionDetail row={row} client={harness.client} onStopRun={harness.cancelRun} decide={{ approve: harness.approve, reject: harness.reject, decisions: harness.state.decisions }} hideBranch onRunShown={agentsFrame.onRunShown} />}
				onTerminalResumed={launched}
				grouping="plan"
				hideGroupTitles
				openLatest
				toolbar={<>{toolbar}{work && onOpenChat && <TaskChatRow task={work.task} onOpenChat={onOpenChat} />}</>}
				focusId={focusId}
				persistKey={`item:${itemId}`}
				onStop={stop}
				onRemove={remove}
				onReload={onReloadAgents}
				emptyMessage="No agent has worked on this yet. Start one with New agent."
				onChoose={agentsFrame.showAgent}
				layout={frame && ((parts) => frame(agentsFrame.frameOf(parts)))}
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

// ItemPlanFlow is the plan's progress above an interactive or terminal agent, as a pipeline or as the flow, folded away
// when the person wants the room.
function ItemPlanFlow({ itemId, planKey, title, agents, status, verification, onOpenQuality, onSelectAgent }: { itemId: string; planKey?: string; title: string; agents?: ItemAgents; status: ItemStatus; verification?: VerificationJob | null; onOpenQuality?: () => void; onSelectAgent: (id: string) => void }) {
	const [open, setOpen] = useState(() => readPreference<boolean>(flowOpenKey, (value) => typeof value === 'boolean' ? value : undefined, true));
	const [mode, setMode] = useFlowMode();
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
			<div className="session-harness-steps-bar"><FlowModeSwitch mode={mode} onChange={setMode} /></div>
			{mode === 'flow'
				? <PlanFlow planKey={planKey || 'Plan'} subtitle={title} phases={phases} agents={flowAgents} checks="Tester and reviewer" working={live ? { box: 'implementer', step: 'read' } : undefined} onSelectAgent={onSelectAgent} />
				: <div className="session-harness-steps session-plan-pipeline">
					{/* Drawn once the plan is read, so a step already done does not glow as if it just finished. */}
					{phases.state !== 'loading' && <PipelineStepper
						model={model}
						label={`Steps of ${planKey || 'this plan'}`}
						legend={false}
						hint=""
						onSelect={(card) => {
							if (card.id === 'plan') setMode('flow');
							else if (card.id === 'build' && flowAgents.length) onSelectAgent(flowAgents[0].id);
							else if (card.id === 'check') onOpenQuality?.();
						}}
					/>}
					<p className="session-harness-hint">Plan opens the flow, Build opens the agent, and Check opens Quality.</p>
				</div>}
		</div>}
	</details>;
}
