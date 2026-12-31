import type { ReactNode } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { HarnessClient } from '../harness/harnessClient';
import type { ExplorerSource } from '../workstream-explorer/explorerSource';
import { PlanWorkspace } from './PlanWorkspace';
import type { AgentsFrame } from './PlanWorkspace';

const shown = vi.hoisted(() => ({ source: undefined as ExplorerSource | undefined }));
vi.mock('../../pages/WorkstreamExplorer', () => ({
	WorkstreamExplorer: ({ source, sourceNotice, leftPanelContent, agentArea, rightPanel }: { source?: ExplorerSource; sourceNotice?: ReactNode; leftPanelContent?: ReactNode; agentArea?: { content: ReactNode; active: boolean }; rightPanel?: { content: ReactNode; collapsedContent?: ReactNode; collapsed?: boolean } }) => {
		shown.source = source;
		return <div>
			<div data-testid="notice">{sourceNotice}</div>
			<div className="explorer-tree-panel">
				<button type="button" data-panel-control aria-label="Collapse files panel" />
				<button type="button" data-panel-control aria-label="Resize workspace tree" />
				<button type="button" role="treeitem">plan.md</button>
				{leftPanelContent}
			</div>
			{agentArea && <div data-testid="middle" hidden={!agentArea.active}>{agentArea.content}</div>}
			<div data-testid="side">{rightPanel?.collapsed ? rightPanel.collapsedContent : rightPanel?.content}</div>
		</div>;
	}
}));

const workspace = { id: 'ws', name: 'Workspace', path: '/repo', baselineBranch: 'main', sources: [], createdAt: '' };

function frame(availability: 'available' | 'unavailable'): AgentsFrame {
	const client = {
		runChanges: vi.fn().mockResolvedValue({ sessionId: 'run-1', launchCommit: '', headCommit: '', headMoved: 0, files: [{ path: 'src/a.go', status: 'M', additions: 2, deletions: 1 }], additions: 2, deletions: 1, truncated: false, availability }),
		runTree: vi.fn(), runFile: vi.fn(), runFileDiff: vi.fn()
	} as unknown as HarnessClient;
	return { center: <p>agent</p>, centerActive: true, side: <p>list</p>, sideTitle: 'Agents', onExplorerNavigate: vi.fn(), run: { client, runId: 'run-1', branch: 'harness/PM-1-abc', version: '1' } };
}

const page = (agents: AgentsFrame, mode: 'plan' | 'git' = 'plan') => <PlanWorkspace workspace={workspace} onLocationChange={vi.fn()} mode={mode} onModeChange={vi.fn()} gitPanel={<p>Your checkout's Git</p>} collapsed={false} onToggleCollapsed={vi.fn()} agents={agents} />;

describe('PlanWorkspace', () => {
	it('reads a headless agent run copy in Plan, Explorer and Git', async () => {
		render(page(frame('available'), 'git'));
		expect(await screen.findByText('a.go')).toBeInTheDocument();
		expect(screen.queryByText("Your checkout's Git")).not.toBeInTheDocument();
		expect(shown.source?.key).toBe('run:run-1');
		expect(screen.getByTestId('notice')).toHaveTextContent('harness/PM-1-abc · read only');
	});

	it('shows the checkout once the run copy and branch are gone', async () => {
		render(page(frame('unavailable'), 'git'));
		await waitFor(() => expect(screen.getByTestId('notice')).toHaveTextContent('harness/PM-1-abc is gone. This is your checkout.'));
		expect(shown.source).toBeUndefined();
		expect(screen.getByText("Your checkout's Git")).toBeInTheDocument();
	});

	it('puts the agent in the middle and the agent list in the panel on the Agents tab, and the file and the tab\'s content on another', () => {
		const onTab = vi.fn();
		const onShowAgent = vi.fn();
		const agents = { center: <p>agent</p>, centerActive: true, side: <p>list</p>, sideTitle: 'Agents', onExplorerNavigate: vi.fn(), onShowAgent, run: frame('available').run };
		const tabbed = (tab: 'info' | 'agents', collapsed = false, onToggle = vi.fn()) => <PlanWorkspace workspace={workspace} onLocationChange={vi.fn()} mode="plan" treeRootPath="plans/PM-1" onModeChange={vi.fn()} gitPanel={null} workItemTab={tab} onWorkItemTabChange={onTab} agentsTab={{ live: 2 }} info={<p>facts</p>} ticket={<p>ticket</p>} quality={<p>checks</p>} collapsed={collapsed} onToggleCollapsed={onToggle} agents={agents} />;
		const { rerender } = render(tabbed('agents'));
		const side = within(screen.getByTestId('side'));
		expect(side.getAllByRole('button').map((tab) => tab.textContent?.trim())).toEqual(['Info', 'Jira', 'Quality', 'Agents 2']);
		expect(side.getByRole('button', { name: 'Agents 2 working' })).toHaveClass('active');
		expect(side.getByText('list')).toBeInTheDocument();
		expect(screen.getByTestId('middle')).toBeVisible();
		expect(shown.source?.key).toBe('run:run-1');
		// Agents again gives the middle back to the agent after a file took it.
		fireEvent.click(side.getByRole('button', { name: 'Agents 2 working' }));
		expect(onShowAgent).toHaveBeenCalled();
		fireEvent.click(side.getByRole('button', { name: 'Info' }));
		expect(onTab).toHaveBeenLastCalledWith('info');

		rerender(tabbed('info'));
		expect(side.getByRole('button', { name: 'Info' })).toHaveClass('active');
		expect(side.getByText('facts')).toBeInTheDocument();
		expect(side.queryByText('list')).not.toBeInTheDocument();
		// The agent stays drawn, hidden, and the panels read the checkout again.
		expect(screen.getByTestId('middle')).not.toBeVisible();
		expect(screen.getByText('agent')).toBeInTheDocument();
		expect(shown.source).toBeUndefined();

		// Folded, the panel is one icon per tab, and an icon opens the panel on its tab.
		const onToggle = vi.fn();
		rerender(tabbed('info', true, onToggle));
		const rail = within(screen.getByRole('group', { name: 'Work Item tabs' }));
		expect(rail.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Open Info', 'Open Jira', 'Open Quality', 'Open Agents, 2 working']);
		fireEvent.click(rail.getByRole('button', { name: 'Open Agents, 2 working' }));
		expect(onTab).toHaveBeenLastCalledWith('agents');
		expect(onToggle).toHaveBeenCalled();
	});

	it('keeps the agent in the middle when the files panel folds or resizes, and hands the middle to a file a person opens', () => {
		const agents = { center: <p>agent</p>, centerActive: true, side: <p>list</p>, sideTitle: 'Agents', onExplorerNavigate: vi.fn() };
		render(<PlanWorkspace workspace={workspace} onLocationChange={vi.fn()} mode="plan" treeRootPath="plans/PM-1" onModeChange={vi.fn()} gitPanel={null} collapsed={false} onToggleCollapsed={vi.fn()} agents={agents} />);
		fireEvent.click(screen.getByRole('button', { name: 'Collapse files panel' }));
		fireEvent.click(screen.getByRole('button', { name: 'Resize workspace tree' }));
		expect(agents.onExplorerNavigate).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole('treeitem', { name: 'plan.md' }));
		expect(agents.onExplorerNavigate).toHaveBeenCalledTimes(1);
	});

	it('leaves the Plan view empty for an agent without a plan, and Explorer shows the workspace', () => {
		const agents = { center: <p>agent</p>, centerActive: true, side: <p>list</p>, sideTitle: 'Agents', onExplorerNavigate: vi.fn() };
		const { rerender } = render(page(agents));
		expect(screen.getByText(/This agent has no plan\./)).toBeInTheDocument();
		rerender(<PlanWorkspace workspace={workspace} onLocationChange={vi.fn()} mode="plan" treeRootPath="plans/PM-1" onModeChange={vi.fn()} gitPanel={null} collapsed={false} onToggleCollapsed={vi.fn()} agents={agents} />);
		expect(screen.queryByText(/has no plan/)).not.toBeInTheDocument();
		rerender(<PlanWorkspace workspace={workspace} onLocationChange={vi.fn()} mode="workspace" onModeChange={vi.fn()} gitPanel={null} collapsed={false} onToggleCollapsed={vi.fn()} agents={agents} />);
		expect(screen.queryByText(/has no plan/)).not.toBeInTheDocument();
	});
});
