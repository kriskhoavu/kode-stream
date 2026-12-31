import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { HarnessAgentRun } from '../../lib/types';
import { run, stage, task } from '../harness/testData';
import { HarnessCardRail } from './HarnessCardRail';
import type { CardWork } from './harnessJoin';

const coder: HarnessAgentRun = { id: 'agent-1', runId: 'run-1', stageId: 'run-1-implement', role: 'coder', round: 2, engine: 'claudecode', model: 'claude-opus-5-5', state: 'running', turns: 3, durationMs: 1000, costUsd: 0.1, blocking: 0, advisory: 0, progress: 'Writing the form and its test' };
const building = run('run-1', 'task-PM-1', { currentStage: stage('run-1', 'implement', { state: 'running', round: 2 }), activeAgentRun: coder, totals: { turns: 3, durationMs: 1000, costUsd: 1.5, blocking: 0, advisory: 0 } });
const work = (patch: Partial<CardWork> = {}): CardWork => ({ task: task('PM-1', { state: 'running' }), run: building, waiting: [], status: 'working', waitsFor: [], progress: 0.42, stageLabel: 'Build · round 2 of 3', synthetic: false, ...patch });

describe('HarnessCardRail', () => {
	it('shows the step in work with what the agent does, its round, its model and the run’s cost', () => {
		render(<HarnessCardRail work={work()} />);
		const rail = screen.getByRole('group', { name: 'Headless: Working, Build · round 2 of 3' });
		expect(within(rail).getAllByRole('listitem').map((row) => row.className)).toEqual(['card-rail-row done', 'card-rail-row now', 'card-rail-row next']);
		expect(within(rail).getByText('Writing the form and its test')).toBeInTheDocument();
		expect(within(rail).getByTitle('Round 2. Sent back 1 time.')).toBeInTheDocument();
		expect(within(rail).getByTitle('Builder · claudecode · claude-opus-5-5')).toHaveTextContent('Claude · Opus 5.5');
		expect(within(rail).getByText('$1.50')).toBeInTheDocument();
		expect(within(rail).getByRole('progressbar', { name: 'Run progress' })).toHaveAttribute('aria-valuenow', '42');
	});

	it('stands still and names the role while the step waits for a place', () => {
		const queued = { ...building, activeAgentRun: { ...coder, state: 'queued' as const, progress: undefined } };
		render(<HarnessCardRail work={work({ run: queued, waitsForRole: 'Builder' })} />);
		const rail = screen.getByRole('group', { name: /Waits for the Builder/ });
		expect(rail).toHaveClass('held');
		expect(within(rail).getAllByRole('listitem')[1]).toHaveClass('held');
		expect(within(rail).getByText('Waits for the Builder')).toBeInTheDocument();
		expect(within(rail).queryByText('Starting…')).not.toBeInTheDocument();
		expect(rail.querySelector('.card-rail-spin')).not.toBeInTheDocument();
		expect(within(rail).queryByLabelText(/^Running for/)).not.toBeInTheDocument();
	});

	it('marks a skipped Plan with the sign of the Agent Stream, and says so', () => {
		const checking = run('run-1', 'task-PM-1', { adoptedPlan: true, currentStage: stage('run-1', 'plan', { state: 'running' }), activeAgentRun: { ...coder, role: 'plan_reviewer', round: 1 } });
		render(<HarnessCardRail work={work({ run: checking })} />);
		const [plan, check] = screen.getAllByRole('listitem');
		expect(plan).toHaveClass('skipped');
		expect(plan).toHaveTextContent('Plan, skipped');
		expect(plan.querySelector('.lucide-skip-forward')).toBeInTheDocument();
		expect(check).toHaveTextContent('Plan check, in work');
	});

	it('opens to every step without opening the card it is on', () => {
		const onCard = vi.fn();
		render(<div onClick={onCard} onKeyDown={onCard}><HarnessCardRail work={work()} /></div>);
		const toggle = screen.getByRole('button', { name: 'Show every step' });
		fireEvent.click(toggle);
		fireEvent.keyDown(toggle, { key: 'Enter' });
		expect(toggle).toHaveAttribute('aria-expanded', 'true');
		expect(screen.getAllByRole('listitem')).toHaveLength(8);
		expect(onCard).not.toHaveBeenCalled();
	});

	it('says how long ago a person was asked, and shows no worker and no clock', () => {
		const waiting = run('run-1', 'task-PM-1', { currentStage: stage('run-1', 'plan_approval', { state: 'awaiting_approval', startedAt: '2026-11-04T08:00:00.000Z' }) });
		render(<HarnessCardRail work={work({ run: waiting, status: 'waiting', stageLabel: 'Your approval' })} />);
		const rail = screen.getByRole('group', { name: 'Headless: Waiting on you · Your approval' });
		expect(rail).toHaveClass('waiting');
		expect(within(rail).getByText(/^Asked \d+ d ago$/)).toBeInTheDocument();
		expect(within(rail).queryByLabelText(/^Running for/)).not.toBeInTheDocument();
		expect(within(rail).queryByText(/no model/)).not.toBeInTheDocument();
	});

	it('says a task’s plan is not merged once the Plan step is behind, and leaves the Plan step to say it before', () => {
		const { rerender } = render(<HarnessCardRail work={work({ synthetic: true })} />);
		expect(screen.getByText('plan not merged yet')).toBeInTheDocument();
		const planning = run('run-1', 'task-PM-1', { currentStage: stage('run-1', 'plan', { state: 'running' }) });
		rerender(<HarnessCardRail work={work({ synthetic: true, run: planning })} />);
		expect(screen.queryByText('no plan yet')).not.toBeInTheDocument();
		expect(screen.getByText('Headless · no model')).toBeInTheDocument();
	});
});
