import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../shared/api';
import type { HostedWorkspaces, RuntimeContext } from '../lib/types';
import { WorkspacesPage } from './WorkspacesPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// A server with sign-in: an admin reads and reaches the server's settings, and registers no workspace.
const signedIn = (role: 'admin' | 'editor'): RuntimeContext => ({
  role,
  capabilities: { read: true, write: false, workspace_registration: false, git: false, system: role === 'admin', terminal: false, ai: false, host: false, verification: false, harness: true }
});

const paths = { dataDir: '/data', defaultDataDir: '/default', cloneRootDir: '/data/clones' };

describe('hosted repositories', () => {
  it('lets an admin add a repository from the allowed remotes and remove it', async () => {
    vi.spyOn(api, 'systemConfigPaths').mockResolvedValue(paths);
    let listed: HostedWorkspaces = { allowedRemotes: ['https://git.example.com/projects/SHOP'], workspaces: [{ id: 'main', name: 'Main', remoteUrl: 'https://git.example.com/scm/shop/main.git', declared: true, state: 'ready' }] };
    vi.spyOn(api, 'hostedWorkspaces').mockImplementation(async () => listed);
    const add = vi.spyOn(api, 'addHostedWorkspace').mockImplementation(async (input) => {
      const entry = { id: 'deployment', name: 'deployment', remoteUrl: 'https://git.example.com/scm/shop/deployment.git', declared: false, state: 'ready' as const };
      listed = { ...listed, workspaces: [...listed.workspaces, entry] };
      expect(input.remoteUrl).toBe('https://git.example.com/projects/SHOP/repos/deployment');
      return entry;
    });
    const remove = vi.spyOn(api, 'removeHostedWorkspace').mockImplementation(async () => {
      listed = { ...listed, workspaces: listed.workspaces.filter((entry) => entry.declared) };
      return { ok: true };
    });
    const onChanged = vi.fn();
    render(<WorkspacesPage workspaces={[]} runtimeContext={signedIn('admin')} onChanged={onChanged} />);

    // Registration stays off on a server with sign-in. The allowed remotes are the one way in.
    expect((screen.getByRole('button', { name: 'Add workspace' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Add repository' }));
    expect(screen.getByText('https://git.example.com/projects/SHOP')).toBeTruthy();
    // A workspace the file declares is not listed for removal.
    expect(screen.queryByText('Added repositories')).toBeNull();

    fireEvent.change(screen.getByLabelText('Repository URL'), { target: { value: ' https://git.example.com/projects/SHOP/repos/deployment ' } });
    fireEvent.change(screen.getByLabelText('Folders'), { target: { value: 'helm, docs' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add repository' }).at(-1)!);
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    expect(add.mock.calls[0][0].folders).toEqual([{ path: 'helm' }, { path: 'docs' }]);

    fireEvent.click(await screen.findByRole('button', { name: 'Remove deployment' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('deployment'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText('Added repositories')).toBeNull());
  });

  it('shows the server\'s refusal of a remote outside the list', async () => {
    vi.spyOn(api, 'systemConfigPaths').mockResolvedValue(paths);
    vi.spyOn(api, 'hostedWorkspaces').mockResolvedValue({ allowedRemotes: ['https://git.example.com/projects/SHOP'], workspaces: [] });
    vi.spyOn(api, 'addHostedWorkspace').mockRejectedValue(new Error('KS_ALLOWED_REMOTES lists no entry that holds https://git.example.com/projects/OTHER/repos/x'));
    render(<WorkspacesPage workspaces={[]} runtimeContext={signedIn('admin')} onChanged={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add repository' }));
    fireEvent.change(screen.getByLabelText('Repository URL'), { target: { value: 'https://git.example.com/projects/OTHER/repos/x' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add repository' }).at(-1)!);
    expect((await screen.findByRole('alert')).textContent).toContain('KS_ALLOWED_REMOTES');
  });

  it('offers nothing to an editor, and nothing where the server lists no remote', async () => {
    vi.spyOn(api, 'systemConfigPaths').mockResolvedValue(paths);
    const list = vi.spyOn(api, 'hostedWorkspaces').mockResolvedValue({ allowedRemotes: [], workspaces: [] });
    const first = render(<WorkspacesPage workspaces={[]} runtimeContext={signedIn('editor')} onChanged={vi.fn()} />);
    expect(list).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Add repository' })).toBeNull();
    first.unmount();

    render(<WorkspacesPage workspaces={[]} runtimeContext={signedIn('admin')} onChanged={vi.fn()} />);
    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Add repository' })).toBeNull();
  });
});
