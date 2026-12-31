import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/Toasts';
import { HarnessSettings } from './HarnessSettings';
import { createFixtureClient } from './fixture';

afterEach(cleanup);

async function setup(workspaceId?: string) {
	const client = createFixtureClient({ tickMs: 0, arrivalMs: 0 });
	const status = await client.status();
	const onPause = vi.fn().mockResolvedValue(undefined);
	const onResume = vi.fn().mockResolvedValue(undefined);
	const onSaved = vi.fn();
	render(<ToastProvider><HarnessSettings client={client} status={status} workspaceId={workspaceId} onPause={onPause} onResume={onResume} onSaved={onSaved} /></ToastProvider>);
	await screen.findByRole('heading', { name: workspaceId ? 'Who does what here' : 'Headless' });
	return { client, onPause, onResume, onSaved };
}

const notifications = () => screen.getByRole('region', { name: 'Notifications' });

describe('HarnessSettings', () => {
	it('shows a workspace who does what in plain words, starting from the defaults, with an easy and a hard model for the Builder', async () => {
		await setup('airship');
		expect(screen.getByRole('combobox', { name: 'Planner tool for “Writes the plan”' })).toHaveDisplayValue('Claude');
		expect(screen.getAllByRole('option', { name: 'Codex (not installed)' })[0]).toBeDisabled();
		expect(screen.getByRole('combobox', { name: /^Easy/ })).toHaveValue('claude-sonnet-5-5');
		expect(screen.getByRole('combobox', { name: /^Hard/ })).toHaveValue('claude-opus-5-5');
		expect(screen.getByRole('combobox', { name: /^Hard/ })).toHaveAccessibleDescription(/rates hard/);
		expect(screen.getByText('No model.')).toBeInTheDocument();
		expect(screen.getByText(/Cannot limit which tools an agent may use/)).toBeInTheDocument();
		expect(screen.queryByText(/worktree|SSE/i)).not.toBeInTheDocument();
	});

	it('lists every profile with its state and offers a role the available profiles of its tool', async () => {
		const { client } = await setup('airship');
		const choice = screen.getByRole('combobox', { name: 'Planner profile for “Writes the plan”' });
		expect(choice).toHaveDisplayValue('Its one profile');
		expect(within(choice).getByRole('option', { name: 'claude-api' })).toBeEnabled();
		expect(within(choice).getByRole('option', { name: 'claude-subscription (not configured)' })).toBeDisabled();
		expect(within(choice).queryByRole('option', { name: /codex-api/ })).toBeNull();
		fireEvent.change(choice, { target: { value: 'claude-api' } });
		fireEvent.click(screen.getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(notifications()).toHaveTextContent('Headless settings saved.'));
		expect((await client.settings()).workspaces.find((workspace) => workspace.workspaceId === 'airship')?.models.planner?.profile).toBe('claude-api');
		cleanup();
		await setup();
		expect(screen.getByRole('heading', { name: 'How each tool reaches its model' })).toBeInTheDocument();
		expect(screen.getByText('claude-subscription')).toBeInTheDocument();
		expect(screen.getAllByText('not configured').length).toBe(2);
		expect(screen.getByText('token (missing)')).toBeInTheDocument();
		expect(screen.getByText('Subscription estimate')).toBeInTheDocument();
	});

	it('saves a changed model as the workspace\'s own, whole, and leaves the defaults alone', async () => {
		const { client, onSaved } = await setup('airship');
		expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
		fireEvent.change(screen.getByRole('combobox', { name: /^Hard/ }), { target: { value: 'opus' } });
		fireEvent.click(screen.getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(notifications()).toHaveTextContent('Headless settings saved.'));
		expect(onSaved).toHaveBeenCalled();
		const saved = await client.settings();
		expect(saved.workspaces.find((workspace) => workspace.workspaceId === 'airship')?.models.coder).toEqual({ engine: 'claudecode', profile: '', model: 'claude-sonnet-5-5', highDifficultyModel: 'opus', maxTurns: saved.modelPolicy.coder.maxTurns });
		expect(saved.modelPolicy.coder.hardModel).toBe('claude-opus-5-5');
	});

	it('asks before pausing a role with work in flight, and resumes without asking', async () => {
		const { onPause, onResume } = await setup();
		const builder = screen.getByText('Builder', { selector: 'strong' }).closest('.hx-role-row') as HTMLElement;
		fireEvent.click(within(builder).getByRole('switch'));
		const dialog = screen.getByRole('dialog', { name: 'Pause the Builder?' });
		expect(dialog).toHaveTextContent('1 task is with the Builder now.');
		fireEvent.click(within(dialog).getByRole('button', { name: 'Pause' }));
		expect(onPause).toHaveBeenCalledWith('coder');

		const finder = screen.getByText('Finder', { selector: 'strong' }).closest('.hx-role-row') as HTMLElement;
		fireEvent.click(within(finder).getByRole('switch'));
		expect(onPause).toHaveBeenCalledWith('scout');
		expect(onResume).not.toHaveBeenCalled();
	});

	it('shows only the defaults, with no sources, when no workspace is picked', async () => {
		await setup();
		expect(screen.queryByRole('switch', { name: /Find tasks in/ })).not.toBeInTheDocument();
		expect(screen.queryByRole('heading', { name: /Who does what/ })).not.toBeInTheDocument();
		expect(screen.getByRole('switch', { name: /Let an agent stop and ask you/ })).toBeChecked();
	});

	it('gives a workspace its own choices over the defaults, and its own models', async () => {
		const { client } = await setup('airship');
		const ask = screen.getByRole('radiogroup', { name: 'Let an agent stop and ask you' });
		expect(within(ask).getByRole('radio', { name: 'On' })).toBeChecked();
		fireEvent.click(within(ask).getByRole('radio', { name: 'Off' }));
		expect(within(ask).getByRole('radio', { name: 'Off' })).toBeChecked();
		expect(screen.getByRole('textbox', { name: 'Test command' })).toHaveValue('npm test');
		fireEvent.change(screen.getByRole('textbox', { name: 'Test command' }), { target: { value: 'go test ./...' } });
		const runs = screen.getByRole('combobox', { name: 'Runs at once' });
		expect(runs).toHaveValue('3');
		expect(within(runs).getAllByRole('option').map((option) => option.textContent)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
		fireEvent.change(runs, { target: { value: '5' } });
		const easy = screen.getByRole('combobox', { name: /^Easy/ });
		expect(easy).toHaveValue('claude-sonnet-5-5');
		fireEvent.change(easy, { target: { value: 'haiku' } });
		expect(screen.getByRole('textbox', { name: 'Skill for “Writes the plan”' })).toHaveValue('feature-planning');
		// One table holds a role's model and its skill, and the Builder has one row.
		expect(screen.getAllByRole('table')).toHaveLength(1);
		expect(screen.getAllByText('Builder')).toHaveLength(1);
		fireEvent.change(screen.getByRole('textbox', { name: 'Skill for “Writes and fixes the code”' }), { target: { value: 'feature-planning' } });
		fireEvent.click(screen.getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(notifications()).toHaveTextContent('Headless settings saved.'));
		const saved = await client.settings();
		const own = saved.workspaces.find((workspace) => workspace.workspaceId === 'airship');
		expect(saved.askQuestions).toBe(true);
		expect(own).toMatchObject({ askQuestions: false, maxConcurrentRuns: 5, verificationCommands: ['go test ./...'], models: { coder: { model: 'haiku' } }, procedure: { coder: { skill: 'feature-planning' } } });
	});
});
