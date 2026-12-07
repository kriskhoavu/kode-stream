import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FlowModeSwitch, PlanFlow } from './PlanFlow';
import type { PlanPhase } from './planPhases';

afterEach(cleanup);

const phases: PlanPhase[] = [
	{ id: 'B1', title: 'Map projection', wave: 1, done: 2, total: 2, status: 'done', items: [{ text: 'Read the map', done: true }, { text: 'Cap it', done: true }] },
	{ id: 'B2', title: 'Page cap', wave: 1, done: 1, total: 2, status: 'in_progress', items: [{ text: 'Count first', done: true }, { text: 'Split boxes', done: false }] },
	{ id: 'P1', title: 'Benchmark', done: 0, total: 0, status: 'no_checklist', items: [] },
];

describe('PlanFlow', () => {
	it('outlines the open phases apart from the closed ones and names the agents', () => {
		render(<PlanFlow planKey="DI-1" subtitle="Plan" phases={{ state: 'read', phases }} agents={[{ id: 'a', label: 'Headless · working', live: true }]} checks="Code check and test" />);
		const open = screen.getByRole('rowgroup', { name: 'Open phases' });
		expect(within(open).getByText('Page cap')).toBeInTheDocument();
		expect(within(open).getByText('no checklist')).toBeInTheDocument();
		expect(within(open).queryByText('Map projection')).toBeNull();
		expect(screen.getByText('1 of 2')).toBeInTheDocument();
		expect(within(screen.getByRole('list', { name: 'Agents on this plan' })).getByText('Headless · working')).toHaveClass('live');
	});

	it('opens a phase to its checkboxes and an agent by its id', () => {
		const picked: string[] = [];
		render(<PlanFlow planKey="DI-1" subtitle="Plan" phases={{ state: 'read', phases }} agents={[{ id: 'terminal:a', label: 'Terminal · Map', live: false }]} checks="Tester and reviewer" onSelectAgent={(id) => picked.push(id)} />);
		fireEvent.click(screen.getByRole('button', { name: /B2 Page cap/ }));
		const items = screen.getByRole('list', { name: 'Checkboxes of B2' });
		expect(within(items).getByText('Split boxes')).toBeInTheDocument();
		expect(within(items).getByLabelText('Done')).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Terminal · Map' }));
		expect(picked).toEqual(['terminal:a']);
		expect(screen.queryByRole('button', { name: /Open the checks/ })).toBeNull();
	});

	it('says when the plan has no implementation plan', () => {
		render(<PlanFlow planKey="DI-1" subtitle="Plan" phases={{ state: 'missing' }} agents={[]} checks="Tester and reviewer" />);
		expect(screen.getByText(/has no implementation-plan.md/)).toBeInTheDocument();
		expect(screen.getByText('No agent yet')).toBeInTheDocument();
	});

	it('names each box its own rounds and says why a plan cannot be read', () => {
		const picked: string[] = [];
		render(<PlanFlow planKey="DI-1" subtitle="Plan" phases={{ state: 'missing', message: 'The Planner has not written a plan yet.' }} agents={[{ id: 'b', label: 'Build · round 1', live: true }]} planners={[{ id: 'p', label: 'Plan · round 1', live: false }]} checkers={[{ id: 'c', label: 'Code check · round 1', live: false }]} checks="Code check and test" onOpenPlan={() => picked.push('plan')} onSelectAgent={(id) => picked.push(id)} />);
		expect(screen.getByText('The Planner has not written a plan yet.')).toBeInTheDocument();
		fireEvent.click(within(screen.getByRole('list', { name: 'Planner rounds' })).getByRole('button', { name: 'Plan · round 1' }));
		fireEvent.click(within(screen.getByRole('list', { name: 'Checker rounds' })).getByRole('button', { name: 'Code check · round 1' }));
		expect(picked).toEqual(['p', 'c']);
	});

	it('switches between Flow and Pipeline', () => {
		const chosen: string[] = [];
		render(<FlowModeSwitch mode="flow" onChange={(mode) => chosen.push(mode)} />);
		fireEvent.click(screen.getByRole('tab', { name: 'Pipeline' }));
		expect(chosen).toEqual(['pipeline']);
	});
});
