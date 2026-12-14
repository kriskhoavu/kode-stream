import { useEffect, useMemo, useRef, useState } from 'react';
import type { HarnessAgentRole, HarnessAgentRun, HarnessApproval, HarnessRun } from '../../lib/types';
import { api } from '../../shared/api';
import { TranscriptTurns } from '../ai-session/TranscriptTurns';
import { AgentFace, roleTone } from '../../components/AgentFace';
import { GateCard } from '../harness/GateCard';
import type { HarnessClient } from '../harness/harnessClient';
import { HxStatusBadge } from '../harness/HxStatusBadge';
import { PipelineStepper } from '../harness/PipelineStepper';
import { pipelineModel } from '../harness/pipeline';
import { useAgentTranscript } from '../harness/runAgents';
import { RunWorkbench } from '../harness/RunWorkbench';
import { CheckerList } from '../harness/workbench/WorkbenchSide';
import { StopRunButton, canStopRun } from '../harness/StopRunButton';
import { agentRoleLabels, formatCost, formatMinutes, hxStatuses, hxSteps, plural } from '../harness/vocabulary';
import type { HxStep } from '../harness/vocabulary';
import '../harness/harness.css';
import { FlowModeSwitch, PlanFlow, useFlowMode, usePhases } from '../plan-flow/PlanFlow';
import type { FlowWorking } from '../plan-flow/PlanFlow';
import { implementationPlanFile } from '../plan-flow/planPhases';
import { readableTurns } from './agentSessions';
import { HarnessReviewPanel } from './HarnessReviewPanel';
import type { ReviewDecide } from './HarnessReviewPanel';
import type { HarnessSessionRow } from './agentSessions';
import { SessionKindTag, focusAgent, harnessAgentLabel, harnessGlyph, harnessRunGlyph, startedAgents } from './SessionCard';
import { SessionChangesPanel } from './SessionChangesPanel';
import type { ChangesSource } from './SessionChangesPanel';
import { formatSessionDate } from './sessionDisplay';

const roleSteps: Record<HarnessAgentRole, HxStep> = { planner: 'plan', plan_reviewer: 'plan_check', coder: 'build', code_reviewer: 'code_check', qa_fixer: 'fix' };

// A choice without a step is the person closing the step they had open.
type StepChoice = { step?: HxStep; agentRunId?: string };

type StepTab = 'output' | 'conversation';

// What a step made: the plan for the plan steps, the findings for a check, the run's changes for Build and Fix.
type StepOutput = 'plan' | 'findings' | 'changes';
// The flow's box and arrow for each agent at work. The plan check belongs to the planner's box, which owns the plan.
const roleWork: Record<HarnessAgentRole, FlowWorking> = {
	planner: { box: 'planner', step: 'write' },
	plan_reviewer: { box: 'planner', step: 'write' },
	coder: { box: 'implementer', step: 'read' },
	code_reviewer: { box: 'checker', step: 'verify' },
	qa_fixer: { box: 'implementer', step: 'report' }
};
const stepOutputs: Partial<Record<HxStep, StepOutput>> = { plan: 'plan', approval: 'plan', plan_check: 'findings', code_check: 'findings', build: 'changes', fix: 'changes' };
const outputLabels: Record<StepOutput, string> = { plan: 'Plan', findings: 'Findings', changes: 'Changes' };

// A step opens on what it made. A step whose agent is still at work has made nothing yet, so it opens on the agent.
function firstTab(step: HxStep | undefined, agent: HarnessAgentRun | undefined): StepTab {
	return step && stepOutputs[step] && agent?.state !== 'running' ? 'output' : 'conversation';
}

// HarnessSessionDetail is one task's headless runs: the questions waiting for a person, the steps, and for the chosen
// step what it made and its agent's conversation.
export function HarnessSessionDetail({ row, client, onOpenRun, onStopRun, decide, hideBranch, onRunShown }: {
	row: HarnessSessionRow;
	client: HarnessClient;
	onOpenRun?: (runId: string) => void;
	onStopRun?: (run: HarnessRun) => Promise<void>;
	decide?: ReviewDecide;
	/** The item page shows the branch in its header already. */
	hideBranch?: boolean;
	/** Told which run the detail shows, the newest unless the person picks another. */
	onRunShown?: (runId: string) => void;
}) {
	const { task } = row;
	const [runId, setRunId] = useState<string>();
	const [pick, setPick] = useState<StepChoice>();
	const [chosenTab, setTab] = useState<StepTab>();
	useEffect(() => { setRunId(undefined); setPick(undefined); setTab(undefined); }, [row.key]);

	const detail = row.runs.find((candidate) => candidate.run.id === runId) ?? row.runs[0];
	const { run } = detail;
	useEffect(() => { onRunShown?.(run.id); }, [onRunShown, run.id]);
	const agents = useMemo(() => startedAgents(detail), [detail]);
	const model = useMemo(() => pipelineModel(detail), [detail]);
	const [flowMode, setFlowMode] = useFlowMode();
	// The run's plan is on its own branch, so Flow reads it from the run, again when the run moves.
	const phases = usePhases(flowMode === 'flow' && client.runPlan ? `${run.id}:${run.revision}` : undefined, async (signal) => {
		const plan = await client.runPlan!(run.id, signal);
		const file = plan.files.find((candidate) => candidate.path.endsWith(implementationPlanFile));
		if (file) return file.content;
		if (plan.files.length > 0) return undefined;
		return { missing: plan.from === '' ? 'This run\'s copy and branch are gone. Once merged, the plan is on the board.' : 'The Planner has not written a plan yet.' };
	});
	// The running agent moves its box; tests run with no agent, in the checker's box.
	const running = agents.find((agentRun) => agentRun.state === 'running');
	const working: FlowWorking | undefined = run.state !== 'running' ? undefined : running ? roleWork[running.role] : run.currentStage?.kind === 'qa' && run.currentStage.state === 'running' ? { box: 'checker', step: 'verify' } : undefined;
	const picked = pick?.agentRunId ? agents.find((agentRun) => agentRun.id === pick.agentRunId) : undefined;
	const atReview = run.state === 'running' && run.currentStage?.kind === 'review';
	const agent: HarnessAgentRun | undefined = pick ? picked : atReview ? undefined : focusAgent(detail);
	const step: HxStep | undefined = pick ? pick.step : atReview ? 'review' : agent ? roleSteps[agent.role] : undefined;
	const rounds = step ? agents.filter((agentRun) => roleSteps[agentRun.role] === step) : [];
	const output = step ? stepOutputs[step] : undefined;
	const tab: StepTab = !agent ? 'output' : !output ? 'conversation' : chosenTab ?? firstTab(step, agent);
	const choose = (next: StepChoice) => { setPick(next); setTab(undefined); };
	const transcript = useAgentTranscript(client, tab === 'conversation' ? agent : undefined);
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
		note: 'The whole run\'s changes, read from its own worktree while it runs and from its branch after. Headless keeps one worktree per run, not per round.'
	}), [run.id, run.state]);
	const sum = (key: 'durationMs' | 'costUsd') => detail.agentRuns.reduce((total, agentRun) => total + agentRun[key], 0);
	const runOrder = [...row.runs].sort((a, b) => Date.parse(a.run.startedAt) - Date.parse(b.run.startedAt));
	// The review gate is answered in Your review. Every other gate waits above the steps.
	const gates = decide ? detail.approvals.filter((approval) => approval.gate !== 'review' && (approval.state === 'requested' || decide.decisions[approval.id])) : [];
	const openAgent = (agentRunId: string) => {
		const own = agents.find((agentRun) => agentRun.id === agentRunId);
		if (own) { setPick({ step: roleSteps[own.role], agentRunId }); setTab('conversation'); }
	};
	// Opens a step's latest round from the flow, the way clicking the step in the pipeline does.
	const openStep = (target: HxStep) => choose({ step: target, agentRunId: agents.filter((agentRun) => roleSteps[agentRun.role] === target).at(-1)?.id });
	const gateCard = (approval: HarnessApproval) => decide && <GateCard
		key={approval.id}
		approval={approval}
		task={task}
		sent={decide.decisions[approval.id]}
		onApprove={(reason) => decide.approve(approval, reason)}
		onReject={(reason, decision) => decide.reject(approval, reason, decision)}
		onOpen={approval.gate === 'plan' ? () => choose({ step: 'approval' }) : undefined}
	/>;

	const runPicker = <select className="session-harness-run-picker" aria-label="Run" value={run.id} onChange={(event) => { setRunId(event.target.value); setPick(undefined); setTab(undefined); }}>
		{row.runs.map((candidate) => <option key={candidate.run.id} value={candidate.run.id}>{`Run ${runOrder.indexOf(candidate) + 1} · ${formatSessionDate(candidate.run.startedAt)} · ${harnessRunGlyph(candidate.run).label}`}</option>)}
	</select>;
	return <div className="session-browser-detail-content session-harness-detail">
		<header className="session-browser-detail-header">
			<div className="session-browser-detail-heading">
				<h3><AgentFace status={harnessRunGlyph(run).status} tone={roleTone((running ?? focusAgent(detail))?.role ?? 'planner')} size="sm" /><SessionKindTag kind="harness" /><span>{task ? `${task.source.key} · ${task.title}` : 'Headless run'}</span></h3>
				<dl>
					{row.runs.length > 1 && <div><dt>Run</dt><dd>{runPicker}</dd></div>}
					{!hideBranch && <div><dt>Branch</dt><dd><code>{branch}</code></dd></div>}
					<div><dt>Started</dt><dd>{formatSessionDate(run.startedAt)}</dd></div>
					<div><dt>Work</dt><dd>{[plural(agents.length, 'round'), formatMinutes(sum('durationMs')), formatCost(sum('costUsd'))].join(' · ')}</dd></div>
				</dl>
			</div>
			<div className="session-browser-detail-actions">
				{onOpenRun && <button type="button" className="secondary" onClick={() => onOpenRun(run.id)}>Open run page</button>}
				{onStopRun && task && canStopRun(run) && <StopRunButton task={task} run={run} onCancel={onStopRun} />}
			</div>
		</header>
		{gates.length > 0 && <div className="session-harness-gates">{gates.map(gateCard)}</div>}
		<section className="session-harness-steps" ref={steps} aria-label="Steps">
			<div className="session-harness-steps-bar"><FlowModeSwitch mode={flowMode} onChange={setFlowMode} /></div>
			{flowMode === 'flow' ? <PlanFlow planKey={task?.source.key ?? 'Plan'} subtitle={task?.title ?? 'Headless run'} phases={phases} agents={[]} builds="Build and fix" checks="Code check and test" working={working} onOpenBuilds={() => openStep('build')} onOpenPlan={() => openStep('plan')} onOpenChecks={() => openStep('code_check')} /> : <>
			<PipelineStepper
				model={model}
				label={`Steps of ${task?.source.key ?? 'this run'}`}
				selectedId={step ?? ''}
				legend={false}
				onSelect={(card) => {
					if (card.step === step) { choose({}); return; }
					const own = agents.filter((agentRun) => roleSteps[agentRun.role] === card.step);
					choose({ step: card.step, agentRunId: own.at(-1)?.id });
				}}
			/>
			<p className="session-harness-hint">Click a step to see what it made and its agent&apos;s conversation, and click it again to close it. Your review is where you try the change yourself.</p>
			</>}
		</section>
		{step === 'review' && <HarnessReviewPanel detail={detail} task={task} changes={changes} decide={decide} />}
		{(step ? step !== 'review' : !pick) && <div className="session-harness-agent-bar">
			{agent
				? <p className="session-harness-agent">
					<AgentFace status={harnessGlyph(agent).status} tone={roleTone(agent.role)} size="sm" />
					<strong>{`${agentRoleLabels[agent.role]} · round ${agent.round}`}</strong>
					<HxStatusBadge status={harnessGlyph(agent).status} label={harnessGlyph(agent).label} size="sm" className="session-harness-agent-state" />
					<span>{harnessAgentLabel(agent)}</span>
					<span>{[plural(agent.turns, 'turn'), formatMinutes(agent.durationMs), formatCost(agent.costUsd)].join(' · ')}</span>
				</p>
				: !output && <p className="session-harness-agent muted">{step ? `${hxSteps[step].label} has no agent conversation in this run. Its record is on the run page.` : 'No agent has started in this run yet.'}</p>}
			{rounds.length > 1 && <div className="session-harness-rounds" role="group" aria-label={`Rounds of ${step ? hxSteps[step].label : 'this step'}`}>
				<span className="session-harness-rounds-label">Rounds</span>
				{rounds.map((agentRun, index) => {
					const glyph = harnessGlyph(agentRun);
					const on = agentRun.id === agent?.id;
					return <button key={agentRun.id} type="button" className={on ? 'session-harness-round active' : 'session-harness-round'} aria-pressed={on} title={`${agentRoleLabels[agentRun.role]} · round ${agentRun.round} · ${glyph.label}`} onClick={() => setPick({ step: roleSteps[agentRun.role], agentRunId: agentRun.id })}>
						<i className={`hx-swatch hx-tone-${hxStatuses[glyph.status].tone}`} aria-hidden="true" />{index + 1}
					</button>;
				})}
			</div>}
		</div>}
		{step !== 'review' && output && agent && <div className="hx-tabs session-browser-detail-tabs" role="tablist" aria-label="Step detail tabs">
			<button type="button" role="tab" className={tab === 'output' ? 'on' : ''} aria-selected={tab === 'output'} onClick={() => setTab('output')}>{outputLabels[output]}</button>
			<button type="button" role="tab" className={tab === 'conversation' ? 'on' : ''} aria-selected={tab === 'conversation'} onClick={() => setTab('conversation')}>Conversation</button>
		</div>}
		{step !== 'review' && output && tab === 'output' && <div className="session-harness-output">
			{output === 'plan' && <RunWorkbench client={client} detail={detail} readerOnly />}
			{output === 'findings' && <CheckerList agentRuns={agent ? [agent] : rounds} onOpenRun={openAgent} />}
			{output === 'changes' && <SessionChangesPanel source={changes} />}
		</div>}
		{step !== 'review' && agent && tab === 'conversation' && <div className="session-harness-conversation">
			{transcript.error
				? <p className="error" role="alert">{transcript.error}</p>
				: <TranscriptTurns className="hx-transcript session-transcript" turns={readable} label={`${agentRoleLabels[agent.role]} conversation`} placeholder="Reading the conversation…" names={{ user: 'Headless', assistant: agentRoleLabels[agent.role] }} userFoldLabel="The brief Headless gave it" live={agent.state === 'running'} assistantTone={roleTone(agent.role)} />}
		</div>}
	</div>;
}
