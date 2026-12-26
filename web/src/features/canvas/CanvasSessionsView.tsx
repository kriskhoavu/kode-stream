import { useEffect, useMemo, useState } from 'react';
import { api } from '../../shared/api';
import type { CanvasProjection, ClaudeTranscript, GlobalSessionRow, HarnessRunDetail, SafeSessionRecord, WorkspaceConfig } from '../../lib/types';
import { useBoardHarness } from '../workstream/useBoardHarness';
import { transcriptPlan, type AgentSession, type HarnessSessionRow, type PlanRef, type TerminalSessionRow } from '../sessions/agentSessions';
import { useAgentsFrame } from '../item-workspace/useAgentsFrame';
import { AgentSpaceFrame } from './AgentSpaceFrame';
import { stopSession } from '../ai-session/stopSession';
import { cardChatsMovedEvent } from '../ai-session/terminalSessions';
import { HarnessSessionDetail } from '../sessions/HarnessSessionDetail';
import { SessionBrowser } from '../sessions/SessionBrowser';

const harnessRunLimit = 12;

export function CanvasSessionsView({ workspace, workspaceId, workspaceName, checkoutBranch, projection, focusId, onOpenOnBoard, onOpenOnCard, onOpenHarnessRun, onReload }: {
	/** Given, the sessions sit in the plan page's panels, as an item's Agents tab shows them. */
	workspace?: WorkspaceConfig;
	workspaceId: string;
	workspaceName?: string;
	checkoutBranch?: string;
	projection?: CanvasProjection;
	/** A session to select once it is listed, such as one opened from Crew. */
	focusId?: string;
	onOpenOnBoard: (sessionId: string) => void;
	onOpenOnCard?: (itemId: string, sessionId: string) => void;
	onOpenHarnessRun?: (runId: string) => void;
	onReload: () => Promise<unknown> | void;
}) {
	const [records, setRecords] = useState<SafeSessionRecord[]>();
	const [transcripts, setTranscripts] = useState<ClaudeTranscript[]>([]);
	const [error, setError] = useState('');
	const [reloadToken, setReloadToken] = useState(0);

	useEffect(() => {
		const controller = new AbortController();
		setRecords(undefined);
		setError('');
		api.aiSessionRecords(workspaceId, checkoutBranch, controller.signal)
			.then((result) => { if (!controller.signal.aborted) setRecords(result); })
			.catch((caught) => { if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : 'Sessions could not be loaded.'); });
		// Transcripts are optional: a workspace without Claude Code conversations simply has none.
		api.claudeTranscripts(workspaceId, checkoutBranch, controller.signal)
			.then((result) => { if (!controller.signal.aborted) setTranscripts(result); })
			.catch(() => { if (!controller.signal.aborted) setTranscripts([]); });
		return () => controller.abort();
	}, [workspaceId, checkoutBranch, reloadToken]);

	// A turn of a card's chat moves its row, and the list stays on the page meanwhile.
	useEffect(() => {
		const controller = new AbortController();
		const read = () => void api.aiSessionRecords(workspaceId, checkoutBranch, controller.signal).then((result) => { if (!controller.signal.aborted) setRecords(result); }).catch(() => undefined);
		window.addEventListener(cardChatsMovedEvent, read);
		return () => { controller.abort(); window.removeEventListener(cardChatsMovedEvent, read); };
	}, [workspaceId, checkoutBranch]);

	const rows = useMemo<GlobalSessionRow[]>(() => (records ?? []).map((record) => {
		const plan = record.planRef ? projection?.nodes.find((node) => node.plan?.itemId === record.planRef?.itemId)?.plan : undefined;
		return { record, workspaceName: workspaceName ?? 'Workspace', checkoutBranch: checkoutBranch ?? '', planTitle: plan?.title, planKey: plan?.identifier };
	}), [checkoutBranch, projection?.nodes, records, workspaceName]);
	const terminals = useMemo<TerminalSessionRow[]>(() => {
		const plans: PlanRef[] = (projection?.nodes ?? []).flatMap((node) => (node.plan ? [{ itemId: node.plan.itemId, identifier: node.plan.identifier, title: node.plan.title }] : []));
		return transcripts.map((transcript) => {
			const plan = transcriptPlan(transcript, plans);
			return { transcript, workspaceId, itemId: plan?.itemId, planKey: plan?.identifier, planTitle: plan?.title };
		});
	}, [projection?.nodes, transcripts, workspaceId]);
	const harness = useHarnessSessions(workspaceId, Boolean(onOpenHarnessRun));
	const agentsFrame = useAgentsFrame(harness.controller.client);
	const framed = workspace?.id === workspaceId ? workspace : undefined;
	// The plan folder of the chosen agent's item, for the Plan view.
	const planPathOf = (session?: AgentSession) => {
		const itemId = session?.kind === 'interactive' ? session.row.record.planRef?.itemId : session?.kind === 'terminal' ? session.terminal.itemId : undefined;
		return itemId ? records?.find((record) => record.planRef?.itemId === itemId)?.planRef?.itemPath : undefined;
	};
	const stop = async (row: GlobalSessionRow) => {
		await stopSession(row.record);
		setReloadToken((token) => token + 1);
		await Promise.resolve(onReload());
	};
	const remove = async (row: GlobalSessionRow) => {
		await api.deleteSession(row.record.id);
		setRecords((current) => current?.filter((record) => record.id !== row.record.id));
		await Promise.resolve(onReload());
	};

	return <div className={framed ? 'canvas-work-area canvas-sessions-view canvas-sessions-framed' : 'canvas-work-area canvas-sessions-view'}>
{error && <div className="canvas-state error" role="alert">{error}<button type="button" onClick={() => setReloadToken((token) => token + 1)}>Retry</button></div>}
		{!error && !records && <div className="canvas-state" role="status">Loading sessions…</div>}
		{!error && records && <SessionBrowser rows={rows} terminals={terminals} harness={harness.rows} onTerminalResumed={async () => { setReloadToken((token) => token + 1); await Promise.resolve(onReload()); }} renderHarnessDetail={(row) => <HarnessSessionDetail row={row} client={harness.controller.client} onOpenRun={onOpenHarnessRun} onStopRun={harness.controller.cancelRun} decide={{ approve: harness.controller.approve, reject: harness.controller.reject, decisions: harness.controller.state.decisions }} hideBranch={Boolean(framed)} onRunShown={agentsFrame.onRunShown} />} grouping="plan" checkoutBranch={checkoutBranch} focusId={focusId} openLatest persistKey={`workbench:${workspaceId}`} onStop={stop} onRemove={remove} onReload={onReload} onOpenOnBoard={(row) => onOpenOnBoard(row.record.id)} onOpenOnCard={onOpenOnCard ? (row) => { if (row.record.planRef) onOpenOnCard(row.record.planRef.itemId, row.record.id); } : undefined} emptyMessage="No sessions for this workspace and branch." onChoose={agentsFrame.showAgent} layout={framed && ((parts) => <AgentSpaceFrame workspace={framed} frame={agentsFrame.frameOf(parts)} planPath={planPathOf(parts.selected)} />)} />}
	</div>;
}

/** A workspace's newest headless runs, one row per ticket, read again whenever a run moves. */
export function useHarnessSessions(workspaceId: string, wanted: boolean): { rows?: HarnessSessionRow[]; controller: ReturnType<typeof useBoardHarness> } {
	const controller = useBoardHarness();
	const { state, loadRun } = controller;
	const on = wanted && Boolean(state.status?.enabled);
	const runs = useMemo(() => Object.values(state.runs)
		.filter((run) => run.workspaceId === workspaceId)
		.sort((a, b) => Number(b.state === 'running') - Number(a.state === 'running') || Date.parse(b.startedAt) - Date.parse(a.startedAt))
		.slice(0, harnessRunLimit), [state.runs, workspaceId]);
	const revisions = runs.map((run) => `${run.id}:${run.revision}`).join(',');

	// A run's detail carries its agents, so read it again whenever the run changes.
	useEffect(() => {
		if (!on) return;
		for (const run of runs) {
			const detail = state.details[run.id];
			if (!detail || detail.run.revision !== run.revision) void loadRun(run.id);
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [on, revisions]);

	const rows = useMemo(() => {
		if (!on) return undefined;
		const tickets = new Map<string, HarnessSessionRow>();
		for (const run of runs) {
			const detail = state.details[run.id];
			if (!detail) continue;
			const task = state.tasks[run.taskId] ?? detail.task;
			const key = task?.source.key ?? run.id;
			const current: HarnessRunDetail = { ...detail, run };
			const ticket = tickets.get(key);
			if (ticket) ticket.runs.push(current);
			else tickets.set(key, { key, task, runs: [current] });
		}
		// `runs` is already sorted, so each ticket keeps that order.
		return [...tickets.values()];
	}, [on, runs, state.details, state.tasks]);
	return { rows, controller };
}
