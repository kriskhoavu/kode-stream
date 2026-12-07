import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FlowModeSwitch, PlanFlow } from './PlanFlow';
import type { PlanPhase } from './planPhases';

afterEach(cleanup);

const phases: PlanPhase[] = [
	{ id: 'B1', title: 'Map projection', wave: 1, done: 2, total: 2, status: 'done' },
	{ id: 'B2', title: 'Page cap', wave: 1, done: 1, total: 2, status: 'in_progress' },
	{ id: 'P1', title: 'Benchmark', done: 0, total: 0, status: 'no_checklist' },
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

	it('says when the plan has no implementation plan', () => {
		render(<PlanFlow planKey="DI-1" subtitle="Plan" phases={{ state: 'missing' }} agents={[]} checks="Tester and reviewer" />);
		expect(screen.getByText(/has no implementation-plan.md/)).toBeInTheDocument();
		expect(screen.getByText('No agent yet')).toBeInTheDocument();
	});

	it('switches between Flow and Pipeline', () => {
		const chosen: string[] = [];
		render(<FlowModeSwitch mode="flow" onChange={(mode) => chosen.push(mode)} />);
		fireEvent.click(screen.getByRole('tab', { name: 'Pipeline' }));
		expect(chosen).toEqual(['pipeline']);
	});
});
