import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GateCard } from './GateCard';
import { approval, task } from './testData';

afterEach(cleanup);

describe('GateCard', () => {
	it('says what approving does and approves in one step', () => {
		const onApprove = vi.fn();
		render(<GateCard approval={approval('a1', 'task-PM-02', { estimate: { minMinutes: 5, maxMinutes: 10, costUsd: 3 }, context: { verdict: 'approve', blocking: 0, advisory: 4, rounds: 2, costUsd: 4.47, durationMs: 600_000 } })} task={task('PM-02', { title: 'Add login form' })} onApprove={onApprove} onReject={vi.fn()} />);
		expect(screen.getByRole('heading', { name: 'Waiting on you: approve the plan for PM-02 · Add login form' })).toBeInTheDocument();
		expect(screen.getByText('Approving lets the Builder start writing code. That usually takes about 5–10 minutes and around $3.00.')).toBeInTheDocument();
		expect(screen.getByText('0 must fix · 4 suggestions · 2 rounds · 10 min · $4.47')).toBeInTheDocument();
		const buttons = screen.getAllByRole('button');
		expect(buttons[0]).toHaveTextContent('Approve');
		fireEvent.click(buttons[0]);
		expect(onApprove).toHaveBeenCalledWith();
	});

	it('shows only a short heading, the facts and the actions when compact', () => {
		render(<GateCard compact approval={approval('a1', 'task-PM-02', { context: { verdict: 'approve', advisory: 1, costUsd: 0.49, choices: ['Kept the change behind a flag'] } })} task={task('PM-02', { title: 'Add login form' })} onApprove={vi.fn()} onReject={vi.fn()} />);
		expect(screen.getByRole('heading', { name: 'Approve the plan' })).toBeInTheDocument();
		expect(screen.queryByText(/Approving lets the Builder/)).not.toBeInTheDocument();
		expect(screen.queryByText('Kept the change behind a flag')).not.toBeInTheDocument();
		expect(screen.getByText('1 choice made alone · 1 suggestion · $0.49')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Ask for changes' })).toBeInTheDocument();
	});

	it('asks for a reason before asking for changes, and sends it with Ctrl+Enter', () => {
		const onReject = vi.fn();
		render(<GateCard approval={approval('a1', 'task-A')} task={task('A')} onApprove={vi.fn()} onReject={onReject} />);
		fireEvent.click(screen.getByRole('button', { name: 'Ask for changes' }));
		const dialog = screen.getByRole('dialog', { name: 'What should change?' });
		const reason = screen.getByRole('textbox', { name: 'What should change?' });
		expect(reason).toHaveFocus();
		fireEvent.click(screen.getByRole('button', { name: 'Send to Planner' }));
		expect(screen.getByRole('alert')).toHaveTextContent('Write a few words first');
		expect(onReject).not.toHaveBeenCalled();
		fireEvent.change(reason, { target: { value: 'Name the rate limit' } });
		fireEvent.keyDown(reason, { key: 'Enter', ctrlKey: true });
		expect(onReject).toHaveBeenCalledWith('Name the rate limit');
		expect(dialog).not.toBeInTheDocument();
	});

	it('hands a reviewed change off, or sends it back to Build or Plan with what to change', () => {
		const onApprove = vi.fn();
		const onReject = vi.fn();
		const onSession = vi.fn();
		render(<GateCard approval={approval('a1', 'task-A', { gate: 'review' })} task={task('A', { title: 'Add export' })} onApprove={onApprove} onReject={onReject} onSession={onSession} />);
		expect(screen.getByRole('heading', { name: 'Waiting on you: review A · Add export' })).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Try it in a session' }));
		expect(onSession).toHaveBeenCalled();
		fireEvent.click(screen.getByRole('button', { name: 'Back to Build' }));
		fireEvent.change(screen.getByRole('textbox', { name: 'What should change?' }), { target: { value: 'Rename the flag' } });
		fireEvent.click(screen.getByRole('button', { name: 'Send to Builder' }));
		expect(onReject).toHaveBeenLastCalledWith('Rename the flag');
		fireEvent.click(screen.getByRole('button', { name: 'Back to Plan' }));
		expect(screen.getByRole('dialog', { name: 'What should the plan change?' })).toBeInTheDocument();
		fireEvent.change(screen.getByRole('textbox', { name: 'What should change?' }), { target: { value: 'Split the export' } });
		fireEvent.click(screen.getByRole('button', { name: 'Send to Planner' }));
		expect(onReject).toHaveBeenLastCalledWith('Split the export', 'replan');
		fireEvent.click(screen.getByRole('button', { name: 'Hand off' }));
		expect(onApprove).toHaveBeenCalledWith();
	});

	it('shows Sending… while the decision is in flight', () => {
		render(<GateCard approval={approval('a1', 'task-A')} task={task('A')} sent={{ approvalId: 'a1', decision: 'approve', state: 'sending' }} onApprove={vi.fn()} onReject={vi.fn()} />);
		expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
	});

	it('says who decided it and where when the decision came from elsewhere', () => {
		render(<GateCard approval={approval('a1', 'task-A', { state: 'approved', channel: 'webex', decidedBy: { actorId: 'anna', displayName: 'Anna' }, decidedAt: new Date(Date.now() - 180_000).toISOString() })} task={task('A')} onApprove={vi.fn()} onReject={vi.fn()} />);
		expect(screen.getByText(/Approved via Webex by Anna · 3 min ago/)).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
	});

	it('lists what the agent asks, takes the answers, and sends them as the approval', () => {
		const onApprove = vi.fn();
		const onReject = vi.fn();
		render(<GateCard approval={approval('a1', 'task-S', { gate: 'question', summary: 'The Builder stopped to ask you before going on.', context: { role: 'coder', questions: ['Keep the old endpoint too?', 'Which log level for the retry?'] } })} task={task('S')} onApprove={onApprove} onReject={onReject} />);
		expect(screen.getByRole('heading', { name: /the Builder asks about/ })).toBeInTheDocument();
		expect(screen.getByRole('list', { name: 'What the Builder asks' })).toHaveTextContent('Keep the old endpoint too?');
		fireEvent.click(screen.getByRole('button', { name: 'Answer and continue' }));
		expect(screen.getByRole('list', { name: 'The questions' })).toHaveTextContent('Which log level for the retry?');
		fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Keep it. Warn.' } });
		fireEvent.click(screen.getByRole('button', { name: 'Send and continue' }));
		expect(onApprove).toHaveBeenCalledWith('Keep it. Warn.');
		expect(onReject).not.toHaveBeenCalled();
	});

	it('shows the open questions a Planner went on without, on the plan approval', () => {
		render(<GateCard approval={approval('a2', 'task-S', { gate: 'plan', context: { verdict: 'approve', questions: ['Archived offers too?'] } })} task={task('S')} onApprove={vi.fn()} onReject={vi.fn()} />);
		expect(screen.getByText(/went on without an answer/)).toBeInTheDocument();
		expect(screen.queryByRole('list', { name: 'Choices the agent made' })).toBeNull();
		expect(screen.getByRole('list', { name: 'Open questions from the Planner' })).toHaveTextContent('Archived offers too?');
	});

	it('lists the choices a Planner made alone on the plan approval, with nothing to answer', () => {
		const onApprove = vi.fn();
		render(<GateCard approval={approval('a2', 'task-S', { gate: 'plan', context: { verdict: 'approve', choices: ['CSV only: the issue names no other format.'] } })} task={task('S')} onApprove={onApprove} onReject={vi.fn()} />);
		expect(screen.getByRole('list', { name: 'Choices the agent made' })).toHaveTextContent('CSV only: the issue names no other format.');
		expect(screen.getByText(/Choices the Planner made alone\. They need no answer\./)).toBeInTheDocument();
		expect(screen.queryByRole('list', { name: 'Open questions from the Planner' })).toBeNull();
		expect(screen.queryByRole('textbox')).toBeNull();
		fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
		expect(onApprove).toHaveBeenCalledWith();
	});

	it('lists the choices a Builder made alone on the Review gate', () => {
		render(<GateCard approval={approval('a3', 'task-A', { gate: 'review', context: { choices: ['Kept the old endpoint: two callers still use it.', 'No migration: the column exists.'] } })} task={task('A')} onApprove={vi.fn()} onReject={vi.fn()} />);
		const list = screen.getByRole('list', { name: 'Choices the agent made' });
		expect(list.querySelectorAll('li')).toHaveLength(2);
		expect(screen.getByText(/Choices the Builder made alone/)).toBeInTheDocument();
	});

	it('shows no list on a gate with neither questions nor choices', () => {
		render(<GateCard approval={approval('a4', 'task-A', { gate: 'review' })} task={task('A')} onApprove={vi.fn()} onReject={vi.fn()} />);
		expect(screen.queryByRole('list')).toBeNull();
	});

	it('retries a stuck task in one click, and takes a note only when asked for', () => {
		const onApprove = vi.fn();
		render(<GateCard approval={approval('a1', 'task-S', { gate: 'resume', summary: 'The Planner stopped: not logged in.' })} task={task('S')} onApprove={onApprove} onReject={vi.fn()} />);
		expect(screen.getByText('Stopped')).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
		expect(onApprove).toHaveBeenCalledWith();
		fireEvent.click(screen.getByRole('button', { name: 'Retry with a note' }));
		fireEvent.click(screen.getByRole('button', { name: 'Send and retry' }));
		expect(onApprove).toHaveBeenLastCalledWith('');
		fireEvent.click(screen.getByRole('button', { name: 'Retry with a note' }));
		fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Keep web clients connected' } });
		fireEvent.click(screen.getByRole('button', { name: 'Send and retry' }));
		expect(onApprove).toHaveBeenLastCalledWith('Keep web clients connected');
	});

	it('waits for the reporter with a comment to copy, and continues only with a note', () => {
		const onApprove = vi.fn();
		const onReject = vi.fn();
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.assign(navigator, { clipboard: { writeText } });
		const draft = 'Hi [~bao],\n\nBefore we start on PM-7, we need a few details.';
		render(<GateCard approval={approval('a1', 'task-PM-7', { gate: 'clarify', summary: 'The export has no format.', context: { questions: ['Which format?'], reporter: 'Bao', draft } })} task={task('PM-7', { title: 'Add export', source: { kind: 'jira', key: 'PM-7', url: 'https://jira/browse/PM-7', labels: [] } })} onApprove={onApprove} onReject={onReject} />);
		expect(screen.getByRole('heading', { name: 'Waiting for Bao: PM-7 · Add export' })).toBeInTheDocument();
		expect(screen.getByText(/The export has no format\. Post the comment below on the ticket: when Bao replies there/)).toBeInTheDocument();
		expect(screen.getByRole('list', { name: 'Questions for Bao' })).toHaveTextContent('Which format?');
		const comment = screen.getByRole('region', { name: 'Comment for the ticket' });
		expect(comment).toHaveTextContent('Hi [~bao],');
		expect(screen.getByRole('link', { name: 'Open the ticket' })).toHaveAttribute('href', 'https://jira/browse/PM-7');
		fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
		expect(writeText).toHaveBeenCalledWith(draft);
		fireEvent.click(screen.getByRole('button', { name: 'Continue anyway' }));
		const dialog = screen.getByRole('dialog', { name: 'What the Planner should know' });
		expect(dialog).toHaveTextContent('Which format?');
		fireEvent.change(screen.getByRole('textbox', { name: 'What the Planner should know' }), { target: { value: 'CSV.' } });
		fireEvent.click(screen.getByRole('button', { name: 'Send and continue' }));
		expect(onApprove).toHaveBeenCalledWith('CSV.');
		fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
		expect(screen.getByRole('dialog', { name: 'Why dismiss it?' })).toBeInTheDocument();
	});
});

