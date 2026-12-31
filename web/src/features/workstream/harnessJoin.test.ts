import { describe, expect, it } from 'vitest';
import type { HarnessAgentRun, ItemSummary } from '../../lib/types';
import { initialHarnessState } from '../harness/harnessState';
import type { HarnessState } from '../harness/harnessState';
import { approval, run, stage, status, task } from '../harness/testData';
import { boardCards, cardKey, isFinishedTask, queuedBehind, movableByHand, runProgress, taskCardLabels, taskColumn, tasksForWorkspace, ticketLabels, waitsForRole, workedBy } from './harnessJoin';
import type { BoardCard } from './harnessJoin';

const byId = (cards: BoardCard[]) => new Map(cards.map((card) => [card.item.id, card]));

const item = (id: string, identifier: string): ItemSummary => ({ id, workspaceId: 'ws', workspaceName: 'Sample', branch: 'main', scope: 'platform', identifier, title: `Item ${identifier}`, status: 'in_progress', tags: [], metadataSource: 'plan.yaml', itemPath: `plans/platform/${identifier}` });

function loaded(patch: Partial<HarnessState>): HarnessState {
	return { ...initialHarnessState, loaded: true, status: status(), ...patch };
}

describe('cardKey', () => {
	it('keeps one key for a task before and after its key has a plan, and names a plan without a task by its id', () => {
		const state = loaded({ tasks: { 'task-PM-1': task('PM-1', { state: 'running' }) } });
		const alone = boardCards([], state, 'ws')[0];
		const joined = boardCards([item('p1', 'PM-1'), item('p2', 'PM-2')], state, 'ws');
		expect(alone.item.id).not.toBe(joined[0].item.id);
		expect(cardKey(alone)).toBe(cardKey(joined[0]));
		expect(cardKey(joined[1])).toBe('p2');
	});
});

describe('waitsForRole', () => {
	const agent = (patch: Partial<HarnessAgentRun>): HarnessAgentRun => ({ id: 'a', runId: 'run-1', stageId: 's', role: 'coder', round: 1, engine: 'claudecode', model: 'm', state: 'running', turns: 0, durationMs: 0, costUsd: 0, blocking: 0, advisory: 0, ...patch });
	const at = (kind: 'implement' | 'qa', state: 'pending' | 'running', activeAgentRun?: HarnessAgentRun) => run('run-1', 'task-PM-1', { currentStage: stage('run-1', kind, { state }), activeAgentRun });

	it('names the role of a queued agent, and the Tester of a Test step nobody took', () => {
		expect(waitsForRole(at('implement', 'running', agent({ state: 'queued' })))).toBe('Builder');
		expect(waitsForRole(at('implement', 'running', agent({ state: 'queued', role: 'code_reviewer' })))).toBe('Checker');
		expect(waitsForRole(at('qa', 'pending'))).toBe('Tester');
		expect(waitsForRole(at('implement', 'running', agent({})))).toBeUndefined();
		expect(waitsForRole(at('qa', 'running'))).toBeUndefined();
		expect(waitsForRole(undefined)).toBeUndefined();
	});
});

describe('queuedBehind', () => {
	const started = task('PM-2', { startRequested: true });
	const held = run('run-1', 'task-PM-1', { currentStage: stage('run-1', 'review', { state: 'awaiting_approval' }) });
	const busy = (patch: Partial<HarnessState> = {}) => loaded({ tasks: { 'task-PM-1': task('PM-1', { state: 'running', runId: 'run-1' }), [started.id]: started }, runs: { 'run-1': held }, status: { ...status(), runLimits: { ws: 1 } }, ...patch });

	it('names the run that holds the workspace, also while that run waits on a person', () => {
		expect(queuedBehind(started, busy())).toEqual(['PM-1']);
		const card = boardCards([], busy(), 'ws').find((item) => item.work?.task.id === started.id);
		expect(card?.work).toMatchObject({ status: 'queued', queuedBehind: ['PM-1'], runLimit: 1 });
		// The card is in Draft, where a started task goes, and does not look like work in progress.
		expect(card?.item.status).toBe('draft');
	});

	it('names a blocked run too, because that run keeps its place until a person resumes or stops it', () => {
		expect(queuedBehind(started, busy({ runs: { 'run-1': { ...held, state: 'blocked' } } }))).toEqual(['PM-1']);
	});

	it('is empty when the workspace has a free place, the run ended, or nobody started the task', () => {
		expect(queuedBehind(started, busy({ status: { ...status(), runLimits: { ws: 2 } } }))).toEqual([]);
		expect(queuedBehind(started, busy({ status: status() }))).toEqual([]);
		expect(queuedBehind(started, busy({ runs: { 'run-1': { ...held, state: 'passed' } } }))).toEqual([]);
		expect(queuedBehind(started, busy({ runs: { 'run-1': { ...held, workspaceId: 'other' } } }))).toEqual([]);
		expect(queuedBehind(task('PM-2'), busy())).toEqual([]);
		const free = boardCards([], loaded({ tasks: { [started.id]: started } }), 'ws')[0];
		expect(free.work?.status).toBe('starting');
	});
});

describe('boardCards', () => {
	it('joins a task to the plan of its key, whatever the case, and keeps the rest by hand', () => {
		const state = loaded({
			tasks: { 'task-PM-1': task('pm-1', { state: 'running', runId: 'run-1' }) },
			runs: { 'run-1': run('run-1', 'task-PM-1', { currentStage: stage('run-1', 'implement', { state: 'running', round: 2 }) }) }
		});
		const cards = byId(boardCards([item('p1', 'PM-1'), item('p2', 'PM-2')], state, 'ws'));
		const work = cards.get('p1')?.work;
		expect(work?.status).toBe('working');
		expect(work?.stageLabel).toBe('Build · round 2 of 3');
		expect(work?.progress).toBeCloseTo(2.5 / 6);
		expect(workedBy(work)).toBe('harness');
		expect(workedBy(cards.get('p2')?.work)).toBe('hand');
		expect(cards.size).toBe(2);
	});

	it('keeps a finished task in Done while its plan is on another branch, and lets a plan on the checkout place itself', () => {
		const state = loaded({
			tasks: { 'task-PM-1': task('PM-1', { state: 'done', runId: 'run-1' }), 'task-PM-2': task('PM-2', { state: 'done', runId: 'run-2' }), 'task-PM-3': task('PM-3', { state: 'cancelled', runId: 'run-3' }) },
			runs: { 'run-1': run('run-1', 'task-PM-1', { state: 'passed' }), 'run-2': run('run-2', 'task-PM-2', { state: 'passed' }), 'run-3': run('run-3', 'task-PM-3', { state: 'cancelled' }) }
		});
		const onBranch = (id: string, key: string): ItemSummary => ({ ...item(id, key), status: 'draft', branch: `origin/feature/${key}`, sourceMode: 'snapshot', editable: false });
		const cards = byId(boardCards([onBranch('p1', 'PM-1'), { ...item('p2', 'PM-2'), status: 'review' }, onBranch('p3', 'PM-3')], state, 'ws'));
		expect(cards.get('p1')?.item.status).toBe('done');
		expect(cards.get('p2')?.item.status).toBe('review');
		expect(cards.get('p3')?.item.status).toBe('draft');
	});

	it('makes a ticket card for a task no plan holds, in To do', () => {
		const state = loaded({ tasks: { 'task-PM-9': task('PM-9', { title: 'Found by the Finder' }) } });
		const cards = byId(boardCards([item('p1', 'PM-1')], state, 'ws'));
		expect(cards.get('harness:task-PM-9')?.item).toMatchObject({ identifier: 'PM-9', title: 'Found by the Finder', status: 'unsorted', metadataSource: 'harness' });
		expect(cards.get('harness:task-PM-9')?.work?.synthetic).toBe(true);
	});

	it('makes a card for a request like any task, labelled Request', () => {
		const request = task('REQ-3', { title: 'Add a goodbye', source: { kind: 'request', key: 'REQ-3', labels: [], reporter: { name: 'Anna' } } });
		const cards = byId(boardCards([], loaded({ tasks: { [request.id]: request } }), 'ws'));
		expect(cards.get('harness:task-REQ-3')?.item).toMatchObject({ identifier: 'REQ-3', title: 'Add a goodbye', status: 'unsorted' });
		expect(taskCardLabels[request.source.kind]).toBe('Request');
		expect(ticketLabels[request.source.kind]).toBe('Request');
	});

	it('skips tasks of another workspace, dismissed and stale tasks, and shows plans alone while Headless is not loaded', () => {
		const state = loaded({ tasks: { a: task('PM-1', { id: 'a', workspaceId: 'other' }), b: task('PM-2', { id: 'b', state: 'dismissed' }), c: task('PM-3', { id: 'c', state: 'stale' }) } });
		expect(boardCards([item('p1', 'PM-1')], state, 'ws').map((card) => [card.item.id, Boolean(card.work)])).toEqual([['p1', false]]);
		expect(boardCards([item('p1', 'PM-1')], initialHarnessState, 'ws').map((card) => card.item.id)).toEqual(['p1']);
	});

	it('lists the approvals waiting on a card, newest first', () => {
		const state = loaded({
			tasks: { 'task-PM-1': task('PM-1', { needsYou: true, runId: 'run-1' }) },
			runs: { 'run-1': run('run-1', 'task-PM-1') },
			approvals: { a1: approval('a1', 'task-PM-1', { requestedAt: '2026-11-04T09:00:00.000Z' }), a2: approval('a2', 'task-PM-1', { requestedAt: '2026-11-04T10:00:00.000Z' }), a3: approval('a3', 'task-PM-1', { state: 'approved' }) }
		});
		const work = byId(boardCards([item('p1', 'PM-1')], state, 'ws')).get('p1')?.work;
		expect(work?.status).toBe('waiting');
		expect(work?.waiting.map((entry) => entry.id)).toEqual(['a2', 'a1']);
	});

	it('puts a card in its run\'s stage while the run is active, else in its plan\'s status, else in the ticket\'s place', () => {
		const state = loaded({
			tasks: {
				a: task('PM-1', { id: 'a', state: 'running', runId: 'run-1' }),
				b: task('PM-2', { id: 'b' }),
				c: task('PM-3', { id: 'c', state: 'done', runId: 'run-3' }),
				d: task('PM-4', { id: 'd' }),
				e: task('PM-5', { id: 'e', state: 'done' })
			},
			runs: {
				'run-1': run('run-1', 'a', { currentStage: stage('run-1', 'review', { state: 'awaiting_approval' }) }),
				'run-3': run('run-3', 'c', { state: 'passed' })
			}
		});
		const plans = [item('p1', 'PM-1'), { ...item('p2', 'PM-2'), status: 'draft' as const }, item('p3', 'PM-3'), item('p9', 'PM-9')];
		const cards = byId(boardCards(plans, state, 'ws'));
		expect(cards.get('p1')?.item.status).toBe('review');
		expect(cards.get('p2')?.item.status).toBe('draft');
		expect(cards.get('p3')?.item.status).toBe('in_progress');
		expect(cards.get('p9')?.item.status).toBe('in_progress');
		expect(cards.get('harness:d')?.item.status).toBe('unsorted');
		expect(cards.get('harness:e')?.item.status).toBe('done');
		expect(cards.size).toBe(6);
	});

	it('moves a card by hand only without an active run and with its plan on the checkout', () => {
		const state = loaded({
			tasks: { a: task('PM-1', { id: 'a', state: 'running', runId: 'run-1' }), b: task('PM-2', { id: 'b', state: 'done' }), c: task('PM-3', { id: 'c' }) },
			runs: { 'run-1': run('run-1', 'a', { currentStage: stage('run-1', 'implement', { state: 'running' }) }) }
		});
		const branchPlan: ItemSummary = { ...item('p4', 'PM-4'), branch: 'feature/PM-4', sourceMode: 'snapshot', editable: false };
		const cards = byId(boardCards([item('p1', 'PM-1'), item('p2', 'PM-2'), branchPlan, item('p5', 'PM-5')], state, 'ws'));
		expect(movableByHand(cards.get('p1')!)).toBe(false);
		expect(movableByHand(cards.get('p2')!)).toBe(true);
		expect(movableByHand(cards.get('harness:c')!)).toBe(false);
		expect(movableByHand(cards.get('p4')!)).toBe(false);
		expect(movableByHand(cards.get('p5')!)).toBe(true);
	});
});

describe('runProgress', () => {
	it('counts a stage under way as half and a passed run as whole', () => {
		expect(runProgress(undefined)).toBeUndefined();
		expect(runProgress(run('r', 't'))).toBe(0);
		expect(runProgress(run('r', 't', { currentStage: stage('r', 'plan', { state: 'running' }) }))).toBeCloseTo(0.5 / 6);
		expect(runProgress(run('r', 't', { currentStage: stage('r', 'draft_pr', { state: 'passed' }) }))).toBe(1);
		expect(runProgress(run('r', 't', { state: 'passed' }))).toBe(1);
	});
});

describe('finished tasks', () => {
	it('list apart newest first', () => {
		const state = loaded({ tasks: {
			a: task('PM-1', { id: 'a', state: 'done', updatedAt: '2026-11-05T10:00:00.000Z' }),
			b: task('PM-2', { id: 'b', state: 'dismissed', updatedAt: '2026-11-06T10:00:00.000Z' }),
			e: task('PM-5', { id: 'e', state: 'cancelled' }),
			c: task('PM-3', { id: 'c', state: 'stale' }),
			d: task('PM-4', { id: 'd' })
		} });
		expect(byId(boardCards([item('p1', 'PM-1')], state, 'ws')).get('harness:e')?.work?.status).toBe('stopped');
		expect(tasksForWorkspace(state, 'ws', { finished: true }).map((entry) => entry.source.key)).toEqual(['PM-2', 'PM-1', 'PM-3']);
		expect(isFinishedTask(task('X', { finishedOutside: { at: '2026-11-01T00:00:00.000Z' } }))).toBe(true);
		expect(isFinishedTask(task('X', { state: 'blocked' }))).toBe(false);
		expect(isFinishedTask(task('X', { state: 'cancelled' }))).toBe(false);
	});
});

describe('taskColumn', () => {
	it('moves a task with its run: started is Draft, an approved plan is In Progress, the pull request is Review', () => {
		expect(taskColumn(task('PM-1'))).toBe('unsorted');
		expect(taskColumn(task('PM-1', { state: 'running' }))).toBe('draft');
		expect(taskColumn(task('PM-1', { startRequested: true }))).toBe('draft');
		expect(taskColumn(task('PM-1', { state: 'running' }), run('r', 't'))).toBe('draft');
		expect(taskColumn(task('PM-1', { state: 'running' }), run('r', 't', { currentStage: stage('r', 'plan', { state: 'running' }) }))).toBe('draft');
		expect(taskColumn(task('PM-1', { state: 'running', needsYou: true }), run('r', 't', { currentStage: stage('r', 'plan_approval', { state: 'awaiting_approval' }) }))).toBe('draft');
		expect(taskColumn(task('PM-1', { state: 'running' }), run('r', 't', { currentStage: stage('r', 'implement', { state: 'running' }) }))).toBe('in_progress');
		expect(taskColumn(task('PM-1', { state: 'running' }), run('r', 't', { currentStage: stage('r', 'qa', { state: 'running' }) }))).toBe('in_progress');
		expect(taskColumn(task('PM-1', { state: 'running' }), run('r', 't', { currentStage: stage('r', 'review', { state: 'awaiting_approval' }) }))).toBe('review');
		expect(taskColumn(task('PM-1', { state: 'done' }), run('r', 't', { state: 'passed' }))).toBe('done');
		expect(taskColumn(task('PM-1', { finishedOutside: { at: '2026-11-01T00:00:00.000Z' } }))).toBe('done');
	});

	it('keeps a stopped task in the column its run reached', () => {
		expect(taskColumn(task('PM-1', { state: 'cancelled' }), run('r', 't', { state: 'cancelled', currentStage: stage('r', 'implement', { state: 'cancelled' }) }))).toBe('in_progress');
		expect(taskColumn(task('PM-1', { state: 'cancelled' }))).toBe('unsorted');
	});
});
