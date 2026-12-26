import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ItemWorkspacePage } from './ItemWorkspacePage';
import { modelPolicy, run, stage, status, task } from '../features/harness/testData';

vi.mock('./WorkstreamExplorer', () => ({
	WorkstreamExplorer: ({ embeddedHeaderContent, agentArea, rightPanel, source, sourceNotice }: { embeddedHeaderContent?: React.ReactNode; agentArea?: { content?: React.ReactNode }; rightPanel?: { content?: React.ReactNode }; source?: { key: string }; sourceNotice?: React.ReactNode }) => <div data-testid="embedded-explorer" data-source={source?.key ?? ''}>{embeddedHeaderContent}{sourceNotice}{agentArea?.content}{rightPanel?.content}</div>
}));

const workspaces = [{ id: 'ws-1', name: 'Workspace', path: '/repo', baselineBranch: 'main', sources: ['plans'], createdAt: '2026-07-10T00:00:00Z' }];
const working = task('PM-012', { workspaceId: 'ws-1', state: 'running', runId: 'run-1' });
const building = stage('run-1', 'implement', { state: 'running', round: 1, ordinal: 2, startedAt: '2026-11-04T08:10:00.000Z' });
const theRun = run('run-1', working.id, { workspaceId: 'ws-1', currentStageId: building.id, currentStage: building });

type Stub = { tasks?: unknown[]; runs?: unknown[]; enabled?: boolean; item?: Record<string, unknown> };

const planItem = { id: 'item-1', workspaceId: 'ws-1', workspaceName: 'Workspace', scope: 'platform', branch: 'main', identifier: 'PM-012', title: 'Drag cards', status: 'in_progress', tags: [], metadataSource: 'plan.yaml', itemPath: 'plans/platform/PM-012', counts: { files: 1 }, warnings: [] };

function stub({ tasks = [working], runs = [theRun], enabled = true, item = planItem }: Stub = {}) {
	vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
		const url = String(input);
		if (url === '/api/items/item-1') return Promise.resolve(response(item));
		if (url === '/api/items/item-1/files' || url.startsWith('/api/items/item-1/files?')) return Promise.resolve(response([{ id: 'readme', name: 'README.md', path: 'README.md', type: 'file', editable: true, kind: 'markdown' }]));
		if (url.startsWith('/api/items/item-1/files/readme')) return Promise.resolve(response({ id: 'readme', path: 'README.md', content: '# Drag cards', hash: 'hash', kind: 'markdown', sizeBytes: 12, editable: true, truncated: false }));
		if (url === '/api/items/item-1/diff') return Promise.resolve(response({ diff: '' }));
		if (url === '/api/workspaces/ws-1/git/status') return Promise.resolve(response({ workspaceId: 'ws-1', branch: 'main', ahead: 0, behind: 0, dirty: false, conflicted: false, changes: [] }));
		if (url === '/api/workspaces/ws-1/git/branches') return Promise.resolve(response({ workspaceId: 'ws-1', current: 'main', branches: ['main'] }));
		if (url === '/api/workspaces') return Promise.resolve(response(workspaces));
		if (url === '/api/harness/status') return Promise.resolve(response(status({ enabled })));
		if (url === '/api/harness/tasks') return Promise.resolve(response({ tasks }));
		if (url === '/api/harness/runs') return Promise.resolve(response({ runs }));
		if (url === '/api/harness/settings') return Promise.resolve(response({ revision: 1, enabled: true, autoStart: true, requireReview: true, askQuestions: true, slots: {}, paused: {}, sources: [], modelPolicy }));
		if (url === '/api/harness/approvals') return Promise.resolve(response({ approvals: [] }));
		if (url === '/api/harness/runs/run-1') return Promise.resolve(response({ run: theRun, task: working, stages: [building], agentRuns: [], approvals: [] }));
		if (url.startsWith('/api/ai/session-records')) return Promise.resolve(response([]));
		return Promise.resolve(response({}));
	}));
}

function response(payload: unknown) {
	return { ok: true, json: async () => payload };
}

afterEach(() => { vi.unstubAllGlobals(); });

const sideTabs = () => within(screen.getByRole('tablist', { name: 'Item side panel' }));
const sideTab = (name: string | RegExp) => sideTabs().getByRole('button', { name });
const sideTabNames = () => sideTabs().getAllByRole('button').map((tab) => tab.textContent?.trim().replace(/\s*\d+$/, ''));

describe('ItemWorkspacePage tabs', () => {
	it('opens a key whose run works on the Work Item panel\'s Agents tab, the run in the middle and the agent list in the panel', async () => {
		stub();
		const onViewChange = vi.fn();
		const onBack = vi.fn();
		render(<ItemWorkspacePage itemId="item-1" refreshKey={0} workspaces={workspaces} onBack={onBack} onViewChange={onViewChange} />);
		expect(await screen.findByRole('region', { name: 'Drag cards, agents' })).toBeInTheDocument();
		expect(sideTabNames()).toEqual(['Info', 'Jira', 'Quality', 'Agents']);
		expect(sideTab(/^Agents/)).toHaveClass('active');
		expect(sideTab(/^Agents/)).toHaveAccessibleName('Agents 1 working');
		expect(screen.queryByRole('tablist', { name: 'Item page' })).not.toBeInTheDocument();
		expect(await screen.findByRole('button', { name: /headless run/ })).toBeInTheDocument();
		expect(await screen.findByRole('list', { name: 'Steps of PM-012' })).toBeInTheDocument();
		expect(screen.queryByRole('tab', { name: 'Workbench' })).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Headless' })).toBeDisabled();
		expect(screen.getByTestId('embedded-explorer')).toBeInTheDocument();
		expect(within(screen.getByRole('tablist', { name: 'Item detail view mode' })).getAllByRole('button').map((button) => button.textContent)).toEqual(['Plan', 'Explorer', 'Git']);
		expect(screen.queryByRole('tablist', { name: 'Task panel' })).not.toBeInTheDocument();
		fireEvent.click(sideTab('Info'));
		expect(onViewChange).toHaveBeenCalledWith('plan');
		fireEvent.click(screen.getByRole('button', { name: 'Back to the board' }));
		expect(onBack).toHaveBeenCalled();
	});

	it('draws no agent until Agents is chosen, then keeps it while another tab is open', async () => {
		stub();
		const props = { itemId: 'item-1', refreshKey: 0, workspaces, onBack: vi.fn(), onViewChange: vi.fn() };
		const { rerender } = render(<ItemWorkspacePage {...props} view="plan" />);
		await screen.findByTestId('embedded-explorer');
		expect(sideTab('Info')).toHaveClass('active');
		expect(sideTab(/^Agents/)).not.toHaveClass('active');
		expect(screen.queryByRole('group', { name: 'New agent' })).not.toBeInTheDocument();
		expect(screen.queryByRole('list', { name: 'Steps of PM-012' })).not.toBeInTheDocument();
		const explorer = screen.getByTestId('embedded-explorer');
		rerender(<ItemWorkspacePage {...props} view="agents" />);
		expect(await screen.findByRole('list', { name: 'Steps of PM-012' })).toBeInTheDocument();
		expect(screen.getByRole('group', { name: 'New agent' })).toBeInTheDocument();
		rerender(<ItemWorkspacePage {...props} view="plan" />);
		expect(sideTab('Info')).toHaveClass('active');
		expect(screen.queryByRole('group', { name: 'New agent' })).not.toBeInTheDocument();
		// The panels are the same ones, and the agent stays drawn behind the file.
		expect(screen.getByTestId('embedded-explorer')).toBe(explorer);
		expect(screen.getByRole('list', { name: 'Steps of PM-012' })).toBeInTheDocument();
	});

	it('opens a plan with no run on Info, and its Agents tab hands the plan to Headless', async () => {
		stub({ tasks: [], runs: [] });
		const onViewChange = vi.fn();
		const { rerender } = render(<ItemWorkspacePage itemId="item-1" refreshKey={0} workspaces={workspaces} onBack={vi.fn()} onViewChange={onViewChange} />);
		expect(await screen.findByTestId('embedded-explorer')).toBeInTheDocument();
		await waitFor(() => expect(sideTab('Info')).toHaveClass('active'));
		fireEvent.click(sideTab(/^Agents/));
		expect(onViewChange).toHaveBeenCalledWith('agents');
		rerender(<ItemWorkspacePage itemId="item-1" view="agents" refreshKey={0} workspaces={workspaces} onBack={vi.fn()} onViewChange={onViewChange} />);
		expect(await screen.findByText('No agent has worked on this yet. Start one with New agent.')).toBeInTheDocument();
		const modes = within(screen.getByRole('group', { name: 'New agent' }));
		expect(modes.getByRole('button', { name: 'Open AI session' })).toHaveTextContent('InteractiveYou steer it');
		expect(await modes.findByRole('button', { name: 'Headless' })).toHaveTextContent('HeadlessIt works alone');
		fireEvent.click(modes.getByRole('button', { name: 'Headless' }));
		expect(await screen.findByRole('dialog', { name: 'Run PM-012 headless' })).toBeInTheDocument();
	});

	it('opens the run dialog before it starts a key\'s queued task', async () => {
		const queued = task('PM-012', { workspaceId: 'ws-1', state: 'ranked' });
		stub({ tasks: [queued], runs: [] });
		render(<ItemWorkspacePage itemId="item-1" view="agents" refreshKey={0} workspaces={workspaces} onBack={vi.fn()} onViewChange={vi.fn()} />);
		const modes = within(await screen.findByRole('group', { name: 'New agent' }));
		await waitFor(() => expect(modes.getByRole('button', { name: 'Headless' })).toBeEnabled());
		fireEvent.click(modes.getByRole('button', { name: 'Headless' }));
		const dialog = await screen.findByRole('dialog', { name: 'Run PM-012 headless' });
		expect(within(dialog).queryByRole('radio', { name: /Queue it/ })).not.toBeInTheDocument();
		const calls = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map(([url]) => String(url));
		expect(calls.filter((url) => url.includes('/start'))).toEqual([]);
	});

	it('reads a plan on another person\'s branch, read only, and starts no agent on it', async () => {
		stub({ tasks: [], runs: [], item: { ...planItem, branch: 'origin/feature/PM-012', sourceMode: 'snapshot', editable: false, commit: 'abc123' } });
		const { rerender } = render(<ItemWorkspacePage itemId="item-1" refreshKey={0} workspaces={workspaces} onBack={vi.fn()} onViewChange={vi.fn()} />);
		// The plan page's own panels read the plan's folder at its commit, and stay on Plan.
		expect(await screen.findByText('origin/feature/PM-012 · read only')).toBeInTheDocument();
		expect(screen.getByText('Plan on origin/feature/PM-012')).toBeInTheDocument();
		expect(screen.getByTestId('embedded-explorer')).toHaveAttribute('data-source', 'snapshot:item-1:abc123');
		const modes = within(screen.getByRole('tablist', { name: 'Item detail view mode' }));
		expect(modes.getByRole('button', { name: 'Plan' })).toHaveAttribute('aria-selected', 'true');
		expect(modes.getByRole('button', { name: 'Explorer' })).toBeDisabled();
		expect(modes.getByRole('button', { name: 'Git' })).toBeDisabled();
		expect(sideTabNames()).toEqual(['Info', 'Agents']);
		const calls = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map(([url]) => String(url));
		expect(calls).not.toContain('/api/items/item-1/files');
		expect(calls).not.toContain('/api/items/item-1/diff');
		rerender(<ItemWorkspacePage itemId="item-1" view="agents" refreshKey={0} workspaces={workspaces} onBack={vi.fn()} onViewChange={vi.fn()} />);
		expect(await screen.findByRole('button', { name: 'Headless' })).toBeDisabled();
		expect(screen.getByText('This plan is on another branch. Switch the checkout to it to start an agent.')).toBeInTheDocument();
	});

	it('keeps the tabs over the agent list on a page without the plan panels', async () => {
		stub({ tasks: [], runs: [] });
		const onViewChange = vi.fn();
		const elsewhere = [{ ...workspaces[0], id: 'ws-2' }];
		const { rerender } = render(<ItemWorkspacePage itemId="item-1" refreshKey={0} workspaces={elsewhere} onBack={vi.fn()} onViewChange={onViewChange} />);
		await waitFor(() => expect(sideTab('Info')).toHaveClass('active'));
		expect(screen.queryByTestId('embedded-explorer')).not.toBeInTheDocument();
		fireEvent.click(sideTab(/^Agents/));
		expect(onViewChange).toHaveBeenLastCalledWith('agents');
		rerender(<ItemWorkspacePage itemId="item-1" view="agents" refreshKey={0} workspaces={elsewhere} onBack={vi.fn()} onViewChange={onViewChange} />);
		expect(await screen.findByRole('group', { name: 'New agent' })).toBeInTheDocument();
		expect(sideTab(/^Agents/)).toHaveClass('active');
		fireEvent.click(sideTab('Quality'));
		expect(onViewChange).toHaveBeenLastCalledWith('plan');
	});

	it('opens a ticket with a run and no plan on its Agents tab, and its other tabs have the plan page panels with the ticket', async () => {
		stub();
		const onViewChange = vi.fn();
		const { rerender } = render(<ItemWorkspacePage itemId={`harness:${working.id}`} refreshKey={0} workspaces={workspaces} onBack={vi.fn()} onViewChange={onViewChange} />);
		expect(await screen.findByRole('region', { name: /, agents$/ })).toBeInTheDocument();
		expect(sideTab(/^Agents/)).toHaveClass('active');
		expect(screen.getByRole('button', { name: 'Interactive' })).toBeDisabled();
		rerender(<ItemWorkspacePage itemId={`harness:${working.id}`} view="plan" refreshKey={0} workspaces={workspaces} onBack={vi.fn()} onViewChange={onViewChange} />);
		const modes = await screen.findByRole('tablist', { name: 'Item detail view mode' });
		expect(within(modes).getAllByRole('button').map((button) => button.textContent)).toEqual(['Plan', 'Explorer', 'Git']);
		expect(sideTabNames()).toEqual(['Info', 'Jira', 'Quality', 'Agents']);
		expect(sideTab('Jira')).toHaveClass('active');
		expect(screen.getByRole('region', { name: 'PM-012, task' })).toBeInTheDocument();
		fireEvent.click(sideTab(/^Agents/));
		expect(onViewChange).toHaveBeenCalledWith('agents');
	});
});
