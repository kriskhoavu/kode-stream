import { useEffect, useState, type MouseEvent } from 'react';
import { FolderGit2, KanbanSquare, Play, Ticket } from 'lucide-react';
import { AgentFace, roleTone } from '../../components/AgentFace';
import type { HarnessApproval, HarnessRun, HarnessRunDetail, HarnessTask } from '../../lib/types';
import { isPlainClick } from '../ai-session/keyLinks';
import { gateAsk } from '../harness/GateCard';
import { canStartTask, startPending } from '../harness/harnessState';
import { HxStatusBadge } from '../harness/HxStatusBadge';
import { PipelineStepper } from '../harness/PipelineStepper';
import { pipelineModel, prLabel } from '../harness/pipeline';
import { StopRunButton, canStopRun } from '../harness/StopRunButton';
import type { HarnessController } from '../harness/useHarness';
import { useNow } from '../harness/useNow';
import { agentRoleLabels, formatAgo, formatCost, plural, stageKindLabels, taskStatus } from '../harness/vocabulary';
import { WorkerChip } from '../harness/WorkerChip';
import { isFinishedTask, taskCardLabels } from '../workstream/harnessJoin';
import type { CreatedTask } from './useChatTasks';

export interface TaskPlaces {
	/** The address of a task's item page. */
	href: (task: HarnessTask) => string;
	open: (task: HarnessTask, view?: 'agents') => void;
	openBoard: (task: HarnessTask) => void;
}

/** A request that the agent created. The person starts it here, and then the card follows its run. */
export function TaskCard({ created, harness, workspaceName, places }: { created: CreatedTask; harness: HarnessController; /** Unset for a workspace that is no longer here. */ workspaceName?: string; places: TaskPlaces }) {
	const { task, text, removed } = created;
	const { state, loadRun } = harness;
	const [asked, setAsked] = useState(false);
	const now = useNow(30_000);
	const run = task?.runId ? state.runs[task.runId] : undefined;
	const detail = task?.runId ? state.details[task.runId] : undefined;
	const version = run ? `${run.revision}:${run.state}:${run.currentStageId}:${run.totals.costUsd}` : '';
	const runId = task?.runId;
	const loaded = state.loaded;
	useEffect(() => {
		if (runId && loaded) void loadRun(runId);
	}, [loadRun, loaded, runId, version]);

	if (!task) return <article className="hx hx-card chat-task is-gone" aria-label="Request">
		<p className="hx-muted" role="status">{removed ? 'This request was removed from the task queue, with its runs.' : 'Reading the request…'}</p>
	</article>;

	const { key } = task.source;
	const kind = taskCardLabels[task.source.kind];
	const fresh = canStartTask(task) && !startPending(task) && !isFinishedTask(task);
	const stopped = fresh && task.state === 'cancelled';
	const gone = task.state === 'dismissed' || task.state === 'stale';
	const off = loaded && !state.status?.enabled;
	const start = async () => {
		setAsked(true);
		await harness.start(task);
	};
	const openPage = (event: MouseEvent) => {
		if (!isPlainClick(event)) return;
		event.preventDefault();
		places.open(task);
	};
	return (
		<article className="hx hx-card chat-task" aria-label={`${kind} ${key}`}>
			<header>
				<span className="chat-task-kind"><Ticket size={13} aria-hidden="true" />{kind}<span aria-hidden="true">·</span><a className="chat-task-key" href={places.href(task)} title={`Open ${key}`} onClick={openPage}>{key}</a></span>
				{workspaceName && <span className="chat-task-workspace" title={workspaceName}><FolderGit2 size={13} aria-hidden="true" /><span>{workspaceName}</span></span>}
				<HxStatusBadge size="sm" status={fresh && !stopped ? 'not_started' : taskStatus(task)} />
			</header>
			<h3>{task.title}</h3>
			<div className="chat-task-facts">
				{text && <details key={fresh ? 'fresh' : 'begun'} open={fresh && !stopped}><summary>What the request says</summary><p>{text}</p></details>}
				<button type="button" className="hx-link chat-task-board" onClick={() => places.openBoard(task)}><KanbanSquare size={14} aria-hidden="true" />Open in Workstream</button>
			</div>
			{task.runId && !stopped && (detail
				? <PipelineStepper model={pipelineModel(detail, now)} label={`Progress for ${key}`} legend={false} />
				: <p className="hx-muted" aria-busy="true">Loading progress for this run…</p>)}
			{run && <RunLine task={task} run={run} detail={detail} waiting={Object.values(state.approvals).find((approval) => approval.taskId === task.id && approval.state === 'requested')} onCancel={(running) => { setAsked(true); return harness.cancelRun(running); }} />}
			{gone && <p className="hx-muted">This request is no longer in the task queue.</p>}
			{startPending(task) && !task.runId && <p className="hx-muted" role="status">The run is starting.</p>}
			{fresh && <footer>
				<p>{off
					? 'Headless is off, so no request can start. Turn it on in Settings, Headless.'
					: stopped
						? 'The run is stopped. Start again begins a new run.'
						: <>{task.resetAt && `The request was reset ${formatAgo(task.resetAt, now)}, and its run is gone. `}Start lets the Planner begin. Nothing runs before that. The run works in its own copy, never in your checkout.</>}</p>
				<button type="button" className="primary" disabled={!loaded || off} onClick={() => void start()}><Play size={14} aria-hidden="true" />{stopped ? 'Start again' : 'Start'}</button>
			</footer>}
			{asked && state.error && <p className="hx-field-error" role="alert">{state.error}</p>}
		</article>
	);
}

// Who works on the run now, or how it ended.
function RunLine({ task, run, detail, waiting, onCancel }: { task: HarnessTask; run: HarnessRun; detail?: HarnessRunDetail; waiting?: HarnessApproval; onCancel: (run: HarnessRun) => Promise<void> }) {
	if (run.state === 'passed') return (
		<div className="chat-task-live">
			<AgentFace status="done" tone={roleTone('coder')} size="sm" />
			<p>{run.prUrl ? <><a className="hx-link" href={run.prUrl} target="_blank" rel="noreferrer">Draft pull request {prLabel(run.prUrl)}</a> is open for review.</> : <>The change is on the branch <code>{run.remoteBranch || run.branch}</code></>}</p>
		</div>
	);
	if (!canStopRun(run)) return null;
	const agent = detail?.agentRuns.find((candidate) => candidate.state === 'running') ?? run.activeAgentRun;
	const progress = !waiting && agent?.progress;
	return (
		<div className="chat-task-live">
			<AgentFace status={waiting ? 'waiting' : 'working'} tone={roleTone(agent?.role ?? 'planner')} size="sm" />
			<div>
				{waiting
					? <p><strong>Waits for you</strong><span className="hx-muted">{gateAsk(waiting)}</span></p>
					: <p>
						<strong>{agent ? agentRoleLabels[agent.role] : run.currentStage ? stageKindLabels[run.currentStage.kind] : 'Headless'}</strong>
						{agent
							? <><WorkerChip engine={agent.engine} model={agent.model} role={agentRoleLabels[agent.role]} /><span className="hx-muted hx-num">{plural(agent.turns, 'turn')} · {formatCost(agent.costUsd)}</span></>
							: <WorkerChip role={run.currentStage?.kind === 'qa' ? 'Tester' : 'Headless'} />}
					</p>}
				{progress && <code title={progress}>{progress}</code>}
			</div>
			<StopRunButton task={task} run={run} working={agent} onCancel={onCancel} />
		</div>
	);
}
