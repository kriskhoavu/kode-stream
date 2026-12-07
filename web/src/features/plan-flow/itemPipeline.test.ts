import { describe, expect, it } from 'vitest';
import type { VerificationJob } from '../../lib/types';
import { itemPipeline } from './itemPipeline';
import type { PlanPhase } from './planPhases';

const phase = (id: string, done: number, total: number): PlanPhase => ({ id, title: id, done, total, status: done === total ? 'done' : done ? 'in_progress' : 'pending', items: [] });
const job = (status: VerificationJob['status']) => ({ id: 'j', workspaceId: 'w', profile: 'smoke', status, exitCode: 0, createdAt: '', steps: [], artifacts: [] }) as VerificationJob;
const statuses = (model: ReturnType<typeof itemPipeline>) => model.groups.flatMap((group) => group.cards.map((card) => `${card.id}:${card.status}`));

describe('itemPipeline', () => {
	it('starts at the plan when there is none', () => {
		const model = itemPipeline({ phases: { state: 'missing' }, status: 'draft' });
		expect(statuses(model)).toEqual(['plan:not_started', 'build:not_started', 'check:not_started', 'done:not_started']);
		expect(model.current?.id).toBe('plan');
		expect(model.groups[0].cards[0].meta).toEqual(['no implementation plan yet']);
	});

	it('builds while an agent is live and counts the ticks', () => {
		const model = itemPipeline({ phases: { state: 'read', phases: [phase('1', 3, 3), phase('2', 1, 4)] }, agent: 'Interactive · Claude', status: 'in_progress' });
		expect(statuses(model)).toEqual(['plan:done', 'build:working', 'check:not_started', 'done:not_started']);
		expect(model.current?.id).toBe('build');
		expect(model.activeGroup).toBe(1);
		expect(model.groups[1].cards[0].meta).toEqual(['Interactive · Claude', '4 of 7 checks']);
	});

	it('rests the build without an agent and checks once every phase is ticked', () => {
		expect(statuses(itemPipeline({ phases: { state: 'read', phases: [phase('1', 1, 3)] }, status: 'in_progress' }))[1]).toBe('build:idle');
		const model = itemPipeline({ phases: { state: 'read', phases: [phase('1', 3, 3)] }, verification: job('running'), status: 'review' });
		expect(statuses(model)).toEqual(['plan:done', 'build:done', 'check:working', 'done:waiting']);
		expect(model.current?.id).toBe('check');
	});

	it('is done when the verify passed and the plan is done', () => {
		const model = itemPipeline({ phases: { state: 'read', phases: [phase('1', 2, 2)] }, verification: job('passed'), status: 'done' });
		expect(statuses(model)).toEqual(['plan:done', 'build:done', 'check:done', 'done:done']);
		expect(model.current).toBeUndefined();
	});
});
