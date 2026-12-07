import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FlowModeSwitch, PlanFlow, usePhases } from './PlanFlow';
import type { PlanPhase } from './planPhases';

afterEach(() => { cleanup(); vi.useRealTimers(); });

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

	it('opens each agent box on its own and says why a plan cannot be read', () => {
		const opened: string[] = [];
		render(<PlanFlow planKey="DI-1" subtitle="Plan" phases={{ state: 'missing', message: 'The Planner has not written a plan yet.' }} agents={[]} builds="Build and fix" checks="Code check and test" onOpenPlan={() => opened.push('plan')} onOpenBuilds={() => opened.push('build')} onOpenChecks={() => opened.push('check')} />);
		expect(screen.getByText('The Planner has not written a plan yet.')).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Open the plan of DI-1' }));
		fireEvent.click(screen.getByRole('button', { name: 'Open the build of DI-1' }));
		fireEvent.click(screen.getByRole('button', { name: 'Open the checks of DI-1' }));
		expect(opened).toEqual(['plan', 'build', 'check']);
	});

	it('moves the working box, its arrow and the phase it works on, then marks a phase that closes', () => {
		const flow = (read: PlanPhase[]) => <PlanFlow planKey="DI-1" subtitle="Plan" phases={{ state: 'read', phases: read }} agents={[]} builds="Build and fix" checks="Code check and test" working={{ box: 'implementer', step: 'read' }} onOpenBuilds={() => undefined} />;
		const { rerender, container } = render(flow(phases));
		expect(screen.getByRole('button', { name: 'Open the build of DI-1' })).toHaveClass('working');
		expect(screen.getAllByText('3. Read open phases').some((label) => label.closest('.moving'))).toBe(true);
		expect(container.querySelector('tr[data-phase="B2"]')).toHaveClass('current');
		expect(container.querySelector('tr[data-phase="B1"]')).not.toHaveClass('closing');
		rerender(flow(phases.map((phase) => phase.id === 'B2' ? { ...phase, done: 2, status: 'done' } : phase)));
		expect(container.querySelector('tr[data-phase="B2"]')).toHaveClass('closing');
		expect(within(screen.getByRole('rowgroup', { name: 'Open phases' })).queryByText('Page cap')).toBeNull();
		expect(screen.getAllByText('6. Mark done').some((label) => label.closest('.moving'))).toBe(true);
	});

	it('polls the plan and changes the state only when the plan changed', async () => {
		vi.useFakeTimers();
		const plans = ['### Phase B1: One\n- [ ] a', '### Phase B1: One\n- [ ] a', '### Phase B1: One\n- [x] a'];
		const load = vi.fn(async () => plans.shift() ?? '### Phase B1: One\n- [x] a');
		const { result } = renderHook(() => usePhases('k', load, 1000));
		await act(async () => { await Promise.resolve(); });
		const first = result.current;
		expect(first.state === 'read' && first.phases[0].done).toBe(0);
		await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
		expect(result.current).toBe(first);
		await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
		expect(result.current.state === 'read' && result.current.phases[0].done).toBe(1);
		expect(load).toHaveBeenCalledTimes(3);
	});

	it('switches between Flow and Pipeline', () => {
		const chosen: string[] = [];
		render(<FlowModeSwitch mode="flow" onChange={(mode) => chosen.push(mode)} />);
		fireEvent.click(screen.getByRole('tab', { name: 'Pipeline' }));
		expect(chosen).toEqual(['pipeline']);
	});
});
