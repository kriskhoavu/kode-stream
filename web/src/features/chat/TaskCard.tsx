import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { FolderGit2, KanbanSquare, PanelRight, Play, Ticket } from 'lucide-react';
import { AgentFace, roleTone } from '../../components/AgentFace';
import type { HarnessApproval, HarnessRun, HarnessRunDetail, HarnessTask } from '../../lib/types';
import { isPlainClick } from '../ai-session/keyLinks';
import { copyCodeBlock, renderMarkdown } from '../content-viewer/renderers/MarkdownPreview';
import { gateAsk } from '../harness/GateCard';
import { canStartTask, startPending } from '../harness/harnessState';
import { HxStatusBadge } from '../harness/HxStatusBadge';
import { StreamRail } from '../harness/AgentStream';
import { pipelineModel, prLabel } from '../harness/pipeline';
import { StopRunButton, canStopRun } from '../harness/StopRunButton';
import type { HarnessController } from '../harness/useHarness';
import { useNow } from '../harness/useNow';
import { agentRoleLabels, formatAgo, formatCost, plural, stageKindLabels, taskStatus } from '../harness/vocabulary';
import { WorkerChip } from '../harness/WorkerChip';
import { isFinishedTask, queuedBehind, startingText, taskCardLabels, waitsForRole } from '../workstream/harnessJoin';
import type { CreatedTask } from './useChatTasks';

export interface TaskPlaces {
	/** The address of a task's item page. */
	href: (task: HarnessTask) => string;
	/** Opens a task's item page. */
	open: (task: HarnessTask, view?: 'agents') => void;
}

/** The Agent Stream panel, as a card sees it. */
export interface TaskStream {
	/** The request whose run the panel shows now. Unset while the panel is closed. */
	shownId?: string;
	/** Opens the panel on a request, or closes it when it shows that request. */
	toggle: (taskId: string) => void;
	/** Opens the panel on a run. */
	show: (taskId: string) => void;
}

/** A request that the agent created, or the card that the person ran headless from this chat. The person starts a request here, and then the card follows its run. */
export function TaskCard({ created, harness, workspaceName, places, stream }: { created: CreatedTask; harness: HarnessController; /** Unset for a workspace that is no longer here. */ workspaceName?: string; places: TaskPlaces; stream?: TaskStream }) {
	const { task, text, removed } = created;
	const { state } = harness;
	const [asked, setAsked] = useState(false);
	const now = useNow(30_000);
	const run = task?.runId ? state.runs[task.runId] : undefined;
	const detail = task?.runId ? state.details[task.runId] : undefined;
	const loaded = state.loaded;

	if (!task) return <article className="hx hx-card chat-task is-gone" aria-label="Request">
		<p className="hx-muted" role="status">{removed ? 'This request was removed from the task queue, with its runs.' : 'Reading the request…'}</p>
	</article>;

	const { key } = task.source;
	const kind = taskCardLabels[task.source.kind];
	const fresh = canStartTask(task) && !startPending(task) && !isFinishedTask(task);
	const stopped = fresh && task.state === 'cancelled';
	const gone = task.state === 'dismissed' || task.state === 'stale';
	const off = loaded && !state.status?.enabled;
	// A started request waits while the workspace's runs hold every place.
	const ahead = queuedBehind(task, state);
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
				<button type="button" className="hx-link chat-task-board" onClick={() => places.open(task)}><KanbanSquare size={14} aria-hidden="true" />Open in Workstream</button>
				{ahead.length
					? <HxStatusBadge size="sm" status="queued" label={`After ${ahead[0]}${ahead.length > 1 ? ` +${ahead.length - 1}` : ''}`} />
					: <HxStatusBadge size="sm" status={fresh && !stopped ? 'not_started' : taskStatus(task)} />}
			</header>
			<h3>{task.title}</h3>
			{text && <details key={fresh ? 'fresh' : 'begun'} className="chat-task-says" open={fresh && !stopped}><summary>What the request says</summary><RequestText text={text} /></details>}
			{task.runId && !stopped && <div className="chat-task-stream">
				{detail ? <StreamRail model={pipelineModel(detail, now)} /> : <p className="hx-muted" aria-busy="true">Loading progress for this run…</p>}
				{stream && <button type="button" className="secondary hx-small-button" aria-pressed={stream.shownId === task.id} onClick={() => stream.toggle(task.id)}><PanelRight size={14} aria-hidden="true" />Agent Stream</button>}
			</div>}
			{run && <RunLine task={task} run={run} detail={detail} waiting={Object.values(state.approvals).find((approval) => approval.taskId === task.id && approval.state === 'requested')} onCancel={(running) => { setAsked(true); return harness.cancelRun(running); }} />}
			{gone && <p className="hx-muted">This request is no longer in the task queue.</p>}
			{startPending(task) && !task.runId && <p className="hx-muted" role="status">{startingText(task, state)}</p>}
			{fresh && <footer>
				<p>{off
					? 'Headless is off, so no request can start. Turn it on in Settings, Headless.'
					: stopped
						? 'The run is stopped. Start again begins a new run.'
						: <>{task.resetAt && `The request was reset ${formatAgo(task.resetAt, now)}, and its run is gone. `}{task.plan ? 'Start begins at the plan check.' : 'Start lets the Planner begin.'} Nothing runs before that. The run works in its own copy, never in your checkout.</>}</p>
				<button type="button" className="primary" disabled={!loaded || off} onClick={() => void start()}><Play size={14} aria-hidden="true" />{stopped ? 'Start again' : 'Start'}</button>
			</footer>}
			{asked && state.error && (state.errorAbout ?? task.id) === task.id && <p className="hx-field-error" role="alert">{state.error}</p>}
		</article>
	);
}

// What the request says, as Markdown. It shows as plain text until the Markdown is ready, so nothing flashes.
function RequestText({ text }: { text: string }) {
	const [html, setHtml] = useState<{ source: string; value: string }>();
	useEffect(() => {
		let current = true;
		void renderMarkdown(text).then((value) => { if (current) setHtml({ source: text, value }); }).catch(() => undefined);
		return () => { current = false; };
	}, [text]);
	const inner = useMemo(() => ({ __html: html?.value ?? '' }), [html]);
	if (!html || html.source !== text) return <p className="chat-task-text">{text}</p>;
	return <div className="chat-task-text content-viewer-markdown" onClick={copyCodeBlock} dangerouslySetInnerHTML={inner} />;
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
	const held = waiting || agent?.state === 'running' ? undefined : waitsForRole(run);
	const progress = !waiting && agent?.progress;
	return (
		<div className="chat-task-live">
			<AgentFace status={waiting ? 'waiting' : held ? 'queued' : 'working'} tone={roleTone(agent?.role ?? 'planner')} size="sm" />
			<div>
				{waiting
					? <p><strong>Waits for you</strong><span className="hx-muted">{gateAsk(waiting)}</span></p>
					: held ? <p><strong>{`Waits for the ${held}`}</strong><span className="hx-muted">The run goes on when that role is free.</span></p>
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
