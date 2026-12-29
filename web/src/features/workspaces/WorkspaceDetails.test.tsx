import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../shared/api';
import { WorkspacesPage } from '../../pages/WorkspacesPage';

vi.mock('../../shared/api', () => ({
  api: { systemConfigPaths: vi.fn(), workspaceHealth: vi.fn(), updateWorkspace: vi.fn(), createWorkspace: vi.fn() },
  ApiError: class ApiError extends Error { recoveryHint?: string }
}));

vi.mock('../workstream/HarnessSettingsSection', () => ({ HarnessSettingsSection: () => null }));
// The Integrations tab reads the settings of Headless. This server holds no source.
const harness = vi.hoisted(() => ({ client: { settings: () => Promise.resolve({ revision: 1, sources: [], workspaces: [] }) }, refresh: () => Promise.resolve() }));
vi.mock('../workstream/useBoardHarness', () => ({ useBoardHarness: () => harness }));

const workspace = {
  id: 'workspace-1',
  name: 'Discovery',
  path: '/repos/discovery',
  baselineBranch: 'main',
  sources: ['plans', 'docs'],
  createdAt: '2026-01-01T00:00:00Z',
  jira: { deploymentType: 'cloud' as const, baseUrl: 'https://example.atlassian.net', projectKey: 'DI', accountEmail: 'user@example.com', tokenEnvVar: 'JIRA_TOKEN' }
};

describe('workspace detail settings', () => {
  beforeEach(() => {
    vi.mocked(api.workspaceHealth).mockImplementation(() => new Promise(() => undefined));
  });
  afterEach(() => vi.restoreAllMocks());

  it('opens the settings file from the header, beside Scan', () => {
    vi.mocked(api.systemConfigPaths).mockImplementation(() => new Promise(() => undefined));
    render(<WorkspacesPage workspaces={[workspace]} onChanged={vi.fn()} />);
    const heading = screen.getByRole('button', { name: 'Remove' }).closest('header') as HTMLElement;
    expect([...heading.querySelectorAll('button')].map((button) => button.textContent?.trim())).toEqual(['Export settings', 'Import settings', 'Scan', 'Remove']);
  });

  it('shows the workspace header on Overview only', () => {
    vi.mocked(api.systemConfigPaths).mockImplementation(() => new Promise(() => undefined));
    render(<WorkspacesPage workspaces={[workspace]} onChanged={vi.fn()} />);
    for (const tab of ['Health', 'Integrations', 'AI and headless']) {
      fireEvent.click(screen.getByRole('tab', { name: tab }));
      expect(screen.queryByRole('button', { name: 'Export settings' })).not.toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    expect(screen.getByRole('button', { name: 'Export settings' })).toBeInTheDocument();
  });

  it('keeps overview focused on general and sources while health has its own tab', async () => {
    vi.mocked(api.systemConfigPaths).mockImplementation(() => new Promise(() => undefined));
    render(<WorkspacesPage workspaces={[workspace]} onChanged={vi.fn()} />);

    expect(screen.getByRole('tab', { name: 'Health' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Sources' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'General' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Sources' })).toHaveAttribute('aria-expanded', 'true');
    const heading = screen.getByRole('button', { name: 'Remove' }).closest('header');
    expect(heading).toHaveClass('workspace-detail-heading');
    expect(screen.queryByText('Connect Jira')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Configure structure' })).toHaveLength(2);
    expect(screen.getByText('docs')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sources' }));
    expect(screen.queryByText('docs')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Health' }));
    expect(screen.getByLabelText('Workspace health')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Integrations' }));
    expect(await screen.findByText('DI · Cloud')).toBeInTheDocument();
    const jiraCard = within(document.getElementById('integration-jira') as HTMLElement);
    expect(jiraCard.getByText('Connected')).toBeInTheDocument();
    expect(jiraCard.getByRole('button', { name: 'Edit the connection of Jira' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'This workspace' })).toBeInTheDocument();
  });

  it('guards tab navigation while a settings draft is open', () => {
    vi.mocked(api.systemConfigPaths).mockImplementation(() => new Promise(() => undefined));
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<WorkspacesPage workspaces={[workspace]} onChanged={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Edit general' }));
    fireEvent.change(screen.getByLabelText('Workspace Name'), { target: { value: 'Changed' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Integrations' }));

    expect(window.confirm).toHaveBeenCalledWith('Discard unsaved workspace changes?');
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByDisplayValue('Changed')).toBeInTheDocument();
  });

  it('supports arrow-key navigation between settings tabs', () => {
    vi.mocked(api.systemConfigPaths).mockImplementation(() => new Promise(() => undefined));
    render(<WorkspacesPage workspaces={[workspace]} onChanged={vi.fn()} />);

    fireEvent.keyDown(screen.getByRole('tab', { name: 'Overview' }), { key: 'ArrowRight' });

    expect(screen.getByRole('tab', { name: 'Health' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Health' }), { key: 'ArrowRight' });

    expect(screen.getByRole('tab', { name: 'Integrations' })).toHaveAttribute('aria-selected', 'true');
  });

  it('unfolds the settings of Knowledge in place, and no editor replaces the tab', async () => {
    vi.mocked(api.systemConfigPaths).mockImplementation(() => new Promise(() => undefined));
    render(<WorkspacesPage workspaces={[workspace]} onChanged={vi.fn()} />);

    fireEvent.click(screen.getByRole('tab', { name: 'Integrations' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Unfold Knowledge' }));

    expect(screen.getByLabelText('Knowledge Wiki detection')).toBeInTheDocument();
    expect(screen.queryByText('Runtime tests')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
    expect(document.getElementById('integration-jira')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Fold Knowledge' }));
    expect(screen.queryByLabelText('Knowledge Wiki detection')).not.toBeInTheDocument();
  });

  it('asks before a person leaves the Integrations tab with changes', async () => {
    vi.mocked(api.systemConfigPaths).mockImplementation(() => new Promise(() => undefined));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<WorkspacesPage workspaces={[workspace]} onChanged={vi.fn()} />);

    fireEvent.click(screen.getByRole('tab', { name: 'Integrations' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit the connection of Jira' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Jira project key' }), { target: { value: 'OPS' } });
    expect(screen.getByText('Changes not saved')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));

    expect(confirm).toHaveBeenCalledWith('Discard unsaved workspace changes?');
    expect(screen.getByRole('tab', { name: 'Integrations' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('textbox', { name: 'Jira project key' })).toHaveValue('OPS');

    // After Undo changes the tab holds nothing to lose, and nobody is asked.
    fireEvent.click(screen.getByRole('button', { name: 'Undo changes' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  });

  it('keeps the tab in place while its save runs, so no call goes on behind a person who left', async () => {
    vi.mocked(api.systemConfigPaths).mockImplementation(() => new Promise(() => undefined));
    let answer: (value: typeof workspace) => void = () => undefined;
    vi.mocked(api.updateWorkspace).mockImplementation(() => new Promise((resolve) => { answer = resolve as typeof answer; }));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<WorkspacesPage workspaces={[workspace]} onChanged={vi.fn()} />);

    fireEvent.click(screen.getByRole('tab', { name: 'Integrations' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit the connection of Jira' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Jira project key' }), { target: { value: 'OPS' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: 'Saving…' });

    fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByRole('tab', { name: 'Integrations' })).toHaveAttribute('aria-selected', 'true');

    answer({ ...workspace, jira: { ...workspace.jira, projectKey: 'OPS' } });
    await waitFor(() => expect(screen.queryByText('Changes not saved')).not.toBeInTheDocument());
    // The page learns that the save ended one render after the bar goes, so the click is tried until the tab lets go.
    await waitFor(() => {
      fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
      expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    });
    expect(confirm).not.toHaveBeenCalled();
  });

  it('keeps the selection and the draft of the Integrations tab when a person registers another workspace', async () => {
    vi.mocked(api.systemConfigPaths).mockImplementation(() => new Promise(() => undefined));
    const added = { ...workspace, id: 'workspace-2', name: 'new-repo', path: '/repos/new-repo', jira: undefined };
    vi.mocked(api.createWorkspace).mockResolvedValue({ workspace: added, operationLog: '' } as never);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { rerender } = render(<WorkspacesPage workspaces={[workspace]} onChanged={vi.fn()} />);

    fireEvent.click(screen.getByRole('tab', { name: 'Integrations' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit the connection of Jira' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Jira project key' }), { target: { value: 'OPS' } });

    fireEvent.click(screen.getByRole('button', { name: 'Add workspace' }));
    fireEvent.change(screen.getByLabelText('Local Path'), { target: { value: '/repos/new-repo' } });
    fireEvent.click(screen.getByRole('button', { name: /Next: Jira/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Register workspace' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add workspace' })).not.toBeInTheDocument());
    rerender(<WorkspacesPage workspaces={[workspace, added]} onChanged={vi.fn()} />);

    // No question was asked, so the draft must still be there.
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByRole('tab', { name: 'Integrations' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('textbox', { name: 'Jira project key' })).toHaveValue('OPS');
    expect(screen.getByText('Changes not saved')).toBeInTheDocument();
  });

  it('shows runtime and verification tabs with automation settings grouped under verification', async () => {
    vi.mocked(api.systemConfigPaths).mockImplementation(() => new Promise(() => undefined));
    render(<WorkspacesPage workspaces={[workspace]} onChanged={vi.fn()} />);

    fireEvent.click(screen.getByRole('tab', { name: 'Integrations' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Unfold Runtime and verification' }));

    expect(screen.getByRole('tab', { name: 'Runtime' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Verification' })).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Runtime' }));
    expect(screen.getByRole('radiogroup', { name: 'Runtime type' })).toBeInTheDocument();
    expect(screen.queryByText('Automation repository')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Verification' }));

    expect(screen.getByRole('tab', { name: 'Verification' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Automation repository')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Runtime type' })).not.toBeInTheDocument();
  });

  it('reveals repository settings after location and keeps Jira in optional step two', () => {
    vi.mocked(api.systemConfigPaths).mockImplementation(() => new Promise(() => undefined));
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<WorkspacesPage workspaces={[workspace]} onChanged={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Add workspace' }));
    expect(screen.queryByLabelText('Workspace Name')).not.toBeInTheDocument();
    expect(screen.queryByText('Base Branch')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Jira integration' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Local Path'), { target: { value: '/repos/new-repo' } });
    expect(screen.getByLabelText('Workspace Name')).toHaveValue('new-repo');
    fireEvent.change(screen.getByLabelText('Workspace Name'), { target: { value: 'Editable name' } });
    fireEvent.click(screen.getByRole('button', { name: /Next: Jira/ }));
    expect(screen.getByRole('checkbox', { name: 'Jira integration' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Register workspace' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close add workspace' }));

    expect(window.confirm).toHaveBeenCalledWith('Discard this workspace registration draft?');
    expect(screen.getByRole('dialog', { name: 'Add workspace' })).toBeInTheDocument();
  });

  it('reveals clone settings only after a remote URL is provided', () => {
    vi.mocked(api.systemConfigPaths).mockImplementation(() => new Promise(() => undefined));
    render(<WorkspacesPage workspaces={[workspace]} onChanged={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Add workspace' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Remote Git URL' }));
    expect(screen.queryByText('Clone Root')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Remote Git URL'), { target: { value: 'git@bitbucket.org:team/remote-repo.git' } });

    expect(screen.getByLabelText('Workspace Name')).toHaveValue('remote-repo');
    expect(screen.getByText('Clone Root')).toBeInTheDocument();
  });
});
