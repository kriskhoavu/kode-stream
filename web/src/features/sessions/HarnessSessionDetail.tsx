import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { HarnessAgentRole, HarnessAgentRun, HarnessRun } from '../../lib/types';
import { api } from '../../shared/api';
import { TranscriptTurns } from '../ai-session/TranscriptTurns';
import type { HarnessClient } from '../harness/harnessClient';
import { HxStatusBadge } from '../harness/HxStatusBadge';
import { PipelineStepper } from '../harness/PipelineStepper';
import { pipelineModel } from '../harness/pipeline';
import { useAgentTranscript } from '../harness/runAgents';
import { StopRunButton, canStopRun } from '../harness/StopRunButton';
import { agentRoleLabels, formatCost, formatMinutes, hxStatuses, hxSteps, plural } from '../harness/vocabulary';
import type { HxStep } from '../harness/vocabulary';
import '../harness/harness.css';
import { readableTurns } from './agentSessions';
import { HarnessReviewPanel } from './HarnessReviewPanel';
import type { ReviewDecide } from './HarnessReviewPanel';
import type { HarnessSessionRow } from './agentSessions';
import { SessionKindTag, focusAgent, harnessAgentLabel, harnessGlyph, harnessRunGlyph, startedAgents } from './SessionCard';
import { SessionChangesPanel } from './SessionChangesPanel';
import type { ChangesSource } from './SessionChangesPanel';
import { formatSessionDate } from './sessionDisplay';

const roleSteps: Record<HarnessAgentRole, HxStep> = { planner: 'plan', plan_reviewer: 'plan_check', coder: 'build', code_reviewer: 'code_check', qa_fixer: 'fix' };

type StepChoice = { step: HxStep; agentRunId?: string };

export type HarnessDetailView = 'steps' | 'workbench';

export function HarnessSessionDetail({ row, client, onOpenRun, onStopRun, decide, renderWorkbench, view: shownView, onViewChange, hideBranch, onRunShown }: {
	row: HarnessSessionRow;
	client: HarnessClient;
	onOpenRun?: (runId: string) => void;
	onStopRun?: (run: HarnessRun) => Promise<void>;
	decide?: ReviewDecide;
	/** The run's full workbench. Given, a Steps and Workbench switch picks between it and the compact steps. */
	renderWorkbench?: (runId: string) => ReactNode;
	/** The item page shows the branch in its header already. */
	hideBranch?: boolean;
	view?: HarnessDetailView;
	onViewChange?: (view: HarnessDetailView) => void;
	/** Told which run the detail shows, the newest unless the person picks another. */
	onRunShown?: (runId: string) => void;
}) {
	const [ownView, setOwnView] = useState<HarnessDetailView>('steps');
	const view: HarnessDetailView = renderWorkbench ? shownView ?? ownView : 'steps';
	const changeView = (next: HarnessDetailView) => { setOwnView(next); onViewChange?.(next); };
	const { task } = row;
	const [runId, setRunId] = useState<string>();
	const [pick, setPick] = useState<StepChoice>();
	const [tab, setTab] = useState<'conversation' | 'changes'>('conversation');
	useEffect(() => { setRunId(undefined); setPick(undefined); setTab('conversation'); }, [row.key]);

	const detail = row.runs.find((candidate) => candidate.run.id === runId) ?? row.runs[0];
	const { run } = detail;
	useEffect(() => { onRunShown?.(run.id); }, [onRunShown, run.id]);
	const agents = useMemo(() => startedAgents(detail), [detail]);
	const model = useMemo(() => pipelineModel(detail), [detail]);
	const picked = pick?.agentRunId ? agents.find((agentRun) => agentRun.id === pick.agentRunId) : undefined;
	const atReview = run.state === 'running' && run.currentStage?.kind === 'review';
	const agent: HarnessAgentRun | undefined = pick ? picked : atReview ? undefined : focusAgent(detail);
	const step: HxStep | undefined = pick?.step ?? (atReview ? 'review' : agent ? roleSteps[agent.role] : undefined);
	const rounds = step ? agents.filter((agentRun) => roleSteps[agentRun.role] === step) : [];
	const transcript = useAgentTranscript(client, agent);
	const readable = useMemo(() => readableTurns(transcript.turns), [transcript.turns]);
	const steps = useRef<HTMLElement>(null);
	useEffect(() => {
		// Scroll only the stepper. scrollIntoView would also move the panes around it.
		const list = steps.current?.querySelector<HTMLElement>('.hx-stepper');
		const chosen = list?.querySelector<HTMLElement>('.hx-stage.selected');
		if (!list || !chosen) return;
		const box = list.getBoundingClientRect();
		const card = chosen.getBoundingClientRect();
		if (card.left < box.left) list.scrollLeft -= box.left - card.left + 8;
		else if (card.right > box.right) list.scrollLeft += card.right - box.right + 8;
	}, [step, run.id]);

	const branch = run.prUrl && run.remoteBranch ? run.remoteBranch : run.branch;
	const changes = useMemo<ChangesSource>(() => ({
		id: run.id,
		live: run.state === 'running',
		loadChanges: (id, signal) => api.harnessRunChanges(id, signal),
		loadDiff: (id, path, signal) => api.harnessRunFileDiff(id, path, signal),
		note: 'The whole run\'s changes, read from its own worktree while it runs and from its branch after. The harness keeps one worktree per run, not per round.'
	}), [run.id, run.state]);
	const sum = (key: 'durationMs' | 'costUsd') => detail.agentRuns.reduce((total, agentRun) => total + agentRun[key], 0);
	const runOrder = [...row.runs].sort((a, b) => Date.parse(a.run.startedAt) - Date.parse(b.run.startedAt));

	return <div className="session-browser-detail-content session-harness-detail">
		<header className="session-browser-detail-header">
			<div className="session-browser-detail-heading">
				<h3><SessionKindTag kind="harness" /><span>{task ? `${task.source.key} · ${task.title}` : 'Harness run'}</span></h3>
				{view === 'steps' && <dl>
					{row.runs.length > 1 && <div><dt>Run</dt><dd><select className="session-harness-run-picker" aria-label="Run" value={run.id} onChange={(event) => { setRunId(event.target.value); setPick(undefined); }}>
							{row.runs.map((candidate) => <option key={candidate.run.id} value={candidate.run.id}>{`Run ${runOrder.indexOf(candidate) + 1} · ${formatSessionDate(candidate.run.startedAt)} · ${harnessRunGlyph(candidate.run).label}`}</option>)}
						</select></dd></div>}
					{!hideBranch && <div><dt>Branch</dt><dd><code>{branch}</code></dd></div>}
					<div><dt>Started</dt><dd>{formatSessionDate(run.startedAt)}</dd></div>
					<div><dt>Work</dt><dd>{[plural(agents.length, 'round'), formatMinutes(sum('durationMs')), formatCost(sum('costUsd'))].join(' · ')}</dd></div>
				</dl>}
			</div>
			<div className="session-browser-detail-actions">
				{renderWorkbench && <div className="hx-seg hx-seg-small session-harness-views" role="tablist" aria-label="Run view">
					<button type="button" role="tab" aria-selected={view === 'steps'} className={view === 'steps' ? 'on' : ''} title="Each step's agent and its conversation" onClick={() => changeView('steps')}>Steps</button>
					<button type="button" role="tab" aria-selected={view === 'workbench'} className={view === 'workbench' ? 'on' : ''} title="The run's plan, changes and agents, with its checker and answers" onClick={() => changeView('workbench')}>Workbench</button>
				</div>}
				{onOpenRun && <button type="button" className="secondary" onClick={() => onOpenRun(run.id)}>Open run page</button>}
				{view === 'steps' && onStopRun && task && canStopRun(run) && <StopRunButton task={task} run={run} onCancel={onStopRun} />}
			</div>
		</header>
		{view === 'workbench' && row.runs.length > 1 && <label className="session-harness-run-choice">Run <select className="session-harness-run-picker" aria-label="Run" value={run.id} onChange={(event) => { setRunId(event.target.value); setPick(undefined); }}>
			{row.runs.map((candidate) => <option key={candidate.run.id} value={candidate.run.id}>{`Run ${runOrder.indexOf(candidate) + 1} · ${formatSessionDate(candidate.run.startedAt)} · ${harnessRunGlyph(candidate.run).label}`}</option>)}
		</select></label>}
		{view === 'workbench' && <div className="session-harness-workbench">{renderWorkbench?.(run.id)}</div>}
		{view === 'steps' && <>
		<section className="session-harness-steps" ref={steps} aria-label="Steps">
			<PipelineStepper
				model={model}
				label={`Steps of ${task?.source.key ?? 'this run'}`}
				selectedId={step}
				legend={false}
				onSelect={(card) => {
					const own = agents.filter((agentRun) => roleSteps[agentRun.role] === card.step);
					setPick({ step: card.step, agentRunId: own.at(-1)?.id });
					setTab('conversation');
				}}
			/>
			<p className="session-harness-hint">Click a step to read its agent&apos;s conversation, or Your review to try the change yourself. Other questions and approvals are on the run page.</p>
		</section>
		{step === 'review' && <HarnessReviewPanel detail={detail} task={task} changes={changes} decide={decide} />}
		{step !== 'review' && <div className="session-harness-agent-bar">
			{agent
				? <p className="session-harness-agent">
					<strong>{`${agentRoleLabels[agent.role]} · round ${agent.round}`}</strong>
					<HxStatusBadge status={harnessGlyph(agent).status} label={harnessGlyph(agent).label} size="sm" className="session-harness-agent-state" />
					<span>{harnessAgentLabel(agent)}</span>
					<span>{[plural(agent.turns, 'turn'), formatMinutes(agent.durationMs), formatCost(agent.costUsd)].join(' · ')}</span>
				</p>
				: <p className="session-harness-agent muted">{step ? `${hxSteps[step].label} has no agent conversation in this run. Its record is on the run page.` : 'No agent has started in this run yet.'}</p>}
			{rounds.length > 1 && <div className="session-harness-rounds" role="group" aria-label={`Rounds of ${step ? hxSteps[step].label : 'this step'}`}>
				<span className="session-harness-rounds-label">Rounds</span>
				{rounds.map((agentRun, index) => {
					const glyph = harnessGlyph(agentRun);
					const on = agentRun.id === agent?.id;
					return <button key={agentRun.id} type="button" className={on ? 'session-harness-round active' : 'session-harness-round'} aria-pressed={on} title={`${agentRoleLabels[agentRun.role]} · round ${agentRun.round} · ${glyph.label}`} onClick={() => { setPick({ step: roleSteps[agentRun.role], agentRunId: agentRun.id }); setTab('conversation'); }}>
						<i className={`hx-swatch hx-tone-${hxStatuses[glyph.status].tone}`} aria-hidden="true" />{index + 1}
					</button>;
				})}
			</div>}
		</div>}
		{step !== 'review' && agent && <>
			<div className="hx-tabs session-browser-detail-tabs" role="tablist" aria-label="Session detail tabs">
				<button type="button" role="tab" className={tab === 'conversation' ? 'on' : ''} aria-selected={tab === 'conversation'} onClick={() => setTab('conversation')}>Conversation</button>
				<button type="button" role="tab" className={tab === 'changes' ? 'on' : ''} aria-selected={tab === 'changes'} onClick={() => setTab('changes')}>Changes</button>
			</div>
			{tab === 'conversation' && <div className="session-harness-conversation">
				{transcript.error
					? <p className="error" role="alert">{transcript.error}</p>
					: <TranscriptTurns className="hx-transcript session-transcript" turns={readable} label={`${agentRoleLabels[agent.role]} conversation`} placeholder="Reading the conversation…" names={{ user: 'Harness', assistant: agentRoleLabels[agent.role] }} userFoldLabel="The brief the harness gave it" />}
			</div>}
			{tab === 'changes' && <SessionChangesPanel source={changes} />}
		</>}
		</>}
	</div>;
}
