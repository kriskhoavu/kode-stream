import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/Toasts';
import type { HarnessSettings, HarnessSourceSettings, WorkspaceConfig } from '../../lib/types';
import { ApiError, api } from '../../shared/api';
import { createFixtureClient } from '../harness/fixture';
import type { HarnessClient } from '../harness/harnessClient';
import { IntegrationsTab } from './IntegrationsTab';

const harness = vi.hoisted(() => ({ current: { client: {} as unknown, refresh: () => Promise.resolve() } }));
vi.mock('../workstream/useBoardHarness', () => ({ useBoardHarness: () => harness.current }));

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

const workspace = (id: string, name: string, projectKey?: string): WorkspaceConfig => ({
	id, name, path: `/repos/${id}`, baselineBranch: 'main', sources: ['plans'], createdAt: '',
	jira: projectKey ? { deploymentType: 'cloud', baseUrl: 'https://example.atlassian.net', projectKey, accountEmail: 'a@example.com', tokenEnvVar: 'JIRA_TOKEN' } : undefined
});
const onPremises: WorkspaceConfig = { ...workspace('airship-docs', 'Airship docs'), jira: { deploymentType: 'server', baseUrl: 'https://jira.example.test', projectKey: 'DOC', tokenEnvVar: 'JIRA_TOKEN' } };
const workspaces = { airship: workspace('airship', 'Airship', 'PM'), docs: workspace('airship-docs', 'Airship docs'), client: workspace('airship-client', 'Airship client'), onPremises };

async function setup(which: keyof typeof workspaces, prepare?: (client: HarnessClient) => void) {
	const client = createFixtureClient({ tickMs: 0, arrivalMs: 0 });
	prepare?.(client);
	const refresh = vi.fn().mockResolvedValue(undefined);
	harness.current = { client, refresh };
	const calls: string[] = [];
	const update = vi.spyOn(api, 'updateWorkspace').mockImplementation(async (_id, input) => { calls.push('workspace'); return { ...workspaces[which], ...input } as WorkspaceConfig; });
	const runtime = vi.spyOn(api, 'saveWorkspaceRuntime').mockImplementation(async (_id, input) => { calls.push('runtime'); return input; });
	vi.spyOn(api, 'knowledgeWikis').mockResolvedValue([]);
	const saveSettings = client.saveSettings;
	client.saveSettings = (settings) => { calls.push('headless'); return saveSettings(settings); };
	const onDirtyChange = vi.fn();
	const onWorkspaceSaved = vi.fn();
	const onSavingChange = vi.fn();
	render(<ToastProvider><IntegrationsTab workspace={workspaces[which]} onWorkspaceSaved={onWorkspaceSaved} onDirtyChange={onDirtyChange} onSavingChange={onSavingChange} /></ToastProvider>);
	await screen.findByRole('heading', { name: 'Systems' });
	return { client, refresh, calls, update, runtime, onDirtyChange, onWorkspaceSaved, onSavingChange };
}

const card = (system: string) => within(document.getElementById(`integration-${system}`) as HTMLElement);
const notifications = () => screen.getByRole('region', { name: 'Notifications' });
const sourcesOf = async (client: HarnessClient, workspaceId: string) => (await client.settings()).sources.filter((source) => source.workspaceId === workspaceId);
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));
const saved = () => waitFor(() => expect(notifications()).toHaveTextContent('Integrations saved.'));

function connectJira(projectKey: string) {
	fireEvent.click(screen.getByRole('button', { name: 'Connect Jira' }));
	fireEvent.change(screen.getByRole('textbox', { name: 'Jira base URL' }), { target: { value: 'https://docs.atlassian.net' } });
	fireEvent.change(screen.getByRole('textbox', { name: 'Jira project key' }), { target: { value: projectKey } });
}

describe('the cards of the Integrations tab', () => {
	it('show Jira as connected with its search, and name every source that is on in the first line', async () => {
		await setup('airship');
		expect(card('jira').getByText('Connected')).toBeInTheDocument();
		expect(card('jira').getByText('PM · Cloud')).toBeInTheDocument();
		expect(card('jira').getByText('https://example.atlassian.net')).toBeInTheDocument();
		expect(card('jira').getByText('Each item shows its ticket in the Jira tab.')).toBeInTheDocument();
		expect(screen.getByRole('textbox', { name: 'Which tickets (JQL)' })).toHaveValue('project = PM AND labels = harness AND statusCategory != Done');
		expect(card('jira').getByRole('switch', { name: 'Find tasks in Jira' })).toHaveAccessibleDescription('Looked 12 min ago · 3 new');
		expect(screen.getByText('Tasks come from')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Jira 3 new · 12 min ago' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'GitHub 0 new · 12 min ago' })).toBeInTheDocument();
		expect(card('github').getByText('Connected')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Fold GitHub' })).toHaveAttribute('aria-expanded', 'true');
		expect(card('local').getByText('Off')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Unfold Local folder' })).toHaveAttribute('aria-expanded', 'false');
		expect(document.getElementById('integration-bitbucket')).toBeNull();
		expect(screen.getByRole('heading', { name: 'This workspace' })).toBeInTheDocument();
		expect(screen.getByRole('region', { name: 'Knowledge' })).toBeInTheDocument();
		expect(screen.getByRole('region', { name: 'Runtime and verification' })).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
	});

	it('show a new workspace that tasks come from nowhere, and Jira unfolded and not connected', async () => {
		await setup('docs');
		expect(screen.getByText('nowhere yet. Connect a system, or turn on a local folder.')).toBeInTheDocument();
		expect(card('jira').getByText('Not connected')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Fold Jira' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Unfold GitHub' })).toBeInTheDocument();
		expect(card('jira').getByText('After you connect Jira, each item shows its ticket in the Jira tab.')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'More for Jira' })).not.toBeInTheDocument();
	});

	it('show a Bitbucket card only for a workspace with a Bitbucket source, and remove the source on a disconnect', async () => {
		const { client } = await setup('client');
		expect(card('bitbucket').getByText('Connected')).toBeInTheDocument();
		expect(card('bitbucket').getByRole('textbox', { name: 'Repository (workspace/name)' })).toHaveValue('example/airship-client');
		expect(card('bitbucket').getByRole('switch', { name: 'Find tasks in Bitbucket' })).not.toBeChecked();
		// The task intake of Bitbucket is its switch alone: the server keeps no labels for it.
		fireEvent.click(card('bitbucket').getByRole('switch', { name: 'Find tasks in Bitbucket' }));
		expect(card('bitbucket').getByRole('switch', { name: 'Find tasks in Bitbucket' })).toBeChecked();
		expect(card('bitbucket').queryByText('Labels to pick up')).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'More for Bitbucket' }));
		fireEvent.click(screen.getByRole('menuitem', { name: 'Disconnect Bitbucket' }));
		expect(document.getElementById('integration-bitbucket')).toBeNull();
		save();
		await saved();
		expect(await sourcesOf(client, 'airship-client')).toEqual([]);
	});

	it('move to a card, unfolded, from its name in the first line', async () => {
		await setup('airship');
		fireEvent.click(screen.getByRole('button', { name: 'Fold GitHub' }));
		expect(card('github').queryByRole('region', { name: 'Connection' })).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: /^GitHub/ }));
		await waitFor(() => expect(screen.getByRole('button', { name: 'Fold GitHub' })).toHaveFocus());
		expect(card('github').getByRole('region', { name: 'Connection' })).toBeInTheDocument();
	});
});

describe('the task intake of Jira', () => {
	it('cannot be turned before Jira is connected, and starts with the default search of the project', async () => {
		const { client, calls, update } = await setup('docs');
		const intake = () => card('jira').getByRole('switch', { name: 'Find tasks in Jira' });
		expect(intake()).toBeDisabled();
		expect(intake()).toHaveAccessibleDescription('Connect Jira first.');
		connectJira('doc');
		expect(screen.getByRole('button', { name: 'Test Jira connection' })).toBeInTheDocument();
		expect(card('jira').getByText('Connected')).toBeInTheDocument();
		expect(intake()).toBeEnabled();
		fireEvent.click(intake());
		expect(screen.getByRole('textbox', { name: 'Which tickets (JQL)' })).toHaveValue('project = DOC AND sprint in openSprints() AND statusCategory != Done ORDER BY updated DESC');
		expect(screen.getByRole('button', { name: 'Jira not looked yet' })).toBeInTheDocument();
		expect(screen.getByText('Changes not saved')).toBeInTheDocument();
		// The bar stands after the tab's panel, so the focus reaches it after the tab's content.
		const panel = screen.getByRole('region', { name: /^Integrations of / });
		const bar = screen.getByRole('region', { name: 'Changes of this tab' });
		expect(panel).not.toContainElement(bar);
		expect(panel.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		save();
		await saved();
		// The connection is saved before the source that needs it.
		expect(calls).toEqual(['workspace', 'headless']);
		expect(update).toHaveBeenCalledWith('airship-docs', expect.objectContaining({ name: 'Airship docs', jira: expect.objectContaining({ baseUrl: 'https://docs.atlassian.net', projectKey: 'DOC' }) }));
		expect(await sourcesOf(client, 'airship-docs')).toMatchObject([{ kind: 'jira', enabled: true }]);
		await waitFor(() => expect(screen.queryByText('Changes not saved')).not.toBeInTheDocument());
	});

	it('shows its search only while it is on, and the ready statuses only while ready tickets start on their own', async () => {
		const { client, calls } = await setup('airship');
		const intake = card('jira').getByRole('switch', { name: 'Find tasks in Jira' });
		fireEvent.click(intake);
		expect(screen.queryByRole('textbox', { name: 'Which tickets (JQL)' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /^Jira/ })).not.toBeInTheDocument();
		fireEvent.click(intake);
		expect(screen.getByRole('textbox', { name: 'Which tickets (JQL)' })).toHaveValue('project = PM AND labels = harness AND statusCategory != Done');

		const ready = screen.getByRole('switch', { name: 'Start ready tickets on their own' });
		expect(ready).not.toBeChecked();
		expect(screen.queryByRole('group', { name: 'Ready statuses' })).not.toBeInTheDocument();
		expect(screen.queryByText(/starts without Start/)).not.toBeInTheDocument();
		fireEvent.click(ready);
		expect(screen.getByText(/starts without Start/)).toBeInTheDocument();
		const status = screen.getByRole('textbox', { name: 'Add a status' });
		fireEvent.change(status, { target: { value: 'Ready for dev' } });
		fireEvent.keyDown(status, { key: 'Enter' });
		expect(screen.getByRole('button', { name: 'Remove Ready for dev' })).toBeInTheDocument();
		save();
		await saved();
		// Only the document that changed is sent.
		expect(calls).toEqual(['headless']);
		expect((await sourcesOf(client, 'airship'))[0]).toMatchObject({ kind: 'jira', enabled: true, checkReady: true, readyStatuses: ['Ready for dev'] });
	});

	it('goes off and keeps its search when Jira is disconnected', async () => {
		const { client, calls, update } = await setup('airship');
		fireEvent.click(screen.getByRole('button', { name: 'More for Jira' }));
		fireEvent.click(screen.getByRole('menuitem', { name: 'Disconnect Jira' }));
		expect(card('jira').getByText('Not connected')).toBeInTheDocument();
		expect(card('jira').getByRole('switch', { name: 'Find tasks in Jira' })).not.toBeChecked();
		expect(card('jira').getByRole('switch', { name: 'Find tasks in Jira' })).toBeDisabled();
		expect(screen.getByRole('button', { name: 'Connect Jira' })).toBeInTheDocument();
		save();
		await saved();
		expect(calls).toEqual(['workspace', 'headless']);
		expect(update.mock.calls[0][1].jira).toBeUndefined();
		expect((await sourcesOf(client, 'airship'))[0]).toMatchObject({ kind: 'jira', enabled: false, query: 'project = PM AND labels = harness AND statusCategory != Done' });
	});

	it('shows the error of a failed look in the part, and the card needs attention', async () => {
		await setup('airship', (client) => {
			const settings = client.settings;
			client.settings = async (signal) => {
				const read = await settings(signal);
				return { ...read, sources: read.sources.map((source): HarnessSourceSettings => source.kind === 'jira' ? { ...source, lastError: 'Jira answered 401' } : source) };
			};
		});
		expect(card('jira').getByText('Needs attention')).toBeInTheDocument();
		expect(card('jira').getByRole('alert')).toHaveTextContent('Jira answered 401');
	});
});

describe('the other systems', () => {
	it('connect GitHub by its repository, and find tasks by the labels to pick up', async () => {
		const { client } = await setup('docs');
		fireEvent.click(screen.getByRole('button', { name: 'Unfold GitHub' }));
		const intake = card('github').getByRole('switch', { name: 'Find tasks in GitHub' });
		expect(intake).toBeDisabled();
		expect(intake).toHaveAccessibleDescription('Connect GitHub first.');
		expect(card('github').getByRole('textbox', { name: 'Name of the environment setting that holds the token' })).toHaveValue('GITHUB_TOKEN');
		fireEvent.change(card('github').getByRole('textbox', { name: 'Repository (owner/name)' }), { target: { value: 'example/docs' } });
		expect(card('github').getByText('Connected')).toBeInTheDocument();
		fireEvent.click(intake);
		const label = screen.getByRole('textbox', { name: 'Add a label' });
		fireEvent.change(label, { target: { value: 'harness' } });
		fireEvent.keyDown(label, { key: 'Enter' });
		save();
		await saved();
		expect(await sourcesOf(client, 'airship-docs')).toMatchObject([{ kind: 'github', enabled: true, query: 'example/docs', labels: ['harness'], tokenEnvVar: 'GITHUB_TOKEN' }]);

		fireEvent.click(screen.getByRole('button', { name: 'More for GitHub' }));
		fireEvent.click(screen.getByRole('menuitem', { name: 'Disconnect GitHub' }));
		expect(card('github').getByText('Not connected')).toBeInTheDocument();
		save();
		await waitFor(async () => expect(await sourcesOf(client, 'airship-docs')).toEqual([]));
	});

	it('give each local folder its row, with a switch, the folder and a name no other folder holds', async () => {
		const { client } = await setup('docs');
		fireEvent.click(screen.getByRole('button', { name: 'Unfold Local folder' }));
		expect(card('local').getByRole('textbox', { name: 'Task folder (inside the workspace, or a full path)' })).toHaveValue('.harness/tasks');
		expect(card('local').queryByRole('button', { name: /^Remove the folder/ })).not.toBeInTheDocument();
		fireEvent.click(card('local').getByRole('switch', { name: 'Find tasks in a folder' }));
		expect(card('local').getByText('On')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Local folder not looked yet' })).toBeInTheDocument();

		fireEvent.click(screen.getByRole('button', { name: 'Add another folder' }));
		const names = () => card('local').getAllByRole('textbox', { name: 'Name (starts each task key, empty for at most one folder)' });
		expect(names().map((input) => (input as HTMLInputElement).value)).toEqual(['', 'tasks2']);
		expect(card('local').getAllByRole('switch', { name: 'Find tasks in a folder' })).toHaveLength(2);
		fireEvent.change(names()[1], { target: { value: '' } });
		expect(card('local').getByRole('alert')).toHaveTextContent('Another folder has no name. Name this one.');
		fireEvent.change(names()[1], { target: { value: 'ops' } });
		fireEvent.change(card('local').getAllByRole('textbox', { name: 'Task folder (inside the workspace, or a full path)' })[1], { target: { value: 'ops/tasks' } });
		expect(screen.getByRole('button', { name: 'Remove the folder ops/tasks (ops)' })).toBeInTheDocument();
		save();
		await saved();
		expect(await sourcesOf(client, 'airship-docs')).toMatchObject([{ kind: 'local', enabled: true, query: '.harness/tasks' }, { kind: 'local', enabled: true, name: 'ops', query: 'ops/tasks' }]);

		fireEvent.click(screen.getByRole('button', { name: 'Remove the folder ops/tasks (ops)' }));
		expect(card('local').getAllByRole('switch', { name: 'Find tasks in a folder' })).toHaveLength(1);
	});
});

describe('the first line', () => {
	it('is no live region, because its last looks change every minute', async () => {
		await setup('airship');
		expect(screen.getByText('Tasks come from').parentElement).not.toHaveAttribute('role');
	});

	it('clears the Task Queue of the workspace once, behind the more button, after it asks', async () => {
		const { client, refresh } = await setup('airship');
		const waiting = (await client.tasks()).filter((task) => task.workspaceId === 'airship' && ['ranked', 'discovered', 'stale', 'dismissed'].includes(task.state)).length;
		expect(waiting).toBeGreaterThan(0);
		expect(screen.queryByRole('menuitem', { name: 'Clear the Task Queue' })).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'More for the Task Queue' }));
		fireEvent.click(screen.getByRole('menuitem', { name: 'Clear the Task Queue' }));
		const dialog = screen.getByRole('dialog', { name: 'Clear the Task Queue for Airship?' });
		expect(within(dialog).getByText(/Work that is running, waiting on you or done stays/)).toBeInTheDocument();
		fireEvent.click(within(dialog).getByRole('button', { name: 'Clear the Task Queue' }));
		await waitFor(() => expect(notifications()).toHaveTextContent(`Cleared ${waiting} tasks from the Task Queue`));
		expect(refresh).toHaveBeenCalled();
		expect((await client.tasks()).some((task) => task.workspaceId === 'airship' && task.state === 'running')).toBe(true);
	});
});

describe('the save bar', () => {
	it('shows for any change, and Undo changes brings back what is saved', async () => {
		const { onDirtyChange, calls } = await setup('airship');
		const search = screen.getByRole('textbox', { name: 'Which tickets (JQL)' });
		fireEvent.change(search, { target: { value: 'project = PM' } });
		expect(screen.getByText('Changes not saved')).toBeInTheDocument();
		expect(onDirtyChange).toHaveBeenLastCalledWith(true);
		fireEvent.click(screen.getByRole('button', { name: 'Undo changes' }));
		expect(search).toHaveValue('project = PM AND labels = harness AND statusCategory != Done');
		expect(screen.queryByText('Changes not saved')).not.toBeInTheDocument();
		expect(onDirtyChange).toHaveBeenLastCalledWith(false);
		expect(calls).toEqual([]);
	});

	it('drops the message of a failed save when the draft is what is saved again', async () => {
		const { update } = await setup('docs');
		update.mockRejectedValueOnce(new Error('the site is not a URL'));
		connectJira('DOC');
		save();
		expect(await screen.findByRole('alert')).toHaveTextContent('The connection of Jira was not saved. the site is not a URL');

		fireEvent.click(screen.getByRole('button', { name: 'More for Jira' }));
		fireEvent.click(screen.getByRole('menuitem', { name: 'Disconnect Jira' }));
		// Nothing is left to save or to undo, so the bar goes with its message.
		expect(screen.queryByRole('region', { name: 'Changes of this tab' })).not.toBeInTheDocument();

		fireEvent.click(screen.getByRole('button', { name: 'Unfold Local folder' }));
		fireEvent.click(card('local').getByRole('switch', { name: 'Find tasks in a folder' }));
		expect(screen.getByText('Changes not saved')).toBeInTheDocument();
		expect(screen.queryByText(/was not saved/)).not.toBeInTheDocument();
	});

	it('tells the page while a save runs', async () => {
		const { update, onSavingChange } = await setup('airship');
		let answer: (value: WorkspaceConfig) => void = () => undefined;
		update.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
		fireEvent.click(screen.getByRole('button', { name: 'Edit the connection of Jira' }));
		fireEvent.change(screen.getByRole('textbox', { name: 'Jira project key' }), { target: { value: 'OPS' } });
		expect(onSavingChange).toHaveBeenLastCalledWith(false);
		save();
		await waitFor(() => expect(onSavingChange).toHaveBeenLastCalledWith(true));
		answer(workspaces.airship);
		await saved();
		await waitFor(() => expect(onSavingChange).toHaveBeenLastCalledWith(false));
	});

	it('shows no change for a label that a person adds and removes', async () => {
		const { client } = await setup('docs');
		fireEvent.click(screen.getByRole('button', { name: 'Unfold GitHub' }));
		fireEvent.change(card('github').getByRole('textbox', { name: 'Repository (owner/name)' }), { target: { value: 'example/docs' } });
		fireEvent.click(card('github').getByRole('switch', { name: 'Find tasks in GitHub' }));
		save();
		await saved();
		expect(await sourcesOf(client, 'airship-docs')).toHaveLength(1);
		await waitFor(() => expect(screen.queryByText('Changes not saved')).not.toBeInTheDocument());

		const label = screen.getByRole('textbox', { name: 'Add a label' });
		fireEvent.change(label, { target: { value: 'harness' } });
		fireEvent.keyDown(label, { key: 'Enter' });
		expect(screen.getByText('Changes not saved')).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Remove harness' }));
		expect(screen.queryByText('Changes not saved')).not.toBeInTheDocument();
	});

	it('shows no change for the default folder that goes on and off again', async () => {
		await setup('docs');
		fireEvent.click(screen.getByRole('button', { name: 'Unfold Local folder' }));
		const folder = card('local').getByRole('switch', { name: 'Find tasks in a folder' });
		fireEvent.click(folder);
		expect(screen.getByText('Changes not saved')).toBeInTheDocument();
		fireEvent.click(folder);
		expect(screen.queryByText('Changes not saved')).not.toBeInTheDocument();
	});

	it('shows no change for a deployment type that a person chooses again', async () => {
		await setup('onPremises');
		fireEvent.click(screen.getByRole('button', { name: 'Edit the connection of Jira' }));
		fireEvent.click(screen.getByRole('radio', { name: 'Server / Data Center' }));
		expect(screen.queryByText('Changes not saved')).not.toBeInTheDocument();
		// Another type is a change.
		fireEvent.click(screen.getByRole('radio', { name: 'Cloud' }));
		expect(screen.getByText('Changes not saved')).toBeInTheDocument();
	});

	it('names the connection of Jira when the save stops there, sends nothing after it, and keeps the changes', async () => {
		const { calls, update } = await setup('docs');
		update.mockRejectedValueOnce(new Error('the registry file is read-only'));
		connectJira('DOC');
		fireEvent.click(card('jira').getByRole('switch', { name: 'Find tasks in Jira' }));
		save();
		// The save stops at the first refusal, and the bar names what it did not send.
		expect(await screen.findByText('The connection of Jira was not saved. the registry file is read-only Task intake was not sent.')).toHaveAttribute('role', 'alert');
		expect(calls).toEqual([]);
		expect(screen.getByRole('textbox', { name: 'Jira project key' })).toHaveValue('DOC');
		expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
	});

	it('names the task intake when the save stops there, and keeps the connection that is saved', async () => {
		const { client, calls } = await setup('docs');
		connectJira('DOC');
		fireEvent.click(card('jira').getByRole('switch', { name: 'Find tasks in Jira' }));
		const working = client.saveSettings;
		client.saveSettings = () => Promise.reject(new Error('the store is busy'));
		save();
		expect(await screen.findByText('Task intake was not saved. the store is busy')).toHaveAttribute('role', 'alert');
		expect(calls).toEqual(['workspace']);
		expect(screen.getByRole('textbox', { name: 'Which tickets (JQL)' })).toBeInTheDocument();

		client.saveSettings = working;
		save();
		await saved();
		// The connection was saved by the first try, so the second sends the settings of Headless alone.
		expect(calls).toEqual(['workspace', 'headless']);
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('reads the settings of Headless again, and says so, when they changed elsewhere', async () => {
		const { client } = await setup('airship');
		const elsewhere = await client.settings();
		await client.saveSettings({ ...elsewhere, sources: elsewhere.sources.map((source) => source.kind === 'jira' ? { ...source, query: 'project = PM' } : source) });
		client.saveSettings = () => Promise.reject(new ApiError('the settings have a newer revision', 'Reload to see the latest state.', undefined, { status: 409, code: 'conflict' }));
		fireEvent.click(screen.getByRole('switch', { name: 'Start ready tickets on their own' }));
		save();
		expect(await screen.findByText('Task intake was not saved. The settings of Headless changed elsewhere, so the tab read them again. Make your change again.')).toHaveAttribute('role', 'alert');
		expect(screen.getByRole('textbox', { name: 'Which tickets (JQL)' })).toHaveValue('project = PM');
		expect(screen.getByRole('switch', { name: 'Start ready tickets on their own' })).not.toBeChecked();
		expect(screen.queryByText('Changes not saved')).not.toBeInTheDocument();
	});

	it('shows the answer of the server for a workspace that a workspaces file declares', async () => {
		const { client } = await setup('airship');
		client.saveSettings = () => Promise.reject(new ApiError('workspace airship is declared by the workspaces file', 'Change the workspaces file and restart Kode Stream.', undefined, { status: 409, code: 'declared' }));
		fireEvent.click(card('jira').getByRole('switch', { name: 'Find tasks in Jira' }));
		save();
		expect(await screen.findByRole('alert')).toHaveTextContent('Task intake was not saved. workspace airship is declared by the workspaces file Change the workspaces file and restart Kode Stream.');
		expect(screen.getByText('Changes not saved')).toBeInTheDocument();
	});
});

describe('the settings of the workspace itself', () => {
	const row = (name: string) => within(screen.getByRole('region', { name }));

	it('are two rows that unfold their fields in place and fold again', async () => {
		await setup('airship');
		expect(row('Knowledge').getByText('Enabled · Enrichment not configured')).toBeInTheDocument();
		expect(row('Runtime and verification').getByText('Not configured')).toBeInTheDocument();
		const fold = screen.getByRole('button', { name: 'Unfold Knowledge' });
		expect(fold).toHaveAttribute('aria-expanded', 'false');
		expect(screen.queryByRole('checkbox', { name: 'Knowledge Wiki detection' })).not.toBeInTheDocument();

		fireEvent.click(fold);
		expect(screen.getByRole('button', { name: 'Fold Knowledge' })).toHaveAttribute('aria-expanded', 'true');
		expect(screen.getByRole('checkbox', { name: 'Knowledge Wiki detection' })).toBeChecked();
		expect(screen.queryByRole('checkbox', { name: 'Runtime' })).not.toBeInTheDocument();

		fireEvent.click(screen.getByRole('button', { name: 'Fold Knowledge' }));
		expect(screen.queryByRole('checkbox', { name: 'Knowledge Wiki detection' })).not.toBeInTheDocument();
	});

	it('save a change of Knowledge with the workspace, beside the connection of Jira that it has', async () => {
		const { calls, update, onWorkspaceSaved } = await setup('airship');
		fireEvent.click(screen.getByRole('button', { name: 'Unfold Knowledge' }));
		fireEvent.change(screen.getByRole('textbox', { name: 'Knowledge enrichment executable' }), { target: { value: ' wiki-enrich ' } });
		expect(screen.getByText('Changes not saved')).toBeInTheDocument();
		expect(row('Knowledge').getByText('Enabled · wiki-enrich')).toBeInTheDocument();

		save();
		await saved();
		expect(calls).toEqual(['workspace']);
		expect(update).toHaveBeenCalledWith('airship', expect.objectContaining({ knowledge: { enabled: true, enrichExecutable: 'wiki-enrich', enrichArgs: [] }, jira: workspaces.airship.jira }));
		expect(onWorkspaceSaved).toHaveBeenCalledTimes(1);
		expect(screen.queryByText('Changes not saved')).not.toBeInTheDocument();
	});

	it('save a change of Runtime alone, and Undo changes brings back what was saved', async () => {
		const { calls, runtime } = await setup('airship');
		fireEvent.click(screen.getByRole('button', { name: 'Unfold Runtime and verification' }));
		fireEvent.click(screen.getByRole('checkbox', { name: 'Runtime' }));
		expect(screen.getByText('Changes not saved')).toBeInTheDocument();
		expect(row('Runtime and verification').getByText('docker-compose · changed-only')).toBeInTheDocument();

		fireEvent.click(screen.getByRole('button', { name: 'Undo changes' }));
		expect(row('Runtime and verification').getByText('Not configured')).toBeInTheDocument();
		expect(screen.queryByText('Changes not saved')).not.toBeInTheDocument();

		fireEvent.click(screen.getByRole('checkbox', { name: 'Runtime' }));
		fireEvent.click(screen.getByRole('radio', { name: 'makefile' }));
		save();
		await saved();
		expect(calls).toEqual(['runtime']);
		expect(runtime).toHaveBeenCalledWith('airship', expect.objectContaining({ type: 'makefile' }));
	});

	it('save Knowledge, then Runtime, then the task intake, in one save', async () => {
		const { calls } = await setup('airship');
		fireEvent.click(screen.getByRole('button', { name: 'Unfold Knowledge' }));
		fireEvent.click(screen.getByRole('checkbox', { name: 'Knowledge Wiki detection' }));
		fireEvent.click(screen.getByRole('button', { name: 'Unfold Runtime and verification' }));
		fireEvent.click(screen.getByRole('checkbox', { name: 'Runtime' }));
		fireEvent.change(screen.getByRole('textbox', { name: 'Which tickets (JQL)' }), { target: { value: 'project = PM' } });
		save();
		await saved();
		expect(calls).toEqual(['workspace', 'runtime', 'headless']);
	});

	it('name Runtime when the save stops there, keep Knowledge that is saved, and send no task intake', async () => {
		const { calls, runtime } = await setup('airship');
		runtime.mockRejectedValueOnce(new Error('the runtime file is read-only'));
		fireEvent.click(screen.getByRole('button', { name: 'Unfold Knowledge' }));
		fireEvent.click(screen.getByRole('checkbox', { name: 'Knowledge Wiki detection' }));
		fireEvent.click(screen.getByRole('button', { name: 'Unfold Runtime and verification' }));
		fireEvent.click(screen.getByRole('checkbox', { name: 'Runtime' }));
		fireEvent.change(screen.getByRole('textbox', { name: 'Which tickets (JQL)' }), { target: { value: 'project = PM' } });
		save();
		expect(await screen.findByText('Runtime and verification was not saved. the runtime file is read-only Task intake was not sent.')).toHaveAttribute('role', 'alert');
		expect(calls).toEqual(['workspace']);
		expect(screen.getByRole('checkbox', { name: 'Runtime' })).toBeChecked();

		save();
		await saved();
		// Knowledge was saved by the first try, so the second sends Runtime and the task intake.
		expect(calls).toEqual(['workspace', 'runtime', 'headless']);
	});

	it('name Knowledge when the workspace refuses it', async () => {
		const { update } = await setup('airship');
		update.mockRejectedValueOnce(new Error('the registry file is read-only'));
		fireEvent.click(screen.getByRole('button', { name: 'Unfold Knowledge' }));
		fireEvent.click(screen.getByRole('checkbox', { name: 'Knowledge Wiki detection' }));
		save();
		expect(await screen.findByText('Knowledge was not saved. the registry file is read-only')).toHaveAttribute('role', 'alert');
	});
});

describe('the focus', () => {
	it('goes to the fold button of a card after a disconnect, because the menu goes with the source', async () => {
		await setup('airship');
		fireEvent.click(screen.getByRole('button', { name: 'More for GitHub' }));
		fireEvent.click(screen.getByRole('menuitem', { name: 'Disconnect GitHub' }));
		expect(screen.queryByRole('button', { name: 'More for GitHub' })).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Fold GitHub' })).toHaveFocus();

		fireEvent.click(screen.getByRole('button', { name: 'More for Jira' }));
		fireEvent.click(screen.getByRole('menuitem', { name: 'Disconnect Jira' }));
		expect(screen.getByRole('button', { name: 'Fold Jira' })).toHaveFocus();
	});

	it('goes to the site of Jira after Connect Jira and after Edit, and back to Edit after Done', async () => {
		await setup('docs');
		fireEvent.click(screen.getByRole('button', { name: 'Connect Jira' }));
		expect(screen.getByRole('textbox', { name: 'Jira base URL' })).toHaveFocus();
		cleanup();

		await setup('airship');
		fireEvent.click(screen.getByRole('button', { name: 'Edit the connection of Jira' }));
		expect(screen.getByRole('textbox', { name: 'Jira base URL' })).toHaveFocus();
		fireEvent.click(screen.getByRole('button', { name: 'Done' }));
		expect(screen.getByRole('button', { name: 'Edit the connection of Jira' })).toHaveFocus();
	});

	it('goes to the switch of a neighbour after a folder is removed', async () => {
		await setup('docs');
		fireEvent.click(screen.getByRole('button', { name: 'Unfold Local folder' }));
		fireEvent.click(screen.getByRole('button', { name: 'Add another folder' }));
		fireEvent.click(screen.getByRole('button', { name: 'Add another folder' }));
		const switches = () => card('local').getAllByRole('switch', { name: 'Find tasks in a folder' });
		// The middle row goes: the row that takes its place has the focus.
		fireEvent.click(card('local').getAllByRole('button', { name: /^Remove the folder/ })[1]);
		expect(switches()).toHaveLength(2);
		expect(switches()[1]).toHaveFocus();
		// The last row goes: the row before it has the focus.
		fireEvent.click(card('local').getAllByRole('button', { name: /^Remove the folder/ })[1]);
		expect(switches()).toHaveLength(1);
		expect(switches()[0]).toHaveFocus();
	});
});

describe('the line that shows while the tab reads', () => {
	it('is a status that is not marked busy, so it is announced', () => {
		harness.current = { client: { settings: () => new Promise(() => undefined) }, refresh: () => Promise.resolve() };
		render(<ToastProvider><IntegrationsTab workspace={workspaces.docs} onWorkspaceSaved={vi.fn()} onDirtyChange={vi.fn()} onSavingChange={vi.fn()} /></ToastProvider>);
		const line = screen.getByRole('status');
		expect(line).toHaveTextContent('Reading the settings of Headless…');
		expect(line).not.toHaveAttribute('aria-busy');
	});
});

describe('a server whose settings of Headless cannot be read', () => {
	const failsOnce = (client: HarnessClient) => {
		let reads = 0;
		const working = client.settings;
		client.settings = (signal): Promise<HarnessSettings> => (reads++ === 0 ? Promise.reject(new Error('Headless is off on this server.')) : working(signal));
	};

	it('offers no Disconnect Jira and says why, until the settings are read', async () => {
		await setup('airship', failsOnce);
		// A disconnect also turns the task intake off, and the tab holds no source to turn off.
		expect(screen.queryByRole('button', { name: 'More for Jira' })).not.toBeInTheDocument();
		expect(card('jira').getByText('Jira cannot be disconnected now. A disconnect also turns the task intake off, and the settings of Headless could not be read.')).toBeInTheDocument();

		fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		await waitFor(() => expect(document.getElementById('integration-github')).not.toBeNull());
		expect(screen.getByRole('button', { name: 'More for Jira' })).toBeInTheDocument();
		expect(card('jira').queryByText(/cannot be disconnected/)).not.toBeInTheDocument();
	});

	it('unfolds the cards as their sources say after Try again', async () => {
		await setup('airship', failsOnce);
		fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		await waitFor(() => expect(document.getElementById('integration-github')).not.toBeNull());
		// GitHub is connected and on, so its card is unfolded, as when the tab opens.
		expect(screen.getByRole('button', { name: 'Fold GitHub' })).toHaveAttribute('aria-expanded', 'true');
		expect(screen.getByRole('button', { name: 'Unfold Local folder' })).toBeInTheDocument();
	});

	it('shows the connection of Jira alone, saves it, and reads again on request', async () => {
		let reads = 0;
		let working: HarnessClient['settings'] = () => Promise.reject(new Error('unused'));
		const { calls, update } = await setup('docs', (client) => {
			working = client.settings;
			client.settings = (signal): Promise<HarnessSettings> => (reads++ === 0 ? Promise.reject(new Error('Headless is off on this server.')) : working(signal));
		});
		expect(screen.getByRole('alert')).toHaveTextContent('Headless is off on this server.');
		expect(document.getElementById('integration-github')).toBeNull();
		expect(card('jira').getByText('The settings of Headless could not be read.')).toBeInTheDocument();
		connectJira('DOC');
		save();
		await saved();
		expect(calls).toEqual(['workspace']);
		expect(update).toHaveBeenCalledTimes(1);

		fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		await waitFor(() => expect(document.getElementById('integration-github')).not.toBeNull());
		expect(card('jira').getByRole('switch', { name: 'Find tasks in Jira' })).toBeEnabled();
	});
});
