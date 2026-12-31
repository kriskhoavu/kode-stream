import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chat, FakeEventSource, panesOf } from '../features/chat/testData';
import type { Chats } from '../features/chat/useChats';
import { approval, run, stage, status, task } from '../features/harness/testData';
import { useBoardHarness } from '../features/workstream/useBoardHarness';
import type { HarnessApproval, HarnessEvent, HarnessRun, HarnessTask, ItemSummary, WorkspaceConfig } from '../lib/types';
import { api, ApiError } from '../shared/api';
import { ChatPage } from './ChatPage';

const workspaces = [{ id: 'ws', name: 'Shop', path: '/work/shop', baselineBranch: 'main', sources: [] }] as unknown as WorkspaceConfig[];
const request = task('REQ-3', { id: 't3', title: 'Export invoices as CSV', source: { kind: 'request', key: 'REQ-3', labels: [] }, channel: 'chat' });
const created = { id: 7, kind: 'task_created' as const, actor: 'agent' as const, workspaceId: 'ws', workspaceName: 'Shop', taskId: 't3', at: '2026-01-01T10:00:02.000Z' };
const linked = chat('a', { workspace: { id: 'ws', name: 'Shop', linkedBy: 'person' }, tasks: [{ id: 't3' }] });
const turns = [
	{ role: 'user' as const, text: 'Yes, create it.', at: '2026-01-01T10:00:00.000Z' },
	{ role: 'assistant' as const, text: 'I created REQ-3. PM-9 is related.', at: '2026-01-01T10:00:05.000Z' }
];
const working = { ...request, state: 'running' as const, runId: 'r1', revision: 2 };
const planGate = approval('g1', 't3', { runId: 'r1', requestedAt: '2026-01-01T10:05:00.000Z' });

let held: { tasks: HarnessTask[]; runs: HarnessRun[]; approvals: HarnessApproval[] };
const onOpenItem = vi.fn();

const feed = (part: string) => FakeEventSource.instances.filter((source) => source.url.includes(part) && source.readyState !== FakeEventSource.CLOSED).at(-1);
const harnessEvent = (event: HarnessEvent) => act(async () => { feed('/api/harness/events')?.onmessage?.({ data: JSON.stringify(event) }); });

async function open() {
	const chats = { list: [linked], refresh: vi.fn(), put: vi.fn(), rename: vi.fn(), remove: vi.fn(), link: vi.fn(), pick: vi.fn(), drafts: new Map() } as unknown as Chats;
	render(<ChatPage panes={panesOf(['a'])} chats={chats} workspaces={workspaces} compose={false} onOpenItem={onOpenItem} />);
	await act(async () => feed('/api/chat/')?.send({ type: 'chat', chat: linked }));
	return screen.findByRole('article', { name: /^Request/ });
}

beforeEach(() => {
	FakeEventSource.instances = [];
	vi.stubGlobal('EventSource', FakeEventSource);
	held = { tasks: [request], runs: [], approvals: [] };
	vi.spyOn(api, 'chatTurns').mockResolvedValue({ turns, before: 0 });
	vi.spyOn(api, 'chatNotes').mockResolvedValue([]);
	vi.spyOn(api, 'chatTimeline').mockResolvedValue([created]);
	vi.spyOn(api, 'harnessStatus').mockResolvedValue(status());
	vi.spyOn(api, 'harnessTasks').mockImplementation(async () => held.tasks);
	vi.spyOn(api, 'harnessRuns').mockImplementation(async () => held.runs);
	vi.spyOn(api, 'harnessApprovals').mockImplementation(async () => held.approvals);
	vi.spyOn(api, 'harnessCostSummary').mockRejectedValue(new Error('none'));
	vi.spyOn(api, 'harnessTask').mockImplementation(async () => ({ ...request, body: 'One row for each invoice.' }));
	vi.spyOn(api, 'harnessRun').mockImplementation(async () => ({ run: held.runs[0], task: held.tasks[0], stages: held.runs[0].currentStage ? [held.runs[0].currentStage] : [], agentRuns: [], approvals: held.approvals }));
	vi.spyOn(api, 'items').mockResolvedValue([{ id: 'plan-9', identifier: 'PM-9' } as ItemSummary]);
	vi.spyOn(api, 'loadWorkstreamCheckout').mockRejectedValue(new Error('none'));
	onOpenItem.mockReset();
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const run1 = (kind: 'plan' | 'plan_approval', state: 'running' | 'awaiting_approval') => run('r1', 't3', { currentStage: stage('r1', kind, { state }), currentStageId: `r1-${kind}` });

describe('a request in the conversation', () => {
	it('says nothing of what another part of the app did or heard before', async () => {
		const other = renderHook(() => useBoardHarness());
		await waitFor(() => expect(other.result.current.state.loaded).toBe(true));
		await act(async () => { other.result.current.dispatch({ type: 'event', event: { seq: 5, at: '', type: 'approval.requested', task: request, approval: planGate } as HarnessEvent }); });
		expect(other.result.current.state.announcement?.text).toContain('REQ-3');
		const card = await open();
		await waitFor(() => expect(within(card).getByRole('button', { name: 'Start' })).toBeEnabled());
		expect(screen.queryByText(other.result.current.state.announcement!.text)).not.toBeInTheDocument();
		vi.spyOn(api, 'startHarnessTask').mockResolvedValue({ ...request, revision: 2 });
		await act(async () => { fireEvent.click(within(card).getByRole('button', { name: 'Start' })); });
		await act(async () => { other.result.current.dispatch({ type: 'snapshot.failed', error: 'PM-9 did not move.', about: 'another' }); });
		expect(within(card).queryByRole('alert')).not.toBeInTheDocument();
		await act(async () => { other.result.current.dispatch({ type: 'snapshot.failed', error: 'Headless could not be reached.' }); });
		expect(within(card).getByRole('alert')).toHaveTextContent('Headless could not be reached.');
	});

	it('stands under the answer that created it, says what it says, and starts by the board route', async () => {
		const start = vi.spyOn(api, 'startHarnessTask').mockResolvedValue({ ...request, startRequested: true, revision: 2 });
		const card = await open();
		await waitFor(() => expect(within(card).getByRole('button', { name: 'Start' })).toBeEnabled());
		expect(card).toHaveAccessibleName('Request REQ-3');
		expect(within(card).getByRole('heading', { name: 'Export invoices as CSV' })).toBeInTheDocument();
		expect(within(card).getByText('One row for each invoice.')).toBeVisible();
		expect(within(card).getByText('Not started')).toBeInTheDocument();
		const order = [...screen.getByRole('list', { name: 'Conversation' }).children];
		expect(order.indexOf(card.closest('li')!)).toBe(2);
		expect(start).not.toHaveBeenCalled();
		await act(async () => { fireEvent.click(within(card).getByRole('button', { name: 'Start' })); });
		expect(start).toHaveBeenCalledWith(expect.objectContaining({ id: 't3' }), expect.any(String), undefined);
		expect(within(card).queryByRole('button', { name: 'Start' })).not.toBeInTheDocument();
		expect(within(card).getByText('The run is starting.')).toBeInTheDocument();
	});

	it('shows what the request says as Markdown', async () => {
		vi.spyOn(api, 'harnessTask').mockImplementation(async () => ({ ...request, body: '## Done when\n\n- `go test ./...` passes' }));
		const card = await open();
		expect(await within(card).findByRole('heading', { name: 'Done when' })).toBeInTheDocument();
		expect(within(card).getByRole('listitem')).toHaveTextContent('go test ./... passes');
	});

	it('names the run a started request waits behind', async () => {
		vi.mocked(api.harnessStatus).mockResolvedValue(status({ runLimits: { ws: 1 } }));
		held = { tasks: [{ ...request, startRequested: true, revision: 2 }, task('PM-1', { id: 't1', state: 'running', runId: 'r0' })], runs: [run('r0', 't1', { sourceKey: 'PM-1' })], approvals: [] };
		const card = await open();
		expect(await within(card).findByText('After PM-1')).toBeInTheDocument();
		expect(within(card).getByRole('status')).toHaveTextContent('Starts when PM-1 ends. This workspace runs one task at a time.');
		expect(within(card).queryByText('The run is starting.')).not.toBeInTheDocument();
	});

	it('says why it did not start', async () => {
		vi.spyOn(api, 'startHarnessTask').mockRejectedValue(new ApiError('Headless is off for this workspace.', undefined, undefined, { status: 400 }));
		const card = await open();
		await waitFor(() => expect(within(card).getByRole('button', { name: 'Start' })).toBeEnabled());
		await act(async () => { fireEvent.click(within(card).getByRole('button', { name: 'Start' })); });
		expect(within(card).getByRole('alert')).toHaveTextContent('Headless is off for this workspace.');
	});

	it('follows its run by the harness events, with the working agent and Stop, and every step in the Agent Stream panel', async () => {
		held = { tasks: [working], runs: [run1('plan', 'running')], approvals: [] };
		const cancel = vi.spyOn(api, 'cancelHarnessRun').mockResolvedValue(run('r1', 't3', { state: 'cancelled' }));
		const card = await open();
		const panel = await screen.findByRole('complementary', { name: 'Agent Stream' });
		expect(await within(panel).findByRole('list', { name: 'Progress for REQ-3' })).toBeInTheDocument();
		expect(within(card).queryByRole('list', { name: 'Progress for REQ-3' })).not.toBeInTheDocument();
		await harnessEvent({ type: 'agent.started', seq: 5, at: '', agentRun: { id: 'ar', runId: 'r1', stageId: 'r1-plan', role: 'planner', round: 1, engine: 'claudecode', model: 'opus', state: 'running', turns: 2, durationMs: 1, costUsd: 0.1, blocking: 0, advisory: 0, progress: 'Read · invoices.go' } } as unknown as HarnessEvent);
		expect(within(card).getByText('Planner')).toBeInTheDocument();
		expect(within(card).getByText('Read · invoices.go')).toBeInTheDocument();
		expect(within(card).queryByRole('button', { name: 'Start' })).not.toBeInTheDocument();
		held.runs = [run('r1', 't3', { state: 'cancelled', revision: 2 })];
		held.tasks = [{ ...working, state: 'cancelled', revision: 3 }];
		fireEvent.click(within(card).getByRole('button', { name: 'Stop' }));
		await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop this task' })); });
		expect(cancel).toHaveBeenCalledWith('r1', 1, undefined);
		expect(await within(card).findByRole('button', { name: 'Start again' })).toBeInTheDocument();
	});

	it('hides the Agent Stream panel with the switch in the header, and shows it again from the card or the switch', async () => {
		held = { tasks: [working], runs: [run1('plan', 'running')], approvals: [] };
		const card = await open();
		const panel = await screen.findByRole('complementary', { name: 'Agent Stream' });
		expect(within(card).getByRole('button', { name: 'Agent Stream' })).toHaveAttribute('aria-pressed', 'true');
		// The panel has no button that closes it: the switch in the header stays, and its light says what a click does.
		expect(within(panel).queryByRole('button', { name: /close/i })).not.toBeInTheDocument();
		const off = screen.getByTitle('Hide the Agent Stream');
		expect(off).toHaveAttribute('aria-expanded', 'true');
		expect(off.querySelector('.hx-swatch')).toHaveClass('hx-tone-stopped');
		fireEvent.click(off);
		expect(screen.queryByRole('complementary', { name: 'Agent Stream' })).not.toBeInTheDocument();
		expect(within(card).getByRole('button', { name: 'Agent Stream' })).toHaveAttribute('aria-pressed', 'false');
		const on = screen.getByTitle('Show the Agent Stream');
		expect(on).toHaveAttribute('aria-expanded', 'false');
		expect(on.querySelector('.hx-swatch')).toHaveClass('hx-tone-done');
		fireEvent.click(within(card).getByRole('button', { name: 'Agent Stream' }));
		expect(screen.getByRole('complementary', { name: 'Agent Stream' })).toBeInTheDocument();
		fireEvent.click(screen.getByTitle('Hide the Agent Stream'));
		fireEvent.click(screen.getByTitle('Show the Agent Stream'));
		expect(screen.getByRole('complementary', { name: 'Agent Stream' })).toBeInTheDocument();
	});

	it('says when the run changed before it was stopped, and keeps Stop', async () => {
		held = { tasks: [working], runs: [run1('plan', 'running')], approvals: [] };
		vi.spyOn(api, 'cancelHarnessRun').mockRejectedValue(new ApiError('The run changed. Look again.', undefined, undefined, { status: 409 }));
		const card = await open();
		fireEvent.click(await within(card).findByRole('button', { name: 'Stop' }));
		await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop this task' })); });
		expect(await within(card).findByRole('alert')).toHaveTextContent('Someone changed this first. The page now shows the latest.');
		expect(within(card).getByRole('button', { name: 'Stop' })).toBeEnabled();
	});

	it('shows a gate as a card, and asks for changes inside it', async () => {
		held = { tasks: [{ ...working, needsYou: true }], runs: [run1('plan_approval', 'awaiting_approval')], approvals: [approval('g0', 't3', { gate: 'start', state: 'approved' }), planGate] };
		const reject = vi.spyOn(api, 'rejectHarnessGate').mockResolvedValue({ ...planGate, state: 'rejected', revision: 2, channel: 'dashboard', reason: 'Add a header row' });
		await open();
		const gate = await screen.findByRole('article', { name: /approve the plan for REQ-3/ });
		fireEvent.click(within(gate).getByRole('button', { name: 'Ask for changes' }));
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		const field = within(gate).getByRole('textbox', { name: 'What should change?' });
		expect(field).toHaveFocus();
		fireEvent.click(within(gate).getByRole('button', { name: 'Send to Planner' }));
		expect(within(gate).getByRole('alert')).toHaveTextContent('Write a few words first');
		fireEvent.change(field, { target: { value: 'Add a header row' } });
		await act(async () => { fireEvent.click(within(gate).getByRole('button', { name: 'Send to Planner' })); });
		expect(reject).toHaveBeenCalledWith(expect.objectContaining({ id: 'g1' }), expect.any(String), 'Add a header row', 'reject');
		expect(await screen.findByText(/Changes asked by you/)).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
	});

	it('closes the card of a gate that was decided on the board', async () => {
		held = { tasks: [{ ...working, needsYou: true }], runs: [run1('plan_approval', 'awaiting_approval')], approvals: [planGate] };
		await open();
		expect(await screen.findByRole('button', { name: 'Approve' })).toBeInTheDocument();
		await harnessEvent({ type: 'approval.decided', seq: 9, at: '', approval: { ...planGate, state: 'approved', revision: 2, channel: 'dashboard', decidedBy: { actorId: 'local', displayName: 'Local user' } } } as unknown as HarnessEvent);
		expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
		expect(screen.getByText(/Approved by Local user/)).toBeInTheDocument();
	});

	it('keeps a decided gate, which the harness no longer lists', async () => {
		held = { tasks: [working], runs: [run1('plan', 'running')], approvals: [] };
		vi.spyOn(api, 'harnessRun').mockResolvedValue({ run: held.runs[0], task: working, stages: [], agentRuns: [], approvals: [{ ...planGate, state: 'rejected', channel: 'dashboard', decidedBy: { actorId: 'local', displayName: 'Local user' }, reason: 'Add a header row' }] });
		await open();
		expect(await screen.findByText(/Changes asked by Local user/)).toBeInTheDocument();
		// Each new connection of the feed reads the open gates again.
		await act(async () => { feed('/api/harness/events')?.onopen?.(); });
		await waitFor(() => expect(vi.mocked(api.harnessApprovals).mock.calls.length).toBeGreaterThan(1));
		expect(screen.getByText(/Changes asked by Local user/)).toBeInTheDocument();
	});

	it('says that a request was reset, and that one was removed', async () => {
		held.tasks = [{ ...request, resetAt: '2026-01-01T11:00:00.000Z' }];
		const card = await open();
		await waitFor(() => expect(card).toHaveTextContent('The request was reset'));
		expect(within(card).getByRole('button', { name: 'Start' })).toBeInTheDocument();
		vi.spyOn(api, 'harnessTask').mockRejectedValue(new ApiError('not found', undefined, undefined, { status: 404 }));
		await harnessEvent({ type: 'task.removed', seq: 9, at: '', taskId: 't3' } as unknown as HarnessEvent);
		expect(await screen.findByText('This request was removed from the task queue, with its runs.')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Start' })).not.toBeInTheDocument();
	});

	it('opens the item page from a key and from Open in Workstream', async () => {
		const card = await open();
		await act(async () => { fireEvent.click(await within(card).findByRole('link', { name: 'REQ-3' })); });
		expect(onOpenItem).toHaveBeenLastCalledWith('harness:t3', undefined);
		onOpenItem.mockClear();
		await act(async () => { fireEvent.click(within(card).getByRole('button', { name: 'Open in Workstream' })); });
		expect(onOpenItem).toHaveBeenLastCalledWith('harness:t3', undefined);
		fireEvent.click(await screen.findByRole('link', { name: 'PM-9' }));
		expect(onOpenItem).toHaveBeenLastCalledWith('plan-9');
	});
});
