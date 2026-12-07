import type { ReactNode } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { HarnessClient } from '../harness/harnessClient';
import type { ExplorerSource } from '../workstream-explorer/explorerSource';
import { PlanWorkspace } from './PlanWorkspace';
import type { AgentsFrame } from './PlanWorkspace';

const shown = vi.hoisted(() => ({ source: undefined as ExplorerSource | undefined }));
vi.mock('../../pages/WorkstreamExplorer', () => ({
	WorkstreamExplorer: ({ source, sourceNotice, leftPanelContent }: { source?: ExplorerSource; sourceNotice?: ReactNode; leftPanelContent?: ReactNode }) => {
		shown.source = source;
		return <div><div data-testid="notice">{sourceNotice}</div>{leftPanelContent}</div>;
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
