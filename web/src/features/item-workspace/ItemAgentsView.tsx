import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Bot } from 'lucide-react';
import { api } from '../../shared/api';
import type { EmbeddedAISessionResult, GlobalSessionRow, HarnessRunDetail } from '../../lib/types';
import { AISessionLaunchControl } from '../ai-session/AISessionLaunchControl';
import { HarnessRunWorkbench } from '../harness/HarnessRunWorkbench';
import type { HarnessController } from '../harness/useHarness';
import type { HarnessSessionRow, TerminalSessionRow } from '../sessions/agentSessions';
import { HarnessSessionDetail } from '../sessions/HarnessSessionDetail';
import type { HarnessDetailView } from '../sessions/HarnessSessionDetail';
import { SessionBrowser } from '../sessions/SessionBrowser';
import { hasActiveRun, type CardWork } from '../workstream/harnessJoin';
import { canStartTask, startPending } from '../harness/harnessState';
import type { ItemAgents } from '../workstream/useItemSessions';
import { KeyHeader } from './KeyTabs';
import type { AgentsFrame } from './PlanWorkspace';
import './keyPage.css';

// HeadlessStart is what the New agent row's Headless button does here, or why it cannot.
export type HeadlessStart = { onStart: () => void; label?: string } | { disabledReason: string };

// ItemAgentsView is an item page's Agents tab: Agent Space's session list and detail, kept to the agents of one
// plan or task. Interactive sessions, conversations in the person's own terminal and the harness run share it.
export function ItemAgentsView({ title, path, tabs, actions, frame, itemId, workspaceId, workspaceName, branch, planKey, agents, work, harness, headless, interactiveDisabledReason, onReloadAgents, onBack }: {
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
	onReloadAgents: () => Promise<unknown> | void;
	onBack: () => void;
}) {
	const [message, setMessage] = useState('');
	const [error, setError] = useState('');
	const [focusId, setFocusId] = useState<string>();
	const [harnessView, setHarnessView] = useState<HarnessDetailView>('workbench');
	// The middle shows the chosen agent until the person opens a file from the explorer, and again when they pick one.
	const [agentShown, setAgentShown] = useState(true);

	const rows = useMemo<GlobalSessionRow[]>(() => [...(agents?.live ?? []), ...(agents?.ended ?? [])].map((record) => ({ record, workspaceName: workspaceName ?? 'Workspace', checkoutBranch: branch, planTitle: title, planKey })), [agents?.live, agents?.ended, branch, planKey, title, workspaceName]);
	const terminals = useMemo<TerminalSessionRow[]>(() => (workspaceId ? (agents?.transcripts ?? []).map((transcript) => ({ transcript, workspaceId, itemId, planKey, planTitle: title })) : []), [agents?.transcripts, itemId, planKey, title, workspaceId]);
	const harnessRows = useItemHarnessRows(harness, work);

	const launched = async (result: EmbeddedAISessionResult) => {
		await Promise.resolve(onReloadAgents());
		setFocusId(result.session.id);
		setAgentShown(true);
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
		<div className="item-agents-new-actions">
			{interactiveDisabledReason
				? <button type="button" className="secondary" disabled title={interactiveDisabledReason}>Interactive</button>
				: <AISessionLaunchControl itemId={itemId} buttonLabel="Interactive" onLaunched={setMessage} onError={(caught) => setError(caught instanceof Error ? caught.message : 'The session could not be started.')} onEmbeddedLaunched={(result) => void launched(result)} />}
			{'onStart' in headless
				? <button type="button" className="secondary" title="The harness plans, builds, tests and drafts a pull request in its own worktree" onClick={headless.onStart}><Bot size={14} aria-hidden="true" /> {headless.label ?? 'Headless'}</button>
				: <button type="button" className="secondary" disabled title={headless.disabledReason}><Bot size={14} aria-hidden="true" /> Headless</button>}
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
				renderHarnessDetail={(row) => <HarnessSessionDetail row={row} client={harness.client} onStopRun={harness.cancelRun} decide={{ approve: harness.approve, reject: harness.reject, decisions: harness.state.decisions }} renderWorkbench={(runId) => <HarnessRunWorkbench harness={harness} runId={runId} readerOnly={Boolean(frame)} />} view={harnessView} onViewChange={setHarnessView} hideBranch />}
				onTerminalResumed={launched}
				grouping="plan"
				hideGroupTitles
				toolbar={toolbar}
				focusId={focusId}
				persistKey={`item:${itemId}`}
				onStop={stop}
				onRemove={remove}
				onReload={onReloadAgents}
				emptyMessage="No agent has worked on this yet. Start one with New agent."
				onChoose={() => setAgentShown(true)}
				layout={frame && (({ list, detail }) => frame({ center: detail, centerActive: agentShown, side: list, sideTitle: <><Bot size={16} aria-hidden="true" /> Agents</>, onExplorerNavigate: () => setAgentShown(false) }))}
			/>
		</section>
	);
}

// The harness row of this key: its runs, newest first, each read again when its revision moves.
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

// headlessStart says what Headless does for this key: start its queued task, hand the plan to the harness, or why
// neither can happen now.
export function headlessStart(harness: HarnessController, work: CardWork | undefined, options: { offCheckout?: boolean; onRunWithHarness?: () => void } = {}): HeadlessStart {
	if (!harness.state.status?.enabled) return { disabledReason: 'The harness is off for this workspace. Turn it on in Settings, Harness.' };
	const task = work?.task;
	if (task) {
		if (hasActiveRun(task, work?.run)) return { disabledReason: 'The harness is already working on this.' };
		if (canStartTask(task)) return startPending(task) ? { disabledReason: 'The harness run is starting.' } : { onStart: () => void harness.start(task) };
		return { disabledReason: task.state === 'done' ? 'The harness has finished this task.' : 'The harness is not taking this task now.' };
	}
	if (options.offCheckout) return { disabledReason: 'This plan is on another branch. Switch the checkout to it to start an agent.' };
	return options.onRunWithHarness ? { onStart: options.onRunWithHarness } : { disabledReason: 'The harness cannot run this item.' };
}
