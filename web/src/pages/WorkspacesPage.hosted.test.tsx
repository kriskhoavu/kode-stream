import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../shared/api';
import type { HostedWorkspaceEntry, HostedWorkspaces, RuntimeContext, WorkspaceConfig } from '../lib/types';
import { WorkspacesPage } from './WorkspacesPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// A server with sign-in: an admin reads and reaches the server's settings, and registers no workspace.
const signedIn = (role: 'admin' | 'editor'): RuntimeContext => ({
  role,
  capabilities: { read: true, write: false, workspace_registration: false, git: false, system: role === 'admin', terminal: false, ai: false, host: false, verification: false, harness: true, chat: false }
});

const paths = { dataDir: '/data', defaultDataDir: '/default', cloneRootDir: '/data/clones' };
const allowed = 'https://git.example.com/projects/SHOP';
const declared: HostedWorkspaceEntry = { id: 'main', name: 'Main', remoteUrl: 'https://git.example.com/scm/shop/main.git', declared: true, state: 'ready' };
const hostedWorkspace = (id: string, name: string): WorkspaceConfig => ({
  id, name, path: `/data/hosted/${id}`, baselineBranch: 'master', sources: ['plans'], createdAt: '', accessMode: 'hosted'
} as WorkspaceConfig);

describe('hosted workspaces', () => {
  it('lets an admin add a workspace from the allowed remotes in the Add workspace dialog', async () => {
    vi.spyOn(api, 'systemConfigPaths').mockResolvedValue(paths);
    let listed: HostedWorkspaces = { allowedRemotes: [allowed], jiraIntegrations: [], workspaces: [declared] };
    vi.spyOn(api, 'hostedWorkspaces').mockImplementation(async () => listed);
    const add = vi.spyOn(api, 'addHostedWorkspace').mockImplementation(async () => {
      const entry: HostedWorkspaceEntry = { id: 'deployment', name: 'deployment', remoteUrl: 'https://git.example.com/scm/shop/deployment.git', declared: false, state: 'failed', error: 'source "helm" does not exist' };
      listed = { ...listed, workspaces: [...listed.workspaces, entry] };
      return entry;
    });
    const remove = vi.spyOn(api, 'removeHostedWorkspace').mockImplementation(async () => {
      listed = { ...listed, workspaces: listed.workspaces.filter((entry) => entry.declared) };
      return { ok: true };
    });
    render(<WorkspacesPage workspaces={[hostedWorkspace('main', 'Main')]} runtimeContext={signedIn('admin')} onChanged={vi.fn()} />);

    // The dialog is the one a server without sign-in shows. Registration of a path stays off here, so the remote is
    // the one way in, and the Jira step is not taken.
    await waitFor(() => expect((screen.getByRole('button', { name: 'Add workspace' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Add workspace' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('radio', { name: 'Remote Git URL' }).getAttribute('aria-checked')).toBe('true');
    expect((dialog.getByRole('radio', { name: 'Local Path' }) as HTMLButtonElement).disabled).toBe(true);
    expect((dialog.getByRole('radio', { name: 'Existing Workspaces' }) as HTMLButtonElement).disabled).toBe(true);
    expect(dialog.getByText('No Jira on this server')).toBeTruthy();
    expect(dialog.getByText(allowed)).toBeTruthy();

    fireEvent.change(dialog.getByLabelText('Remote Git URL'), { target: { value: ' https://git.example.com/projects/SHOP/repos/deployment ' } });
    expect((dialog.getByLabelText('Workspace Name') as HTMLInputElement).value).toBe('deployment');
    expect(dialog.queryByText('Clone Root')).toBeNull();
    fireEvent.click(dialog.getByText('plans'));
    fireEvent.click(dialog.getByText('wiki'));
    expect(dialog.queryByRole('button', { name: /Next: Jira/ })).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Add workspace' }));
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    // No branch is named, so the workspace follows the remote's default.
    expect(add.mock.calls[0][0]).toEqual({ remoteUrl: 'https://git.example.com/projects/SHOP/repos/deployment', name: 'deployment', defaultBranch: undefined, folders: [{ path: 'plans' }, { path: 'wiki' }] });

    // The dialog closes. The list holds the workspace the server could not make ready, with the reason.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Not ready')).toBeTruthy();
    expect(screen.getByText('source "helm" does not exist')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Remove deployment' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove workspace' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('deployment'));
    await waitFor(() => expect(screen.queryByText('Not ready')).toBeNull());
  });

  it('shows a clone that runs, and removes only a workspace that was added', async () => {
    vi.spyOn(api, 'systemConfigPaths').mockResolvedValue(paths);
    const added: HostedWorkspaceEntry = { id: 'deployment', name: 'Deployment', remoteUrl: 'https://git.example.com/scm/shop/deployment.git', declared: false, state: 'ready' };
    const cloning: HostedWorkspaceEntry = { id: 'docs', name: 'Docs', remoteUrl: 'https://git.example.com/scm/shop/docs.git', declared: false, state: 'cloning' };
    vi.spyOn(api, 'hostedWorkspaces').mockResolvedValue({ allowedRemotes: [allowed], jiraIntegrations: [], workspaces: [declared, added, cloning] });
    const remove = vi.spyOn(api, 'removeHostedWorkspace').mockResolvedValue({ ok: true });
    const deleteWorkspace = vi.spyOn(api, 'deleteWorkspace');
    const onChanged = vi.fn();
    render(<WorkspacesPage workspaces={[hostedWorkspace('main', 'Main'), hostedWorkspace('deployment', 'Deployment')]} runtimeContext={signedIn('admin')} onChanged={onChanged} />);

    // A clone that runs is listed and cannot be removed yet.
    expect(await screen.findByText('Cloning')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove Docs' })).toBeNull();

    // The workspaces file declares Main, so the browser does not remove it.
    expect((screen.getByRole('button', { name: 'Remove' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Deployment/ }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Remove' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.getByText(/The server also deletes its checkout\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove workspace' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('deployment'));
    expect(deleteWorkspace).not.toHaveBeenCalled();
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('shows the server\'s refusal of a remote outside the list', async () => {
    vi.spyOn(api, 'systemConfigPaths').mockResolvedValue(paths);
    vi.spyOn(api, 'hostedWorkspaces').mockResolvedValue({ allowedRemotes: [allowed], jiraIntegrations: [], workspaces: [] });
    vi.spyOn(api, 'addHostedWorkspace').mockRejectedValue(new Error('KS_ALLOWED_REMOTES lists no entry that holds https://git.example.com/projects/OTHER/repos/x'));
    render(<WorkspacesPage workspaces={[]} runtimeContext={signedIn('admin')} onChanged={vi.fn()} />);
    await waitFor(() => expect((screen.getByRole('button', { name: 'Add workspace' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Add workspace' }));
    fireEvent.change(screen.getByLabelText('Remote Git URL'), { target: { value: 'https://git.example.com/projects/OTHER/repos/x' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add workspace' }));
    expect((await screen.findByRole('alert')).textContent).toContain('KS_ALLOWED_REMOTES');
    // The dialog stays open, so the admin corrects the URL.
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('adds nothing for an editor, and nothing where the server lists no remote', async () => {
    vi.spyOn(api, 'systemConfigPaths').mockResolvedValue(paths);
    const list = vi.spyOn(api, 'hostedWorkspaces').mockResolvedValue({ allowedRemotes: [], jiraIntegrations: [], workspaces: [] });
    const first = render(<WorkspacesPage workspaces={[]} runtimeContext={signedIn('editor')} onChanged={vi.fn()} />);
    expect(list).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: 'Add workspace' }) as HTMLButtonElement).disabled).toBe(true);
    first.unmount();

    render(<WorkspacesPage workspaces={[]} runtimeContext={signedIn('admin')} onChanged={vi.fn()} />);
    await waitFor(() => expect(list).toHaveBeenCalled());
    expect((screen.getByRole('button', { name: 'Add workspace' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps the three ways of a server without sign-in', async () => {
    vi.spyOn(api, 'systemConfigPaths').mockResolvedValue(paths);
    const list = vi.spyOn(api, 'hostedWorkspaces').mockResolvedValue({ allowedRemotes: [allowed], jiraIntegrations: [], workspaces: [] });
    render(<WorkspacesPage workspaces={[]} onChanged={vi.fn()} />);
    await waitFor(() => expect(list).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Add workspace' }));
    expect((screen.getByRole('radio', { name: 'Local Path' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('radio', { name: 'Existing Workspaces' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText('Optional integration')).toBeTruthy();
    expect(screen.queryByText(allowed)).toBeNull();
  });
  it('lets an admin use a Jira integration of the workspaces file for the new workspace', async () => {
    vi.spyOn(api, 'systemConfigPaths').mockResolvedValue(paths);
    const integration = { id: 'main', host: 'jira.example.com', deploymentType: 'server' as const };
    vi.spyOn(api, 'hostedWorkspaces').mockResolvedValue({ allowedRemotes: [allowed], jiraIntegrations: [integration], workspaces: [declared] });
    const add = vi.spyOn(api, 'addHostedWorkspace').mockResolvedValue({ id: 'deployment', name: 'deployment', remoteUrl: 'https://git.example.com/scm/shop/deployment.git', declared: false, state: 'cloning' });
    render(<WorkspacesPage workspaces={[hostedWorkspace('main', 'Main')]} runtimeContext={signedIn('admin')} onChanged={vi.fn()} />);

    await waitFor(() => expect((screen.getByRole('button', { name: 'Add workspace' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Add workspace' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Optional integration')).toBeTruthy();
    fireEvent.change(dialog.getByLabelText('Remote Git URL'), { target: { value: 'https://git.example.com/projects/SHOP/repos/deployment' } });
    fireEvent.click(dialog.getByRole('button', { name: /Next: Jira/ }));

    // The step offers the server's integrations. It has no field for a host or a token.
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Jira integration' }));
    expect((dialog.getByLabelText('Jira integration name') as HTMLSelectElement).value).toBe('main');
    expect(dialog.getByRole('option', { name: 'main (jira.example.com)' })).toBeTruthy();
    expect((dialog.getByRole('button', { name: 'Add with Jira' }) as HTMLButtonElement).disabled).toBe(true);
    // The integration's type is shown and cannot be changed.
    const server = dialog.getByRole('radio', { name: 'Server / Data Center' }) as HTMLButtonElement;
    expect(server.getAttribute('aria-checked')).toBe('true');
    expect(server.disabled).toBe(true);
    expect((dialog.getByRole('radio', { name: 'Cloud' }) as HTMLButtonElement).disabled).toBe(true);
    expect(dialog.queryByLabelText('Jira base URL')).toBeNull();
    expect(dialog.queryByLabelText('Jira token environment variable')).toBeNull();
    fireEvent.change(dialog.getByLabelText('Jira project key'), { target: { value: 'ops' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Add with Jira' }));
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    expect(add.mock.calls[0][0]).toMatchObject({ remoteUrl: 'https://git.example.com/projects/SHOP/repos/deployment', jiraIntegration: 'main', jiraProjectKey: 'OPS' });
  });

});
