import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/Toasts';
import { HarnessSettings } from './HarnessSettings';
import { createFixtureClient } from './fixture';

afterEach(cleanup);

async function setup(workspaceId?: string, part?: 'workspace' | 'sources') {
	const client = createFixtureClient({ tickMs: 0, arrivalMs: 0 });
	const status = await client.status();
	const onPause = vi.fn().mockResolvedValue(undefined);
	const onResume = vi.fn().mockResolvedValue(undefined);
	const onSaved = vi.fn();
	render(<ToastProvider><HarnessSettings client={client} status={status} workspaceId={workspaceId} part={part} onPause={onPause} onResume={onResume} onSaved={onSaved} /></ToastProvider>);
	await screen.findByRole('heading', { name: !workspaceId ? 'Headless' : part === 'sources' ? 'Where work comes from' : 'Who does what here' });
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

	it('keeps the source query folded under Advanced', async () => {
		await setup('airship', 'sources');
		const advanced = screen.getAllByText('Advanced')[0].closest('details') as HTMLDetailsElement;
		expect(advanced.open).toBe(false);
		expect(screen.getByText('Looked 12 min ago · 3 new')).toBeInTheDocument();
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

	it('adds a Jira source for a workspace with its project as the first query, and saves it', async () => {
		const { client } = await setup('airship-docs', 'sources');
		const form = await screen.findByRole('form', { name: 'Add a source' });
		fireEvent.change(within(form).getByRole('combobox', { name: 'Look in' }), { target: { value: 'jira' } });
		fireEvent.click(within(form).getByRole('button', { name: 'Add source' }));
		expect(screen.getByRole('status')).toHaveTextContent('Added. Save to let the Finder look there.');
		expect(screen.getByDisplayValue('project = DOC AND sprint in openSprints() AND statusCategory != Done ORDER BY updated DESC')).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(notifications()).toHaveTextContent('Headless settings saved.'));
		const sources = (await client.settings()).sources;
		expect(sources).toHaveLength(4);
		expect(sources[3]).toMatchObject({ workspaceId: 'airship-docs', kind: 'jira', enabled: true });
	});

	it('leaves ready Jira tickets to a person by default, and starts them with the statuses a workspace names once turned on', async () => {
		const { client } = await setup('airship-docs', 'sources');
		const form = await screen.findByRole('form', { name: 'Add a source' });
		fireEvent.change(within(form).getByRole('combobox', { name: 'Look in' }), { target: { value: 'jira' } });
		fireEvent.click(within(form).getByRole('button', { name: 'Add source' }));
		const ready = screen.getByRole('switch', { name: 'Start ready tickets on their own' });
		expect(ready).not.toBeChecked();
		const statuses = screen.getByRole('textbox', { name: 'Ready statuses (comma separated)' });
		expect(statuses).toBeDisabled();
		fireEvent.click(ready);
		expect(statuses).toHaveAttribute('placeholder', 'READY');
		fireEvent.change(statuses, { target: { value: 'Ready, Ready for dev,' } });
		expect(statuses).toHaveValue('Ready, Ready for dev,');
		fireEvent.click(screen.getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(notifications()).toHaveTextContent('Headless settings saved.'));
		expect((await client.settings()).sources[3]).toMatchObject({ kind: 'jira', checkReady: true, readyStatuses: ['Ready', 'Ready for dev'] });
		fireEvent.click(ready);
		expect(statuses).toBeDisabled();
	});

	it('refuses a second source of the same kind for one workspace, and offers Jira, GitHub and a local folder', async () => {
		await setup('airship', 'sources');
		const form = await screen.findByRole('form', { name: 'Add a source' });
		expect(within(form).getAllByRole('option').map((option) => option.textContent)).toEqual(['Jira', 'GitHub', 'Local folder']);
		expect(within(form).getByRole('button', { name: 'Add source' })).toBeDisabled();
		expect(form).toHaveTextContent('Jira is already set for this workspace.');
	});

	it('adds a second local folder under its own name, and asks for a name another folder does not hold', async () => {
		const { client } = await setup('airship-docs', 'sources');
		const form = await screen.findByRole('form', { name: 'Add a source' });
		fireEvent.change(within(form).getByRole('combobox', { name: 'Look in' }), { target: { value: 'local' } });
		fireEvent.click(within(form).getByRole('button', { name: 'Add source' }));
		expect(within(form).getByRole('button', { name: 'Add source' })).toBeEnabled();
		fireEvent.click(within(form).getByRole('button', { name: 'Add source' }));
		const names = screen.getAllByRole('textbox', { name: 'Name (starts each task key, empty for at most one folder)' });
		expect(names.map((input) => (input as HTMLInputElement).value)).toEqual(['', 'tasks2']);
		fireEvent.change(names[1], { target: { value: '' } });
		expect(screen.getByRole('alert')).toHaveTextContent('Another folder has no name. Name this one.');
		fireEvent.change(names[1], { target: { value: 'ops' } });
		fireEvent.change(screen.getAllByRole('textbox', { name: 'Task folder (inside the workspace, or a full path)' })[1], { target: { value: 'ops/tasks' } });
		fireEvent.click(screen.getByRole('button', { name: 'Save' }));
		await waitFor(() => expect(notifications()).toHaveTextContent('Headless settings saved.'));
		expect((await client.settings()).sources.filter((source) => source.kind === 'local' && source.workspaceId === 'airship-docs')).toMatchObject([{ query: '.harness/tasks' }, { name: 'ops', query: 'ops/tasks' }]);
	});

	it('clears a workspace queue after a confirmation and says how many tasks went', async () => {
		const { client, onSaved } = await setup('airship', 'sources');
		const before = (await client.tasks()).filter((task) => task.workspaceId === 'airship' && (task.state === 'ranked' || task.state === 'discovered' || task.state === 'stale' || task.state === 'dismissed')).length;
		expect(before).toBeGreaterThan(0);
		fireEvent.click(screen.getAllByRole('button', { name: 'Clear the Task Queue for Airship' })[0]);
		const dialog = await screen.findByRole('dialog');
		expect(within(dialog).getByText(/Work that is running, waiting on you or done stays/)).toBeInTheDocument();
		fireEvent.click(within(dialog).getByRole('button', { name: 'Clear the Task Queue' }));
		await waitFor(() => expect(notifications()).toHaveTextContent(`Cleared ${before} tasks from the Task Queue`));
		expect(onSaved).toHaveBeenCalled();
		const after = await client.tasks();
		expect(after.filter((task) => task.workspaceId === 'airship' && task.state === 'ranked')).toHaveLength(0);
		expect(after.some((task) => task.workspaceId === 'airship' && task.state === 'running')).toBe(true);
	});

	it('shows only the defaults, with no sources, when no workspace is picked', async () => {
		await setup();
		expect(screen.queryByRole('heading', { name: 'Where work comes from' })).not.toBeInTheDocument();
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
		expect(own).toMatchObject({ askQuestions: false, verificationCommands: ['go test ./...'], models: { coder: { model: 'haiku' } }, procedure: { coder: { skill: 'feature-planning' } } });
	});

	it('removes a source and names workspaces by their name', async () => {
		await setup('airship-client', 'sources');
		expect(screen.getByText('· Airship client')).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Remove Bitbucket for Airship client' }));
		expect(screen.queryByText('· Airship client')).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
	});
});
