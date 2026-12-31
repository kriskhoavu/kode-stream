import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceConfig } from '../../lib/types';
import { api } from '../../shared/api';
import { WorkspaceOwnSettings } from './WorkspaceOwnSettings';

vi.mock('../workstream/HarnessSettingsSection', () => ({ HarnessSettingsSection: ({ workspaceId }: { workspaceId?: string }) => <section aria-label={`Headless settings for ${workspaceId}`} /> }));
vi.mock('../../shared/api', async (importOriginal) => {
	const original = await importOriginal<typeof import('../../shared/api')>();
	return { ...original, api: { ...original.api, aiSettings: vi.fn(), aiCapabilities: vi.fn(), saveAISettings: vi.fn() } };
});

const workspace = { id: 'ws-1', name: 'Sandbox' } as WorkspaceConfig;

describe('WorkspaceOwnSettings', () => {
	afterEach(() => vi.clearAllMocks());

	it('starts a workspace with Claude, sets it its own provider, and shows its harness settings', async () => {
		vi.mocked(api.aiSettings).mockResolvedValue({
			defaultProvider: 'codex', defaultTerminal: 'terminal',
			providers: { claude: { enabled: true, executable: 'claude', args: [] }, codex: { enabled: true, executable: 'codex', args: [] } },
			terminals: {}, workspaceProviders: {}
		});
		vi.mocked(api.aiCapabilities).mockResolvedValue([]);
		vi.mocked(api.saveAISettings).mockImplementation(async (value) => value);
		render(<WorkspaceOwnSettings workspace={workspace} />);

		const provider = await screen.findByRole('combobox', { name: 'Provider here' });
		expect(provider).toHaveDisplayValue('claude');
		expect(screen.getByRole('region', { name: 'Headless settings for ws-1' })).toBeInTheDocument();
		fireEvent.change(provider, { target: { value: 'codex' } });
		fireEvent.click(screen.getByRole('button', { name: /Save provider/ }));
		await waitFor(() => expect(api.saveAISettings).toHaveBeenCalledWith(expect.objectContaining({ defaultProvider: 'codex', workspaceProviders: { 'ws-1': 'codex' } })));
	});

	it('holds the provider and the harness settings on one page, without tabs', async () => {
		vi.mocked(api.aiSettings).mockResolvedValue({ defaultProvider: 'claude', defaultTerminal: '', providers: { claude: { enabled: true, executable: 'claude', args: [] } }, terminals: {} });
		vi.mocked(api.aiCapabilities).mockResolvedValue([]);
		render(<WorkspaceOwnSettings workspace={workspace} />);
		expect(await screen.findByRole('combobox', { name: 'Provider here' })).toBeInTheDocument();
		expect(screen.getByRole('region', { name: 'Headless settings for ws-1' })).toBeInTheDocument();
		expect(screen.queryByRole('tab')).not.toBeInTheDocument();
	});
});
