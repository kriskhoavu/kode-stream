import type { HarnessAgentRole, HarnessStageKind } from '../../lib/types';
import { hxSteps } from '../harness/vocabulary';
import type { HxStep } from '../harness/vocabulary';
import type { CardWork } from './harnessJoin';

// The rail is a card's run as a line of steps. It reads what the board already holds: the run, its current stage and
// the agent at work. A run's detail, when the page has loaded it, adds the rounds of the stages behind it.

export type RailStep = Exclude<HxStep, 'start' | 'fix'>;
/** `held` is the current step while its role works for other runs. */
export type RailStatus = 'done' | 'skipped' | 'now' | 'held' | 'wait' | 'next';

export interface RailRow {
	step: RailStep;
	label: string;
	status: RailStatus;
	/** The round the step is in. Above 1, a checker sent its work back. */
	rounds: number;
	/** The line moves one lane to the right after each step that was sent back. */
	lane: number;
}

export interface RailModel {
	rows: RailRow[];
	current: number;
}

export const railSteps: readonly RailStep[] = ['plan', 'plan_check', 'approval', 'build', 'code_check', 'test', 'review', 'draft_pr'];

// Only a step that makes the work is sent back. Its checker runs again as part of the round.
const madeIn: Partial<Record<RailStep, HarnessStageKind>> = { plan: 'plan', build: 'implement' };

export function railStep(kind: HarnessStageKind, role?: HarnessAgentRole): RailStep {
	switch (kind) {
		case 'plan': return role === 'plan_reviewer' ? 'plan_check' : 'plan';
		case 'plan_approval': return 'approval';
		case 'implement': return role === 'code_reviewer' ? 'code_check' : 'build';
		case 'qa': return 'test';
		case 'review': return 'review';
		case 'draft_pr': return 'draft_pr';
	}
}

// A card shows the rail while an agent works, and while its run waits at one of a person's two steps. Every other
// state keeps the badge: it has one thing to say, and no step is in work.
export function showsRail(work: CardWork): boolean {
	const stage = work.run?.currentStage;
	if (!stage) return false;
	if (work.status === 'working') return true;
	return work.status === 'waiting' && stage.state === 'awaiting_approval' && (stage.kind === 'plan_approval' || stage.kind === 'review');
}

// A run from a ready plan needs no Plan and no approval, until its plan check sends the plan to the Planner. Behind the
// plan stage only the run's detail knows that, as it does the rounds.
function planUntouched({ run, detail }: CardWork): boolean {
	const stage = run?.currentStage;
	if (!run?.adoptedPlan || !stage || stage.kind === 'plan_approval') return false;
	if (stage.kind === 'plan' && (stage.round > 1 || run.activeAgentRun?.role === 'planner')) return false;
	return !detail?.agentRuns.some((agentRun) => agentRun.role === 'planner');
}

export function railModel(work: CardWork): RailModel | undefined {
	const run = work.run;
	const stage = run?.currentStage;
	if (!run || !stage) return undefined;
	const untouched = planUntouched(work);
	// The first agent of an untouched plan is its checker, also before that agent has started.
	const step = railStep(stage.kind, run.activeAgentRun?.role);
	const current = railSteps.indexOf(untouched && step === 'plan' ? 'plan_check' : step);
	const roundOf = (kind: HarnessStageKind) => kind === stage.kind ? stage.round : work.detail?.stages.filter((candidate) => candidate.kind === kind).at(-1)?.round ?? 1;
	let lane = 0;
	const rows = railSteps.map((step, index): RailRow => {
		const made = madeIn[step];
		const rounds = made && index <= current ? Math.max(1, roundOf(made)) : 1;
		const status: RailStatus = index < current ? (untouched && (step === 'plan' || step === 'approval') ? 'skipped' : 'done') : index > current ? 'next' : work.status === 'waiting' ? 'wait' : work.waitsForRole ? 'held' : 'now';
		const row = { step, label: hxSteps[step].label, status, rounds, lane };
		if (rounds > 1) lane += 1;
		return row;
	});
	return { rows, current };
}

// Folded, the rail shows the step in work, the one before it and the one after it.
export function railWindow(model: RailModel, open: boolean): { rows: RailRow[]; above: number; below: number } {
	if (open) return { rows: model.rows, above: 0, below: 0 };
	const first = Math.min(Math.max(model.current - 1, 0), model.rows.length - 3);
	return { rows: model.rows.slice(first, first + 3), above: first, below: model.rows.length - first - 3 };
}

export interface RailPath {
	d: string;
	/** `on` is the way the run came, `off` the way ahead, `stub` the old lane fading out after a fork. */
	kind: 'on' | 'off' | 'stub';
	/** A dotted end: more steps are folded away on this side. */
	more?: boolean;
}

export const railRowHeight = 20;
// The step in work has a second line, for what the agent does or how long a person has been asked.
export const railLiveRowHeight = 38;
const laneWidth = 7;
const dotCenter = 6;
const dotMiddle = 10;

export function railGeometry(rows: RailRow[], above: number, below: number): { height: number; gutter: number; paths: RailPath[] } {
	let top = 0;
	const points = rows.map((row) => {
		const point = { x: row.lane * laneWidth + dotCenter, y: top + dotMiddle, status: row.status };
		top += row.status === 'now' || row.status === 'held' || row.status === 'wait' ? railLiveRowHeight : railRowHeight;
		return point;
	});
	const paths: RailPath[] = [];
	if (points.length === 0) return { height: 0, gutter: 0, paths };
	if (above > 0) paths.push({ kind: 'on', more: true, d: `M${points[0].x} ${points[0].y - 13}V${points[0].y}` });
	for (let index = 1; index < points.length; index += 1) {
		const from = points[index - 1];
		const to = points[index];
		const kind = to.status === 'next' ? 'off' : 'on';
		if (from.x === to.x) {
			paths.push({ kind, d: `M${from.x} ${from.y}V${to.y}` });
			continue;
		}
		paths.push({ kind: 'stub', d: `M${from.x} ${from.y}v${Math.min(15, to.y - from.y - 4)}` });
		paths.push({ kind, d: `M${from.x} ${from.y}v4C${from.x} ${from.y + 12} ${to.x} ${to.y - 12} ${to.x} ${to.y - 4}V${to.y}` });
	}
	const last = points[points.length - 1];
	if (below > 0) paths.push({ kind: 'off', more: true, d: `M${last.x} ${last.y}v13` });
	const lanes = Math.max(...rows.map((row) => row.lane));
	return { height: top, gutter: 2 * dotCenter + lanes * laneWidth + 7, paths };
}
