import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createFixtureClient } from './fixture';
import { pipelineModel } from './pipeline';
import { AgentStream, StreamRail } from './AgentStream';

afterEach(cleanup);

describe('AgentStream', () => {
	it('is one tab stop that arrow keys move through, starting at the current step', async () => {
		const model = pipelineModel(await createFixtureClient({ tickMs: 0, arrivalMs: 0 }).run('run-pm-02'));
		render(<AgentStream model={model} label="Progress for PM-02" />);
		expect(screen.getByRole('list', { name: 'Progress for PM-02' })).toBeInTheDocument();
		expect(screen.getByRole('group', { name: 'Build · round 1 of 3' })).toBeInTheDocument();
		const current = screen.getByRole('button', { current: 'step' });
		expect(current).toHaveTextContent(/^BuildBuilder · Sonnet 5\.5Working/);
		expect(current).toHaveAttribute('tabindex', '0');
		expect(screen.getAllByRole('button').filter((button) => button.getAttribute('tabindex') === '0')).toHaveLength(1);

		current.focus();
		fireEvent.keyDown(current, { key: 'ArrowRight' });
		const next = screen.getByRole('button', { name: /Code check/ });
		expect(next).toHaveFocus();
		expect(next).toHaveAttribute('tabindex', '0');
		fireEvent.keyDown(next, { key: 'Home' });
		expect(screen.getAllByRole('button')[0]).toHaveFocus();
		expect(screen.getAllByRole('button')[0]).toHaveAccessibleName(/^Start, Done/);
		expect(screen.getAllByRole('button')[0]).toHaveClass('hx-stage-dot');
	});

	it('draws Start as one row in the drawer', async () => {
		const model = pipelineModel(await createFixtureClient({ tickMs: 0, arrivalMs: 0 }).run('run-pm-02'));
		render(<AgentStream model={model} label="Progress" orientation="vertical" />);
		expect(screen.getAllByRole('button')[0]).toHaveTextContent(/^Start.*Done$/);
		expect(screen.getAllByRole('button')[0]).toHaveClass('hx-stage-compact');
	});

	it('hangs a checker under the step it checks, and draws the round as pips', async () => {
		const model = pipelineModel(await createFixtureClient({ tickMs: 0, arrivalMs: 0 }).run('run-pm-02'));
		render(<AgentStream model={model} label="Progress" />);
		const build = screen.getByRole('group', { name: 'Build · round 1 of 3' });
		const [maker, checker] = within(build).getAllByRole('button');
		expect(maker).toHaveClass('hx-stage-full');
		expect(checker).toHaveTextContent(/Code checkafter BuildNot started$/);
		expect(checker).toHaveClass('hx-stage-compact');
		expect(checker.closest('.hx-sub')).toHaveClass('idle');
		const pips = within(maker).getByRole('img', { name: 'round 1 of 3' });
		expect(pips.querySelectorAll('i')).toHaveLength(3);
		expect(pips.querySelectorAll('i.now')).toHaveLength(1);
		// A person's step says its status at its foot, and a step without work shows no round.
		expect(within(screen.getByRole('group', { name: 'Test' })).queryByRole('img')).not.toBeInTheDocument();
	});

	it('draws a run in one line, one part for each group after Start', async () => {
		const model = pipelineModel(await createFixtureClient({ tickMs: 0, arrivalMs: 0 }).run('run-pm-02'));
		const { container } = render(<StreamRail model={model} />);
		const parts = [...container.querySelectorAll('.hx-stream-rail i')].map((part) => part.className);
		expect(parts).toHaveLength(model.groups.length - 1);
		expect(parts.filter((part) => part === 'now')).toHaveLength(1);
		expect(parts.indexOf('now')).toBe(model.activeGroup - 1);
	});

	it('names what a step does on hover and opens nothing over the stream', async () => {
		const model = pipelineModel(await createFixtureClient({ tickMs: 0, arrivalMs: 0 }).run('run-pm-02'));
		render(<AgentStream model={model} label="Progress" />);
		const step = screen.getByRole('button', { name: /Code check/ });
		expect(step).toHaveAttribute('title', 'The Checker reads the change and lists must-fix items. The Builder fixes them, up to 3 rounds. It has not started yet.');
		fireEvent.click(step);
		expect(screen.queryByRole('note')).not.toBeInTheDocument();
	});

	it('marks the step clicked when the page opens what it made', async () => {
		const model = pipelineModel(await createFixtureClient({ tickMs: 0, arrivalMs: 0 }).run('run-pm-02'));
		const opened: string[] = [];
		render(<AgentStream model={model} label="Progress" onSelect={(card) => opened.push(card.step)} />);
		fireEvent.click(screen.getByRole('button', { name: /Plan check/ }));
		expect(opened).toEqual(['plan_check']);
		expect(screen.getByRole('button', { name: /Plan check/ })).toHaveAttribute('aria-pressed', 'true');
		expect(screen.getByText('Click a step to open what it made.')).toBeInTheDocument();
	});
});
