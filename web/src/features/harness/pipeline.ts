import type { HarnessAgentRole, HarnessAgentRun, HarnessApproval, HarnessRun, HarnessRunDetail, HarnessStage, HarnessStageKind } from '../../lib/types';
import type { HxStatus, HxStep } from './vocabulary';
import { agentRoleLabels, agentRunStatus, channelLabels, engineLabel, formatCost, formatMinutes, hxSteps, modelLabel, plural, stageStatus } from './vocabulary';

export interface StepCard {
	id: string;
	step: HxStep;
	label: string;
	status: HxStatus;
	meta: string[];
	since?: string;
	current: boolean;
	agentRun?: HarnessAgentRun;
	/** What the step does, when it is not a headless step's own explanation. */
	hint?: string;
	/** What does the step, when it is no agent: a person, the project's tests, or the hand-off. */
	kind?: StepKind;
	/** Who does the step, under its name. */
	who?: string;
	/** The line of work: what the agent does now, or what it made. */
	does?: string;
	/** The round in play out of the limit, for a step that may run again. */
	rounds?: StepRounds;
}

export type StepKind = 'person' | 'tests' | 'handoff';

export interface StepRounds {
	now: number;
	of: number;
	unit: 'round' | 'run';
}

export interface StepGroup {
	id: string;
	label: string;
	cards: StepCard[];
}

export interface PipelineModel {
	groups: StepGroup[];
	current?: StepCard;
	activeGroup: number;
}

function latest(agentRuns: HarnessAgentRun[], stageId: string | undefined, roles: HarnessAgentRole[]): HarnessAgentRun | undefined {
	return agentRuns
		.filter((agentRun) => agentRun.stageId === stageId && roles.includes(agentRun.role))
		.sort((a, b) => a.round - b.round || Date.parse(a.startedAt ?? '') - Date.parse(b.startedAt ?? ''))
		.at(-1);
}

function sum(agentRuns: HarnessAgentRun[], key: 'turns' | 'durationMs' | 'costUsd'): number {
	return agentRuns.reduce((total, agentRun) => total + agentRun[key], 0);
}

function fallback(stage: HarnessStage | undefined, producer: boolean): HxStatus {
	if (!stage) return 'not_started';
	if (stage.state === 'running') return producer ? 'working' : 'not_started';
	if (stage.state === 'awaiting_approval') return 'waiting';
	return stageStatus(stage.state);
}

// The round of a stage that has begun and may run again.
function roundsOf(stage: HarnessStage | undefined, unit: StepRounds['unit']): StepRounds | undefined {
	return stage && stage.maxRounds > 1 && stage.round > 0 && stage.state !== 'pending' ? { now: stage.round, of: stage.maxRounds, unit } : undefined;
}

function agentCard(id: string, step: HxStep, stage: HarnessStage | undefined, agentRuns: HarnessAgentRun[], roles: HarnessAgentRole[], producer: boolean, idleNote: string): StepCard {
	const mine = agentRuns.filter((agentRun) => agentRun.stageId === stage?.id && roles.includes(agentRun.role));
	const last = latest(agentRuns, stage?.id, roles);
	const status = last ? agentRunStatus(last.state, last.verdict) : fallback(stage, producer);
	const meta: string[] = [];
	if (last?.state === 'running') {
		meta.push(plural(last.turns, 'turn'), formatCost(last.costUsd));
	} else if (mine.length) {
		if (!producer && last?.verdict) meta.push(last.verdict === 'approve' ? 'approved' : `${last.blocking} must fix`);
		if (producer && mine.length > 1) meta.push(plural(new Set(mine.map((agentRun) => agentRun.round)).size, 'round'));
		meta.push(formatMinutes(sum(mine, 'durationMs')), formatCost(sum(mine, 'costUsd')));
	} else if (status === 'not_started') {
		meta.push(idleNote);
	}
	const role = agentRoleLabels[last?.role ?? roles[0]];
	return {
		id, step, label: hxSteps[step].label, status, meta, since: last?.state === 'running' ? last.startedAt : undefined, current: false, agentRun: last,
		who: last ? `${role} · ${modelLabel(last.model) || engineLabel(last.engine)}` : role,
		does: last?.state === 'running' ? last.progress : last?.summary,
		rounds: producer ? roundsOf(stage, 'round') : undefined
	};
}

function approvalCard(id: string, step: HxStep, stage: HarnessStage | undefined, approval: HarnessApproval | undefined, idleNote: string, now: number): StepCard {
	let status: HxStatus = stage ? stageStatus(stage.state) : 'not_started';
	if (stage?.state === 'awaiting_approval' || approval?.state === 'requested') status = 'waiting';
	if (approval?.state === 'approved') status = 'done';
	if (approval?.state === 'rejected') status = 'needs_fix';
	const meta: string[] = [];
	if (approval?.decidedBy && approval.state !== 'requested') {
		meta.push(`${approval.decidedBy.displayName} · ${approval.channel ? channelLabels[approval.channel] : 'here'}`);
		if (approval.decidedAt) meta.push(ago(approval.decidedAt, now));
	} else if (status === 'waiting') {
		meta.push('waiting on you');
	} else if (status === 'not_started') {
		meta.push(idleNote);
	}
	return { id, step, label: hxSteps[step].label, status, meta, since: status === 'waiting' ? stage?.startedAt : undefined, current: false, kind: 'person', who: 'A person decides' };
}

function ago(at: string, now: number): string {
	const minutes = Math.max(0, Math.round((now - Date.parse(at)) / 60_000));
	return minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
}

function roundLabel(name: string, stage: HarnessStage | undefined): string {
	return stage && stage.maxRounds > 1 && stage.state !== 'pending' ? `${name} · round ${stage.round} of ${stage.maxRounds}` : name;
}

export function pipelineModel(detail: HarnessRunDetail, now = Date.now()): PipelineModel {
	// Stages arrive by ordinal then creation, so the last of a kind is the one in play.
	const stageOf = (kind: HarnessStageKind) => detail.stages.filter((stage) => stage.kind === kind).at(-1);
	const approvalOf = (gate: HarnessApproval['gate']) => detail.approvals
		.filter((approval) => approval.gate === gate)
		.sort((a, b) => Date.parse(a.requestedAt) - Date.parse(b.requestedAt))
		.at(-1);
	const plan = stageOf('plan');
	const implement = stageOf('implement');
	const qa = stageOf('qa');
	const start = approvalOf('start');

	const startCard: StepCard = start
		? approvalCard('start', 'start', undefined, start, 'you start it', now)
		: { id: 'start', step: 'start', label: hxSteps.start.label, status: 'done', meta: ['started on its own'], current: false, kind: 'person' };

	const testStatus: HxStatus = qa ? (qa.state === 'awaiting_approval' ? 'waiting' : stageStatus(qa.state)) : 'not_started';
	const testCard: StepCard = {
		id: 'test', step: 'test', label: hxSteps.test.label, status: testStatus,
		meta: testStatus === 'not_started' ? ['runs twice'] : qa?.state === 'running' ? [`run ${qa.round} of ${qa.maxRounds}`] : qa ? [formatMinutes(qa.durationMs)] : [],
		since: qa?.state === 'running' ? qa.startedAt : undefined, current: false,
		kind: 'tests', who: "The project's tests", rounds: roundsOf(qa, 'run')
	};
	const fixCard = agentCard('fix', 'fix', qa, detail.agentRuns, ['qa_fixer'], true, 'only if a test fails');
	if (qa && qa.state === 'passed' && !fixCard.agentRun) {
		fixCard.status = 'skipped';
		fixCard.meta = ['not needed'];
	} else if (!fixCard.agentRun && fixCard.status === 'working') {
		fixCard.status = 'not_started';
		fixCard.meta = ['only if a test fails'];
	}

	const draft = stageOf('draft_pr');
	const review = stageOf('review');
	const reviewCard = approvalCard('review', 'review', review, approvalOf('review'), 'after the tests', now);
	// A run that reached its pull request without a Review stage ran with Review off.
	if (!review && draft) {
		reviewCard.status = 'skipped';
		reviewCard.meta = ['turned off'];
	}
	if (review && review.state === 'passed' && reviewCard.status === 'needs_fix') reviewCard.meta = [`sent back · ${reviewCard.meta.join(' · ')}`];
	const draftStatus: HxStatus = draft ? stageStatus(draft.state) : 'not_started';
	const draftCard: StepCard = {
		id: 'draft_pr', step: 'draft_pr', label: hxSteps.draft_pr.label, status: draftStatus,
		meta: detail.run.prUrl ? [prLabel(detail.run.prUrl)] : draftStatus === 'done' ? ['pushed, no pull request'] : draftStatus === 'not_started' ? [review || !draft ? 'after your review' : 'after the tests'] : [],
		current: false, kind: 'handoff', who: 'Hand-off'
	};

	// A run that started from a finished plan has no Planner until its check sends the plan back.
	const planReady = detail.run.adoptedPlan === true && !detail.agentRuns.some((agentRun) => agentRun.role === 'planner');
	const planCard = agentCard('plan', 'plan', plan, detail.agentRuns, ['planner'], true, 'first step');
	const planApproval = stageOf('plan_approval');
	const planApprovalCard = approvalCard('approval', 'approval', planApproval, approvalOf('plan'), planReady ? 'only if the plan changes' : 'after Plan check', now);
	if (planReady) {
		planCard.status = 'skipped';
		planCard.meta = ['not needed'];
		planCard.rounds = undefined;
	}
	if (planApproval?.state === 'skipped') planApprovalCard.meta = ['not needed'];

	const groups: StepGroup[] = [
		{ id: 'start', label: 'Start', cards: [startCard] },
		{ id: 'plan', label: roundLabel('Plan', plan), cards: [
			planCard,
			agentCard('plan_check', 'plan_check', plan, detail.agentRuns, ['plan_reviewer'], false, 'after Plan')
		] },
		{ id: 'approval', label: 'You', cards: [planApprovalCard] },
		{ id: 'build', label: roundLabel('Build', implement), cards: [
			agentCard('build', 'build', implement, detail.agentRuns, ['coder'], true, planReady ? 'after Plan check' : 'after your approval'),
			agentCard('code_check', 'code_check', implement, detail.agentRuns, ['code_reviewer'], false, 'after Build')
		] },
		{ id: 'test', label: 'Test', cards: [testCard, fixCard] },
		{ id: 'review', label: 'Review', cards: [reviewCard] },
		{ id: 'handoff', label: 'Hand-off', cards: [draftCard] }
	];

	const all = groups.flatMap((group) => group.cards);
	const current = all.find((card) => card.status === 'waiting') ?? all.find((card) => card.status === 'working')
		?? (detail.run.state === 'running' ? all.find((card) => card.status === 'not_started' || card.status === 'up_next') : undefined);
	if (current) current.current = true;
	const activeGroup = current && (current.status === 'working') ? groups.findIndex((group) => group.cards.includes(current)) : -1;
	return { groups, current, activeGroup };
}

export function groupStatus(group: StepGroup): 'done' | 'active' | 'idle' {
	if (group.cards.every((card) => card.status === 'done' || card.status === 'skipped' || card.status === 'manual')) return 'done';
	if (group.cards.some((card) => card.status !== 'not_started')) return 'active';
	return 'idle';
}

export function runStatus(run: HarnessRun): HxStatus {
	if (run.state === 'running') return run.currentStage?.state === 'awaiting_approval' ? 'waiting' : 'working';
	if (run.state === 'blocked') return 'stopped';
	if (run.state === 'passed') return 'done';
	if (run.state === 'failed') return 'failed';
	return 'stopped';
}

export function prLabel(url: string): string {
	const match = /\/([^/]+)\/pull(?:s|-requests)?\/(\d+)/.exec(url);
	return match ? `${match[1]}#${match[2]}` : url;
}
