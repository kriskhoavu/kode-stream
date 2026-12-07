import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HarnessStatus, WorkspaceConfig } from '../../lib/types';
import { api } from '../../shared/api';
import { ConfigureWorkspaceDialog } from './ConfigureWorkspaceDialog';

vi.mock('../workspaces/WorkspaceOwnSettings', () => ({ WorkspaceOwnSettings: ({ workspace }: { workspace: WorkspaceConfig }) => <section aria-label={`Own settings for ${workspace.id}`} /> }));
vi.mock('../../shared/api', async (importOriginal) => {
	const original = await importOriginal<typeof import('../../shared/api')>();
	return { ...original, api: { ...original.api, sourceStructure: vi.fn(), updateWorkspace: vi.fn(), storageStatus: vi.fn(), syncStorage: vi.fn(), saveStorageOption: vi.fn() } };
});

const workspace: WorkspaceConfig = {
	id: 'ws', name: 'Sample', path: '/repo', baselineBranch: 'main', createdAt: '2026-10-01T00:00:00Z',
	sources: [{ path: 'plans', shownIn: ['workstream'] }, { path: 'wiki', shownIn: ['knowledge'], planBranches: [] }],
	jira: { deploymentType: 'cloud', baseUrl: 'https://jira.example.test', projectKey: 'PM', accountEmail: 'a@example.test', tokenEnvVar: 'JIRA_TOKEN' }
};

function renderDialog(props: Partial<Parameters<typeof ConfigureWorkspaceDialog>[0]> = {}) {
	const onSaved = vi.fn();
	render(<ConfigureWorkspaceDialog workspace={workspace} section="sources" initialDirectory="plans" onClose={() => undefined} onSaved={onSaved} {...props} />);
	return onSaved;
}

afterEach(() => vi.clearAllMocks());

describe('ConfigureWorkspaceDialog', () => {
	it('saves a source’s plan branches and keeps the rest of the workspace', async () => {
		vi.mocked(api.sourceStructure).mockRejectedValue(new Error('no structure here'));
		vi.mocked(api.updateWorkspace).mockImplementation(async () => workspace);
		const onSaved = renderDialog();
		const field = screen.getByRole('textbox', { name: /Plan branches/ });
		expect(field).toHaveValue('harness/*, feature/*');
		fireEvent.change(field, { target: { value: 'harness/*, release/*' } });
		fireEvent.click(screen.getByRole('button', { name: /Save plan branches/ }));
		await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Plan branches saved', false));
		expect(api.updateWorkspace).toHaveBeenCalledWith('ws', expect.objectContaining({
			name: 'Sample', path: '/repo', baselineBranch: 'main', jira: workspace.jira,
			sources: [{ path: 'plans', shownIn: ['workstream'], planBranches: ['harness/*', 'release/*'] }, { path: 'wiki', shownIn: ['knowledge'], planBranches: [] }]
		}));
	});

	it('reads the checkout only when the plan branches are empty', async () => {
		vi.mocked(api.sourceStructure).mockRejectedValue(new Error('no structure here'));
		vi.mocked(api.updateWorkspace).mockImplementation(async () => workspace);
		const onSaved = renderDialog();
		fireEvent.change(screen.getByRole('textbox', { name: /Plan branches/ }), { target: { value: ' ' } });
		fireEvent.click(screen.getByRole('button', { name: /Save plan branches/ }));
		await waitFor(() => expect(onSaved).toHaveBeenCalled());
		expect(vi.mocked(api.updateWorkspace).mock.calls[0][1].sources[0]).toEqual({ path: 'plans', shownIn: ['workstream'], planBranches: [] });
	});

	it('explains under a data directory that Headless needs SQLite and offers the copy', async () => {
		vi.mocked(api.storageStatus).mockResolvedValue({ storageOption: 'datadir', storageDriver: 'sqlite' } as Awaited<ReturnType<typeof api.storageStatus>>);
		vi.mocked(api.syncStorage).mockResolvedValue({} as Awaited<ReturnType<typeof api.syncStorage>>);
		vi.mocked(api.saveStorageOption).mockResolvedValue({ storageOption: 'database', restartRequired: true });
		vi.spyOn(window, 'confirm').mockReturnValue(true);
		renderDialog({ section: 'harness', harnessStatus: { mode: 'local', storageSupported: false, enabled: false } as HarnessStatus });
		expect(screen.getByText('Headless needs SQLite')).toBeInTheDocument();
		expect(screen.getByRole('region', { name: 'Own settings for ws' })).toBeInTheDocument();
		fireEvent.click(await screen.findByRole('button', { name: /Copy into SQLite/ }));
		await screen.findByText('Copied into SQLite. Restart Kode Stream to use Headless.');
		expect(api.syncStorage).toHaveBeenCalledWith('datadir_to_database');
		expect(api.saveStorageOption).toHaveBeenCalledWith('database');
	});

	it('keeps a hosted workspace’s declared sources read only', () => {
		renderDialog({ workspace: { ...workspace, accessMode: 'hosted' } });
		expect(screen.getByRole('note')).toHaveTextContent('declared in the server\'s workspaces file');
		expect(screen.getByText('Plan branches: harness/*, feature/*')).toBeInTheDocument();
		expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /Save/ })).not.toBeInTheDocument();
		expect(api.sourceStructure).not.toHaveBeenCalled();
	});
});
