import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkstreamPage, sourceCheckSummary } from './WorkstreamPage';
import type { ItemSummary, WorkstreamBranchLoadResult } from '../lib/types';
import { chat } from '../features/chat/testData';
import { approval, modelPolicy, run, stage, status, task } from '../features/harness/testData';

const workspace = { id: 'ws', name: 'Sample', path: '/repo', baselineBranch: 'main', sources: ['plans'], createdAt: '2026-10-01T00:00:00Z' };
const item: ItemSummary = { id: 'p1', workspaceId: 'ws', workspaceName: 'Sample', branch: 'main', scope: 'platform', identifier: 'PM-1', title: 'Built by Headless', status: 'in_progress', tags: [], metadataSource: 'plan.yaml', itemPath: 'plans/platform/PM-1' };
const quiet: ItemSummary = { ...item, id: 'p2', identifier: 'PM-2', title: 'Quiet card', itemPath: 'plans/platform/PM-2' };
const decision: ItemSummary = { ...item, id: 'p3', identifier: 'PM-3', title: 'Needs a decision', itemPath: 'plans/platform/PM-3' };

function branchResult(items: ItemSummary[]): WorkstreamBranchLoadResult {
	return { workspaceId: 'ws', branch: 'main', selectedBranch: 'main', branchRef: 'refs/heads/main', commit: '', currentCheckoutBranch: 'main', sourceMode: 'working_tree', mode: 'working_tree', editable: true, scannedAt: '2026-10-03T00:00:00Z', itemCount: items.length, warnings: [], items };
}

function response(body: unknown, ok = true, httpStatus = 200): Response {
	return { ok, status: httpStatus, json: async () => body } as Response;
}

const working = task('PM-1', { state: 'running', runId: 'run-1' });
const found = task('PM-9', { title: 'Found by the Finder' });
const stuck = task('PM-3', { needsYou: true, runId: 'run-3', title: 'Needs a decision' });

function stubBoard(options: { enabled?: boolean } = {}) {
	const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		if (url === '/api/workspaces/ws/workstream/checkout') return Promise.resolve(response(branchResult([item, quiet, decision])));
		if (url === '/api/harness/status') return Promise.resolve(response(status({ enabled: options.enabled ?? true })));
		if (url === '/api/harness/tasks') return Promise.resolve(response({ tasks: [working, found, stuck] }));
		if (url === '/api/harness/runs') return Promise.resolve(response({ runs: [
			run('run-1', working.id, { currentStage: stage('run-1', 'implement', { state: 'running', round: 2 }), activeAgentRun: { id: 'agent-1', runId: 'run-1', stageId: 'run-1-implement', role: 'coder', round: 2, engine: 'claudecode', model: 'claude-opus-5-5', state: 'running', turns: 3, durationMs: 1000, costUsd: 0.1, blocking: 0, advisory: 0 } }),
			run('run-3', stuck.id, { currentStage: stage('run-3', 'plan_approval', { state: 'awaiting_approval' }) })
		] }));
		if (url === '/api/harness/approvals') return Promise.resolve(response({ approvals: [approval('a-3', stuck.id, { runId: 'run-3', gate: 'plan', summary: 'Three steps, one file.' })] }));
		if (url === '/api/harness/tasks' && init?.method === 'POST') return Promise.resolve(response(task('PM-2', { workspaceId: 'ws', startRequested: true }), true, 201));
		if (url === `/api/harness/tasks/${found.id}/start` && init?.method === 'POST') return Promise.resolve(response({ ...found, startRequested: true, revision: 2 }));
		if (url === '/api/harness/scout/poll' && init?.method === 'POST') return Promise.resolve(response({ started: true, sources: [{ workspaceId: 'ws', kind: 'jira', found: 4, added: 1 }] }));
		if (url === '/api/harness/settings') return Promise.resolve(response({ revision: 1, enabled: true, autoStart: true, requireReview: true, askQuestions: true, slots: {}, paused: {}, sources: [], modelPolicy }));
		if (url === '/api/harness/approvals/a-3/decide' && init?.method === 'POST') return Promise.resolve(response({ ...approval('a-3', stuck.id, { runId: 'run-3', gate: 'plan' }), state: 'approved', decidedAt: '2026-11-04T10:00:00.000Z', channel: 'dashboard', revision: 2 }));
		if (url.startsWith('/api/ai/session-records')) return Promise.resolve(response([]));
		if (url.startsWith('/api/workspaces/ws/claude-transcripts')) return Promise.resolve(response([]));
		if (url === '/api/saved-filters') return Promise.resolve(response([]));
		if (url === '/api/workspaces/ws/git/branches') return Promise.resolve(response({ workspaceId: 'ws', current: 'main', branches: ['main'] }));
		if (url === '/api/workspaces/ws/git/status') return Promise.resolve(response({ workspaceId: 'ws', branch: 'main', ahead: 0, behind: 0, dirty: false, conflicted: false, changes: [] }));
		if (url === '/api/workspaces/ws/git/activity?limit=1') return Promise.resolve(response([{ commit: 'c0ffee1', committedAt: '2026-10-03T00:00:00Z', author: 'A', message: 'PM-2: Plan', paths: [] }]));
		return Promise.resolve(response({}));
	});
	vi.stubGlobal('fetch', fetchMock);
	return fetchMock;
}

function renderBoard(more: Partial<Parameters<typeof WorkstreamPage>[0]> = {}) {
	return render(<WorkstreamPage {...more} workspace={workspace} refreshKey={0} onOpenPlan={() => undefined} onWorkspacesChanged={() => undefined} />);
}

function column(status: string): HTMLElement {
	return document.querySelector(`.workstream-column[data-status="${status}"]`) as HTMLElement;
}

afterEach(() => { vi.unstubAllGlobals(); window.localStorage.clear(); });

describe('WorkstreamPage with Headless', () => {
	it('marks the card of a task that a chat created, and opens on a card without a plan', async () => {
		stubBoard();
		const onOpenChat = vi.fn();
		renderBoard({ chats: [chat('a', { title: 'Invoice export', tasks: [{ id: found.id }] })], onOpenChat, focusedItemId: `harness:${found.id}` });
		const mark = await screen.findByRole('button', { name: 'Open the chat that created PM-9' });
		expect(mark).toHaveAttribute('title', 'From the chat “Invoice export”');
		expect(screen.getAllByRole('button', { name: /^Open the chat that created/ })).toHaveLength(1);
		// The board stands on that card: it is the one found, and its drawer is open.
		expect(await screen.findByRole('button', { name: 'Resize details panel' })).toBeInTheDocument();
		expect(screen.queryByText('Quiet card')).not.toBeInTheDocument();
		fireEvent.click(mark);
		expect(onOpenChat).toHaveBeenCalledWith('a');
	});

	it('shows one card per key: who works on it, its stage and progress, a ticket no plan holds, and plans by hand', async () => {
		stubBoard();
		renderBoard();
		const card = await screen.findByRole('group', { name: 'Headless: Working, Build · round 2 of 3' });
		expect(within(card).getByTitle('Builder · claudecode · claude-opus-5-5')).toHaveTextContent('Claude · Opus 5.5');
		// The rail names the step in work and marks the round that sent it back.
		expect(within(card).getByText('Build').closest('.card-rail-row')).toHaveClass('now');
		expect(within(card).getByTitle('Round 2. Sent back 1 time.')).toBeInTheDocument();
		expect(within(card).getByRole('progressbar', { name: 'Run progress' })).toHaveAttribute('aria-valuenow', '42');
		expect(card.closest('.plan-card')).toHaveClass('working-card');
		expect(screen.getByText('Found by the Finder').closest('.plan-card')).not.toHaveClass('working-card');
		expect(screen.getByText('no plan yet')).toBeInTheDocument();
		expect(screen.getByText('Needs a decision').closest('.plan-card')).toHaveClass('needs-you-card');
		expect(screen.getByText('Quiet card')).toBeInTheDocument();
		expect(screen.getByText('By hand')).toBeInTheDocument();
		expect(screen.getAllByText('Built by Headless')).toHaveLength(1);
		expect(screen.queryByRole('group', { name: 'Show on the board' })).not.toBeInTheDocument();
	});

	it('puts a card with an active run in its stage, a plan alone in its status, and moves only the plan alone by hand', async () => {
		stubBoard();
		renderBoard();
		await screen.findByText('Found by the Finder');
		expect(within(column('unsorted')).getByRole('heading', { name: 'To do' })).toBeInTheDocument();
		expect(within(column('unsorted')).getByText('Found by the Finder')).toBeInTheDocument();
		expect(within(column('draft')).getByText('Needs a decision')).toBeInTheDocument();
		expect(within(column('in_progress')).getByText('Built by Headless')).toBeInTheDocument();
		expect(within(column('in_progress')).getByText('Quiet card')).toBeInTheDocument();
		expect(screen.getAllByRole('button', { name: 'Move item status' })).toHaveLength(1);
		expect(within(screen.getByText('Quiet card').closest('.plan-card') as HTMLElement).getByRole('button', { name: 'Move item status' })).toBeInTheDocument();
		expect([...document.querySelectorAll('.plan-card.draggable')].map((card) => card.querySelector('.plan-card-heading')?.textContent)).toEqual(expect.arrayContaining(['Found by the Finder', 'Quiet card']));
		expect(document.querySelectorAll('.plan-card.draggable')).toHaveLength(2);
	});

	it('starts a task dragged from To do to Draft, and from nowhere else', async () => {
		const fetchMock = stubBoard();
		renderBoard();
		const card = (await screen.findByText('Found by the Finder')).closest('.plan-card') as HTMLElement;
		const transfer = { data: '', effectAllowed: '', dropEffect: '', setData(_: string, value: string) { this.data = value; }, getData() { return this.data; } };
		const starts = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/start'));
		fireEvent.dragStart(card, { dataTransfer: transfer });
		fireEvent.dragOver(column('in_progress'), { dataTransfer: transfer });
		expect(column('in_progress')).not.toHaveClass('drop-target');
		fireEvent.drop(column('in_progress'), { dataTransfer: transfer });
		expect(starts()).toHaveLength(0);
		fireEvent.dragOver(column('draft'), { dataTransfer: transfer });
		expect(column('draft')).toHaveClass('drop-target');
		expect(within(column('draft')).getByRole('heading', { name: 'Draft' })).toBeInTheDocument();
		fireEvent.drop(column('draft'), { dataTransfer: transfer });
		fireEvent.dragEnd(card);
		await waitFor(() => expect(starts()).toHaveLength(1));
		expect(JSON.parse(String(starts()[0][1]?.body))).toMatchObject({ expectedRevision: 1 });
	});

	it('opens Configure workspace on Sources from beside To do', async () => {
		stubBoard();
		renderBoard();
		await screen.findByText('Found by the Finder');
		// The configure column takes a narrow track of its own.
		expect((document.querySelector('.workstream-board') as HTMLElement).style.gridTemplateColumns.split(' 44px')).toHaveLength(2);
		expect(screen.queryByTitle('Configure AI and headless')).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Configure workspace' })).not.toBeInTheDocument();
		fireEvent.click(screen.getByTitle('Configure source items'));
		let dialog = screen.getByRole('dialog', { name: 'Configure workspace' });
		expect(within(dialog).getByText('Sample')).toBeInTheDocument();
		fireEvent.click(within(dialog).getByRole('tab', { name: 'AI & Headless' }));
		expect(within(dialog).getByRole('tab', { name: 'AI & Headless' })).toHaveAttribute('aria-selected', 'true');
		fireEvent.click(within(dialog).getByRole('button', { name: 'Close configure workspace' }));
		expect(screen.queryByRole('dialog', { name: 'Configure workspace' })).not.toBeInTheDocument();
		fireEvent.click(screen.getByTitle('Configure source items'));
		dialog = screen.getByRole('dialog', { name: 'Configure workspace' });
		expect(within(dialog).getByRole('tab', { name: 'Sources' })).toHaveAttribute('aria-selected', 'true');
		expect(within(dialog).getByRole('textbox', { name: /Plan branches/ })).toHaveValue('harness/*, feature/*');
	});

	it.each([
		['approves', { decision: 'approve' }, (strip: HTMLElement) => {
			expect(within(strip).getByText('waits for you to approve the plan for it · Three steps, one file.')).toBeInTheDocument();
			fireEvent.click(within(strip).getByRole('button', { name: 'Approve' }));
		}],
		['asks for changes with a reason', { decision: 'reject', reason: 'Split the second step.' }, (strip: HTMLElement) => {
			fireEvent.click(within(strip).getByRole('button', { name: 'Ask for changes' }));
			fireEvent.change(within(strip).getByLabelText('What should change?'), { target: { value: 'Split the second step.' } });
			fireEvent.click(within(strip).getByRole('button', { name: 'Send' }));
		}]
	])('lists what needs you above the board and %s from there', async (_action, expected, decide) => {
		const fetchMock = stubBoard();
		renderBoard();
		decide(await screen.findByRole('region', { name: /Needs you/ }));
		await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url) === '/api/harness/approvals/a-3/decide' && init?.method === 'POST')).toBe(true));
		const body = JSON.parse(String(fetchMock.mock.calls.find(([url]) => String(url) === '/api/harness/approvals/a-3/decide')?.[1]?.body));
		expect(body).toMatchObject(expected);
	});

	it('offers the Worked by facet and narrows the board with it', async () => {
		stubBoard();
		renderBoard();
		await screen.findByTitle('Builder · claudecode · claude-opus-5-5');
		fireEvent.click(screen.getByRole('button', { name: /Worked by/ }));
		fireEvent.click(screen.getByRole('checkbox', { name: 'By hand' }));
		await waitFor(() => expect(screen.queryByText('Built by Headless')).not.toBeInTheDocument());
		expect(screen.getByText('Quiet card')).toBeInTheDocument();
	});

	it('keeps a quiet board when Headless is off', async () => {
		stubBoard({ enabled: false });
		renderBoard();
		await screen.findByText('Quiet card');
		expect(screen.queryByText('By hand')).not.toBeInTheDocument();
		expect(screen.queryByText('Found by the Finder')).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /Worked by/ })).not.toBeInTheDocument();
		expect(screen.queryByRole('region', { name: /Needs you/ })).not.toBeInTheDocument();
		expect(screen.getByRole('group', { name: 'Board view' })).toBeInTheDocument();
	});
});

describe('WorkstreamPage plans off the checkout', () => {
	it('reads the plans again when a run changes its stage, so a task with a new plan turns into its plan', async () => {
		const runPlan: ItemSummary = { ...item, id: 'p9', branch: 'harness/PM-1-abc123', sourceMode: 'snapshot', editable: false };
		let approved = false;
		const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			// The run commits the plan when the person approves it.
			if (url === '/api/workspaces/ws/workstream/checkout') return Promise.resolve(response(branchResult(approved ? [runPlan, quiet] : [quiet])));
			if (url === '/api/harness/status') return Promise.resolve(response(status({ enabled: true })));
			if (url === '/api/harness/tasks') return Promise.resolve(response({ tasks: [{ ...working, needsYou: !approved }] }));
			if (url === '/api/harness/runs') return Promise.resolve(response({ runs: [run('run-1', working.id, { currentStage: approved ? stage('run-1', 'implement', { state: 'running' }) : stage('run-1', 'plan_approval', { state: 'awaiting_approval' }) })] }));
			if (url === '/api/harness/approvals') return Promise.resolve(response({ approvals: approved ? [] : [approval('a-1', working.id, { runId: 'run-1', gate: 'plan', summary: 'One step.' })] }));
			if (url === '/api/harness/approvals/a-1/decide' && init?.method === 'POST') { approved = true; return Promise.resolve(response({ ...approval('a-1', working.id, { runId: 'run-1', gate: 'plan' }), state: 'approved', decidedAt: '2026-11-04T10:00:00.000Z', channel: 'dashboard', revision: 2 })); }
			if (url === '/api/workspaces/ws/git/branches') return Promise.resolve(response({ workspaceId: 'ws', current: 'main', branches: ['main'] }));
			return Promise.resolve(response([]));
		});
		vi.stubGlobal('fetch', fetchMock);
		const feed: { reset?: () => void } = {};
		vi.stubGlobal('EventSource', class {
			onopen: (() => void) | null = null;
			addEventListener(name: string, listener: () => void) { if (name === 'reset') feed.reset = listener; }
			close() { feed.reset = undefined; }
		});
		renderBoard();
		const task = (await within(column('draft')).findByText(working.title)).closest('.plan-card') as HTMLElement;
		expect(task).toHaveAttribute('data-card-kind', 'task');
		fireEvent.click(within(await screen.findByRole('region', { name: /Needs you/ })).getByRole('button', { name: 'Approve' }));
		await waitFor(() => expect(approved).toBe(true));
		// The feed tells the board to read the harness again, as it does after any change.
		act(() => feed.reset?.());
		const plan = (await within(column('in_progress')).findByText('Built by Headless')).closest('.plan-card') as HTMLElement;
		expect(plan).toHaveAttribute('data-card-kind', 'plan');
		expect(plan).toHaveAttribute('data-card-key', task.getAttribute('data-card-key'));
	});

	it('keeps the card of a task whose plan is on its run’s branch, and names the branch', async () => {
		const runPlan: ItemSummary = { ...item, id: 'p9', branch: 'harness/PM-1-abc123', sourceMode: 'snapshot', editable: false };
		vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
			const url = String(input);
			if (url === '/api/workspaces/ws/workstream/checkout') return Promise.resolve(response(branchResult([runPlan, quiet])));
			if (url === '/api/harness/status') return Promise.resolve(response(status({ enabled: true })));
			if (url === '/api/harness/tasks') return Promise.resolve(response({ tasks: [working] }));
			if (url === '/api/harness/runs') return Promise.resolve(response({ runs: [run('run-1', working.id, { currentStage: stage('run-1', 'review', { state: 'awaiting_approval' }) })] }));
			if (url === '/api/harness/approvals') return Promise.resolve(response({ approvals: [] }));
			if (url === '/api/workspaces/ws/git/branches') return Promise.resolve(response({ workspaceId: 'ws', current: 'main', branches: ['main'] }));
			return Promise.resolve(response([]));
		}));
		renderBoard();
		const card = (await within(column('review')).findByText('Built by Headless')).closest('.plan-card') as HTMLElement;
		expect(within(card).getByText('harness/PM-1-abc123')).toBeInTheDocument();
		// The card is the task's, so it is the same card as before the run wrote the plan.
		expect(card).toHaveAttribute('data-card-key', `task:${working.id}`);
		expect(card).toHaveAttribute('data-card-kind', 'plan');
		expect(card).not.toHaveClass('draggable');
		expect(screen.getByLabelText('Plans shown: this checkout, 2')).toBeInTheDocument();
	});

	it('shows plans on other branches only when asked, names their branch and never moves them, and warns on a status it does not know', async () => {
		const branchPlan: ItemSummary = { ...quiet, id: 'p7', identifier: 'PM-7', title: 'On a feature branch', status: 'draft', branch: 'origin/feature/PM-7', sourceMode: 'snapshot', editable: false };
		const oddPlan: ItemSummary = { ...quiet, id: 'p8', identifier: 'PM-8', title: 'Odd status', status: 'draft', unknownStatus: 'blocked' };
		vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
			const url = String(input);
			if (url === '/api/workspaces/ws/workstream/checkout') return Promise.resolve(response(branchResult([branchPlan, oddPlan])));
			if (url === '/api/harness/status') return Promise.resolve(response(status({ enabled: false })));
			if (url === '/api/workspaces/ws/git/branches') return Promise.resolve(response({ workspaceId: 'ws', current: 'main', branches: ['main'] }));
			return Promise.resolve(response([]));
		}));
		renderBoard();
		await screen.findByText('Odd status');
		expect(screen.queryByText('On a feature branch')).not.toBeInTheDocument();
		expect(screen.getByLabelText('Plans shown: this checkout, 1')).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Select checkout branch' }));
		expect(screen.getByRole('menuitemradio', { name: /This checkout/ })).toHaveAttribute('aria-checked', 'true');
		fireEvent.click(screen.getByRole('menuitemradio', { name: /All branches.*2/ }));
		expect(screen.getByLabelText('Plans shown: all branches, 2')).toBeInTheDocument();
		const card = (await screen.findByText('On a feature branch')).closest('.plan-card') as HTMLElement;
		expect(window.localStorage.getItem('kodeStream.workstreamPlanScope')).toBe('all');
		expect(within(card).getByText('origin/feature/PM-7')).toBeInTheDocument();
		expect(card).not.toHaveClass('draggable');
		expect(within(card).queryByRole('button', { name: 'Move item status' })).not.toBeInTheDocument();
		const odd = screen.getByText('Odd status').closest('.plan-card') as HTMLElement;
		expect(within(column('draft')).getByText('Odd status')).toBeInTheDocument();
		expect(within(odd).getByRole('note')).toHaveTextContent('Unknown status “blocked”');
		expect(odd).toHaveClass('draggable');
	});
});

describe('WorkstreamPage board views', () => {
	class FakeResizeObserver { observe() {} disconnect() {} unobserve() {} }

	it('shows the cards as a Board or a List', async () => {
		stubBoard();
		renderBoard();
		await screen.findByTitle('Builder · claudecode · claude-opus-5-5');
		const layouts = screen.getByRole('group', { name: 'Board view' });
		expect(within(layouts).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Board', 'List']);
		expect(within(layouts).getByRole('button', { name: 'List' })).toHaveTextContent('');
		expect(layouts.closest('.saved-filter-bar')).not.toBeNull();
		expect(within(layouts).getByRole('button', { name: 'Board' })).toHaveAttribute('aria-pressed', 'true');
	});

	it('lists the plans no task holds in rows by status, and moves one from its row', async () => {
		vi.stubGlobal('ResizeObserver', FakeResizeObserver);
		const fetchMock = stubBoard();
		renderBoard();
		await screen.findByTitle('Builder · claudecode · claude-opus-5-5');
		fireEvent.click(within(screen.getByRole('group', { name: 'Board view' })).getByRole('button', { name: 'List' }));
		const group = await screen.findByRole('list', { name: 'In Progress' });
		expect(within(group).getAllByRole('listitem').map((row) => row.getAttribute('data-item-id')).filter(Boolean)).toEqual(['p2']);
		expect(document.querySelector('.workstream-board')).toBeNull();
		const quietRow = within(group).getAllByRole('listitem')[0];
		expect(within(quietRow).getByText('By hand')).toBeInTheDocument();
		fireEvent.click(within(quietRow).getByRole('button', { name: 'Move Quiet card' }));
		fireEvent.click(screen.getByRole('menuitemradio', { name: 'Review' }));
		await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url).includes('/api/items/p2') && init?.method && init.method !== 'GET')).toBe(true));
	});

	it('lists the tasks as the Task Queue, and nothing beside it', async () => {
		vi.stubGlobal('ResizeObserver', FakeResizeObserver);
		const fetchMock = stubBoard();
		renderBoard();
		await screen.findByTitle('Builder · claudecode · claude-opus-5-5');
		fireEvent.click(within(screen.getByRole('group', { name: 'Board view' })).getByRole('button', { name: 'List' }));
		const queue = await screen.findByRole('list', { name: 'Task Queue in order' });
		expect(within(queue).getAllByRole('listitem')).toHaveLength(3);
		expect(screen.queryByRole('complementary', { name: 'About the Task Queue' })).not.toBeInTheDocument();
		const foundRow = within(queue).getAllByRole('listitem').find((row) => row.textContent?.includes('Found by the Finder'))!;
		fireEvent.click(within(foundRow).getByRole('button', { name: 'Start' }));
		await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url) === `/api/harness/tasks/${found.id}/start` && init?.method === 'POST')).toBe(true));
	});
});

describe('WorkstreamPage runs a card with Headless', () => {
	it('offers Run headless on a card by hand and posts the ticket', async () => {
		const fetchMock = stubBoard();
		renderBoard();
		const quietCard = (await screen.findByText('Quiet card')).closest('.plan-card')!;
		fireEvent.click(within(quietCard as HTMLElement).getByRole('button', { name: 'Run headless' }));
		const dialog = await screen.findByRole('dialog', { name: 'Run PM-2 headless' });
		await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Run headless' })).toBeEnabled());
		fireEvent.click(within(dialog).getByRole('button', { name: 'Run headless' }));
		await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url) === '/api/harness/tasks' && init?.method === 'POST')).toBe(true));
		const body = JSON.parse(String(fetchMock.mock.calls.find(([url, init]) => String(url) === '/api/harness/tasks' && init?.method === 'POST')?.[1]?.body));
		expect(body).toMatchObject({ workspaceId: 'ws', key: 'PM-2', title: 'Quiet card', startNow: true, plan: { path: 'plans/platform/PM-2', commit: 'c0ffee1' } });
		expect(typeof body.idempotencyKey).toBe('string');
	});
});

describe('WorkstreamPage ticket cards', () => {
	it('opens a ticket card on its plan tab, and labels the stop with its status', async () => {
		stubBoard();
		renderBoard();
		const ticket = (await screen.findByText('Found by the Finder')).closest('.plan-card') as HTMLElement;
		expect(ticket).toHaveClass('ticket-card');
		expect(within(ticket).getByText('Task')).toBeInTheDocument();
		expect(within(ticket).getByTitle('Jira ticket. No plan yet: Headless writes it.')).toBeInTheDocument();
		const held = screen.getByText('Built by Headless').closest('.plan-card') as HTMLElement;
		expect(held).toHaveClass('plan-kind-card');
		expect(within(held).getByText('Plan')).toBeInTheDocument();
		expect(within(ticket).getByText('no plan yet')).toBeInTheDocument();
		expect(screen.getByText(/of 4 items/)).toBeInTheDocument();
		fireEvent.click(ticket);
		expect(await screen.findByRole('tab', { name: 'Ticket', selected: true })).toBeInTheDocument();
		expect(screen.getByRole('tab', { name: 'Plan' })).toBeInTheDocument();
	});

	it('asks the sources at once when Refresh is pressed, naming their kind', async () => {
		const fetchMock = stubBoard();
		renderBoard();
		await screen.findByText('Found by the Finder');
		const polls = () => fetchMock.mock.calls.filter(([url]) => String(url) === '/api/harness/scout/poll');
		fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
		expect(await screen.findByText('Jira checked: 4 found, 1 new')).toBeInTheDocument();
		expect(polls()).toHaveLength(1);
		expect(JSON.parse(String(polls()[0][1]?.body))).toEqual({ workspaceId: 'ws' });
	});

});

describe('sourceCheckSummary', () => {
	it('names each kind it polled, and a local folder is not Jira', () => {
		expect(sourceCheckSummary([{ kind: 'local', found: 2, added: 1 }])).toBe('Local folder checked: 2 found, 1 new');
		expect(sourceCheckSummary([{ kind: 'jira', found: 1, added: 0 }, { kind: 'local', found: 2, added: 1 }])).toBe('Jira, Local folder checked: 3 found, 1 new');
		expect(sourceCheckSummary([{ kind: 'github', found: 0, added: 0, lastError: 'bad token' }])).toBe('GitHub: bad token');
	});
});
