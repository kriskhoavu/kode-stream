import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFixtureClient } from './fixture';
import { RunLedger } from './RunLedger';

afterEach(cleanup);

const detail = () => createFixtureClient({ tickMs: 0, arrivalMs: 0 }).run('run-pm-02');

describe('RunLedger', () => {
	it('folds a finished stage and keeps the one in play open', async () => {
		render(<RunLedger detail={await detail()} />);
		const plan = screen.getByRole('button', { name: 'Plan' });
		expect(plan).toHaveAttribute('aria-expanded', 'false');
		expect(screen.getByRole('button', { name: 'Build' })).toHaveAttribute('aria-expanded', 'true');
		expect(screen.queryByText('Round 1 · plan')).not.toBeInTheDocument();
		fireEvent.click(plan);
		expect(plan).toHaveAttribute('aria-expanded', 'true');
		expect(screen.getByText('Round 1 · plan')).toBeInTheDocument();
	});

	it('opens the conversation of a step from its row', async () => {
		const run = await detail();
		const onOpenAgentRun = vi.fn();
		render(<RunLedger detail={run} onOpenAgentRun={onOpenAgentRun} />);
		fireEvent.click(screen.getByRole('button', { name: 'Round 1 · build' }));
		expect(onOpenAgentRun).toHaveBeenCalledWith(run.agentRuns.find((agentRun) => agentRun.role === 'coder')?.id);
	});
});
