import { describe, expect, it } from 'vitest';
import type { HarnessAgentRun, HarnessRun, HarnessStageKind, HarnessStageState } from '../../lib/types';
import { run, stage, task } from '../harness/testData';
import { railGeometry, railLiveRowHeight, railModel, railRowHeight, railStep, railWindow, showsRail } from './cardRail';
import type { CardWork } from './harnessJoin';

const agent = (role: HarnessAgentRun['role']): HarnessAgentRun => ({ id: 'agent-1', runId: 'run-1', stageId: 'stage-1', role, round: 1, engine: 'claudecode', model: 'claude-opus-5-5', state: 'running', turns: 0, durationMs: 0, costUsd: 0, blocking: 0, advisory: 0 });

function at(kind: HarnessStageKind, patch: { state?: HarnessStageState; round?: number; role?: HarnessAgentRun['role'] } = {}): HarnessRun {
	return run('run-1', 'task-PM-1', { currentStage: stage('run-1', kind, { state: patch.state ?? 'running', round: patch.round ?? 1 }), activeAgentRun: patch.role ? agent(patch.role) : undefined });
}

const work = (patch: Partial<CardWork>): CardWork => ({ task: task('PM-1'), waiting: [], status: 'working', waitsFor: [], stageLabel: '', synthetic: false, ...patch });

describe('railStep', () => {
	it('names the step of a stage by the agent at work in it', () => {
		expect(railStep('plan')).toBe('plan');
		expect(railStep('plan', 'plan_reviewer')).toBe('plan_check');
		expect(railStep('plan_approval')).toBe('approval');
		expect(railStep('implement', 'coder')).toBe('build');
		expect(railStep('implement', 'code_reviewer')).toBe('code_check');
		expect(railStep('qa', 'qa_fixer')).toBe('test');
		expect(railStep('review')).toBe('review');
		expect(railStep('draft_pr')).toBe('draft_pr');
	});
});

describe('showsRail', () => {
	it('shows while an agent works and while the run waits at a person’s step', () => {
		expect(showsRail(work({ run: at('implement') }))).toBe(true);
		expect(showsRail(work({ status: 'waiting', run: at('plan_approval', { state: 'awaiting_approval' }) }))).toBe(true);
		expect(showsRail(work({ status: 'waiting', run: at('review', { state: 'awaiting_approval' }) }))).toBe(true);
	});

	it('keeps the badge for a card with no stage, a question in a stage, and a run that stopped', () => {
		expect(showsRail(work({}))).toBe(false);
		expect(showsRail(work({ run: run('run-1', 'task-PM-1') }))).toBe(false);
		expect(showsRail(work({ status: 'waiting', run: at('plan') }))).toBe(false);
		expect(showsRail(work({ status: 'stopped', run: at('implement', { state: 'failed' }) }))).toBe(false);
		expect(showsRail(work({ status: 'up_next' }))).toBe(false);
	});
});

describe('railModel', () => {
	it('puts the steps behind the one in work as done and the rest as next', () => {
		const model = railModel(work({ run: at('implement', { role: 'code_reviewer' }) }));
		expect(model?.current).toBe(4);
		expect(model?.rows.map((row) => row.status)).toEqual(['done', 'done', 'done', 'done', 'now', 'next', 'next', 'next']);
		expect(model?.rows[4].label).toBe('Code check');
	});

	it('marks a person’s step as waiting', () => {
		const model = railModel(work({ status: 'waiting', run: at('plan_approval', { state: 'awaiting_approval' }) }));
		expect(model?.rows[2]).toMatchObject({ step: 'approval', status: 'wait' });
	});

	it('forks the line after the step that was sent back, and never at its checker', () => {
		const model = railModel(work({ run: at('plan', { round: 2, role: 'plan_reviewer' }) }));
		expect(model?.rows.map((row) => row.rounds)).toEqual([2, 1, 1, 1, 1, 1, 1, 1]);
		expect(model?.rows.map((row) => row.lane)).toEqual([0, 1, 1, 1, 1, 1, 1, 1]);
	});

	it('reads the rounds of a stage behind it from the run’s detail, when the page holds one', () => {
		const current = at('implement', { round: 3 });
		const bare = railModel(work({ run: current }));
		expect(bare?.rows.map((row) => row.lane)).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
		const detail = { run: current, task: task('PM-1'), stages: [stage('run-1', 'plan', { state: 'passed', round: 2 }), current.currentStage!], agentRuns: [], approvals: [] };
		const full = railModel(work({ run: current, detail }));
		expect(full?.rows.map((row) => row.rounds)).toEqual([2, 1, 1, 3, 1, 1, 1, 1]);
		expect(full?.rows.map((row) => row.lane)).toEqual([0, 1, 1, 1, 2, 2, 2, 2]);
	});

	it('skips Plan and the approval for a run from a ready plan that no Planner touched', () => {
		const ready = (current: HarnessRun): HarnessRun => ({ ...current, adoptedPlan: true });
		const statuses = (patch: Partial<CardWork>) => railModel(work(patch))?.rows.slice(0, 4).map((row) => row.status);
		expect(statuses({ run: ready(at('plan', { role: 'plan_reviewer' })) })).toEqual(['skipped', 'now', 'next', 'next']);
		// The checker is the first agent, so the check is in work before it has started.
		expect(statuses({ run: ready(at('plan')) })).toEqual(['skipped', 'now', 'next', 'next']);
		expect(statuses({ run: ready(at('implement')) })).toEqual(['skipped', 'done', 'skipped', 'now']);
		expect(statuses({ run: at('implement') })).toEqual(['done', 'done', 'done', 'now']);
	});

	it('draws Plan as a step of the run again once the check sent a ready plan back', () => {
		const ready = (current: HarnessRun): HarnessRun => ({ ...current, adoptedPlan: true });
		const statuses = (patch: Partial<CardWork>) => railModel(work(patch))?.rows.slice(0, 4).map((row) => row.status);
		expect(statuses({ run: ready(at('plan', { round: 2, role: 'planner' })) })).toEqual(['now', 'next', 'next', 'next']);
		expect(statuses({ run: ready(at('plan', { round: 2, role: 'plan_reviewer' })) })).toEqual(['done', 'now', 'next', 'next']);
		expect(statuses({ status: 'waiting', run: ready(at('plan_approval', { state: 'awaiting_approval' })) })).toEqual(['done', 'done', 'wait', 'next']);
		const current = ready(at('implement'));
		const detail = { run: current, task: task('PM-1'), stages: [stage('run-1', 'plan', { state: 'passed', round: 2 }), current.currentStage!], agentRuns: [agent('planner')], approvals: [] };
		expect(statuses({ run: current, detail })).toEqual(['done', 'done', 'done', 'now']);
	});

	it('has no model without a stage', () => {
		expect(railModel(work({}))).toBeUndefined();
	});
});

describe('railWindow', () => {
	it('folds to the step in work and its two neighbours, and stays three rows at either end', () => {
		const middle = railModel(work({ run: at('implement') }))!;
		expect(railWindow(middle, false)).toMatchObject({ above: 2, below: 3 });
		expect(railWindow(middle, false).rows.map((row) => row.step)).toEqual(['approval', 'build', 'code_check']);
		const first = railModel(work({ run: at('plan') }))!;
		expect(railWindow(first, false).rows.map((row) => row.step)).toEqual(['plan', 'plan_check', 'approval']);
		const last = railModel(work({ run: at('draft_pr') }))!;
		expect(railWindow(last, false).rows.map((row) => row.step)).toEqual(['test', 'review', 'draft_pr']);
		expect(railWindow(middle, true)).toMatchObject({ above: 0, below: 0 });
		expect(railWindow(middle, true).rows).toHaveLength(8);
	});
});

describe('railGeometry', () => {
	it('gives the step in work its second line and draws one stroke between two dots', () => {
		const model = railModel(work({ run: at('implement') }))!;
		const { rows, above, below } = railWindow(model, false);
		const geometry = railGeometry(rows, above, below);
		expect(geometry.height).toBe(2 * railRowHeight + railLiveRowHeight);
		// A dotted end on each side, for the steps folded away, and two strokes between three dots.
		expect(geometry.paths.map((path) => [path.kind, Boolean(path.more)])).toEqual([['on', true], ['on', false], ['off', false], ['off', true]]);
	});

	it('leaves a stub on the old lane where the line forks, and widens the gutter', () => {
		const straight = railModel(work({ run: at('plan') }))!;
		const forked = railModel(work({ run: at('plan', { round: 2 }) }))!;
		const plain = railGeometry(railWindow(straight, true).rows, 0, 0);
		const bent = railGeometry(railWindow(forked, true).rows, 0, 0);
		expect(plain.paths.some((path) => path.kind === 'stub')).toBe(false);
		expect(bent.paths.filter((path) => path.kind === 'stub')).toHaveLength(1);
		expect(bent.gutter).toBeGreaterThan(plain.gutter);
	});
});
