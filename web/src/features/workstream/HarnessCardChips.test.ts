import { describe, expect, it } from 'vitest';
import { badgeLabel, cardLabel, planNote, queueNote } from './HarnessCardChips';
import { run, task } from '../harness/testData';
import type { CardWork } from './harnessJoin';
import type { HarnessRun, HarnessStageKind } from '../../lib/types';

const work = (patch: Partial<CardWork>): CardWork => ({ task: task('PM-1'), waiting: [], status: 'working', waitsFor: [], stageLabel: 'Plan', synthetic: false, ...patch });

const atStage = (kind: HarnessStageKind) => {
	const base = run('run-1', 'PM-1');
	return { ...base, currentStage: { ...base.currentStage!, kind } } as HarnessRun;
};

describe('badgeLabel', () => {
	it('names the stage while working and the status beside it otherwise', () => {
		expect(badgeLabel(work({ status: 'working', stageLabel: 'Build · round 2 of 3' }))).toBe('Build · round 2 of 3');
		expect(badgeLabel(work({ status: 'failed', stageLabel: 'Test', run: atStage('qa') }))).toBe("Didn't pass while testing");
		expect(badgeLabel(work({ status: 'stopped', stageLabel: 'Plan', run: atStage('plan') }))).toBe('Stopped while planning');
		expect(badgeLabel(work({ status: 'waiting', stageLabel: 'Your approval', run: atStage('plan_approval') }))).toBe('Waiting on you · Your approval');
		expect(badgeLabel(work({ status: 'done', stageLabel: '' }))).toBeUndefined();
	});

	it('names the run a started task waits behind, and says why in full', () => {
		const one = work({ status: 'queued', stageLabel: '', queuedBehind: ['PM-7'], runLimit: 1 });
		expect(badgeLabel(one)).toBe('After PM-7');
		expect(queueNote(one)).toBe('Starts when PM-7 ends. This workspace runs one task at a time.');
		expect(cardLabel(one)).toBe('Headless: Queued, Starts when PM-7 ends. This workspace runs one task at a time.');
		const two = work({ status: 'queued', stageLabel: '', queuedBehind: ['PM-7', 'PM-8'], runLimit: 2 });
		expect(badgeLabel(two)).toBe('After PM-7 +1');
		expect(queueNote(two)).toBe('Starts when PM-7 or PM-8 ends. This workspace runs 2 tasks at a time.');
		// A person lowered the limit under runs that go on.
		expect(queueNote({ ...two, runLimit: 1 })).toBe('Starts when PM-7 and PM-8 end. This workspace runs one task at a time.');
		expect(queueNote({ ...two, queuedBehind: ['PM-7', 'PM-8', 'PM-9'] })).toBe('Starts when 2 of PM-7, PM-8 and PM-9 end. This workspace runs 2 tasks at a time.');
		expect(queueNote(work({ status: 'starting' }))).toBeUndefined();
	});

	it('names the role a run waits for, not work that nobody does', () => {
		const held = work({ stageLabel: 'Build', waitsForRole: 'Builder' });
		expect(badgeLabel(held)).toBe('Waits for the Builder');
		expect(cardLabel(held)).toBe('Headless: Queued, Build, Waits for the Builder');
	});

	it('says a ticket has no plan until a run has written one', () => {
		expect(planNote(work({ synthetic: true }))).toBe('no plan yet');
		expect(planNote(work({ synthetic: true, run: atStage('plan') }))).toBe('no plan yet');
		expect(planNote(work({ synthetic: true, run: atStage('implement') }))).toBe('plan not merged yet');
	});
});
