import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../shared/api';
import { chat } from '../chat/testData';
import { AISessionLaunchDialog } from './AISessionLaunchDialog';

vi.mock('../../shared/api', () => ({ api: {
  aiSettings: vi.fn(), aiCapabilities: vi.fn(), aiProviderCapabilities: vi.fn(), aiPresets: vi.fn(), aiSessionEligibility: vi.fn(), launchAISession: vi.fn(), launchWorkspaceAISession: vi.fn(), startEmbeddedAISession: vi.fn(), startEmbeddedWorkspaceAISession: vi.fn(), jiraIssue: vi.fn(), cardPrompt: vi.fn(), createChat: vi.fn(), sendChatMessage: vi.fn()
} }));

function mockOptions(cardContextAvailable = true) {
  vi.mocked(api.aiSettings).mockResolvedValue({
    defaultProvider: 'codex', defaultTerminal: 'terminal',
    providers: { codex: { enabled: true, executable: 'codex', args: [] } },
    terminals: { terminal: { enabled: true, executable: '/Terminal.app', args: [] } }
  });
  vi.mocked(api.aiCapabilities).mockResolvedValue([
    { id: 'codex', kind: 'provider', detected: true, configured: true, executable: '/bin/codex' },
    { id: 'terminal', kind: 'terminal', detected: true, configured: true, executable: '/Terminal.app' }
  ]);
  vi.mocked(api.aiPresets).mockResolvedValue([
    { id: 'implementation-plan', name: 'Create implementation plan', prompt: 'Create a plan', contextMode: 'card_context' },
    { id: 'test-scenarios', name: 'Create test scenarios', prompt: 'Create scenarios', contextMode: 'card_context' }
  ]);
  vi.mocked(api.aiProviderCapabilities).mockResolvedValue({
    provider: 'codex',
    skills: [{ id: 'implementation-planning', name: 'Implementation planning', kind: 'skill', description: 'Focus on concrete implementation steps.', provider: 'codex', scope: 'workspace', sourcePath: '.codex/skills/implementation-planning.md' }],
    agents: [{ id: 'reviewer', name: 'Reviewer', kind: 'agent', description: 'Focus on review.', provider: 'codex', scope: 'global', sourcePath: '.codex/agents/reviewer.md' }],
    supportsNativeSelection: false,
    supportsPromptFallback: true
  });
  vi.mocked(api.aiSessionEligibility).mockResolvedValue({ editable: cardContextAvailable, cardContextAvailable, missing: cardContextAvailable ? [] : ['editable working-tree item'] });
  vi.mocked(api.jiraIssue).mockResolvedValue({ state: 'not_configured', message: 'Jira is not configured for this workspace.' });
}

function capability(id: string, name: string, scope: 'workspace' | 'global' = 'workspace') {
  return { id, name, kind: 'skill' as const, description: '', provider: 'codex', scope, sourcePath: `.codex/${scope === 'workspace' ? 'skills' : 'agents'}/${id}.md` };
}

describe('AISessionLaunchDialog', () => {
  afterEach(() => vi.clearAllMocks());

  it('provides card context without implementation readiness', async () => {
    mockOptions();
    vi.mocked(api.launchAISession).mockResolvedValue({ accepted: true, provider: 'codex', terminal: 'terminal', contextMode: 'card_context', startedAt: '2026-07-02T00:00:00Z' });
    const onClose = vi.fn();
    render(<AISessionLaunchDialog itemId="item-1" onClose={onClose} onLaunched={vi.fn()} />);
    expect(await screen.findByText(/selected card path will be provided/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open session' }));
    await waitFor(() => expect(api.launchAISession).toHaveBeenCalledWith('item-1', { provider: 'codex', terminal: 'terminal', contextMode: 'card_context', surface: 'external', presetId: 'implementation-plan', promptDraft: 'Create a plan', selectedSkills: undefined, selectedAgents: undefined }));
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps the dialog open and reports launch errors', async () => {
    mockOptions();
    vi.mocked(api.launchAISession).mockRejectedValue(new Error('Terminal missing'));
    render(<AISessionLaunchDialog itemId="item-1" onClose={vi.fn()} onLaunched={vi.fn()} />);
    await screen.findByText(/selected card path/i);
    fireEvent.click(screen.getByRole('button', { name: 'Open session' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Terminal missing');
  });

  it('prevents duplicate launch submissions', async () => {
    mockOptions();
    let resolveLaunch!: (value: { accepted: true; provider: string; terminal: string; contextMode: 'card_context'; startedAt: string }) => void;
    vi.mocked(api.launchAISession).mockReturnValue(new Promise((resolve) => { resolveLaunch = resolve; }));
    render(<AISessionLaunchDialog itemId="item-1" onClose={vi.fn()} onLaunched={vi.fn()} />);
    await screen.findByText(/selected card path/i);
    fireEvent.click(screen.getByRole('button', { name: 'Open session' }));
    expect(screen.getByRole('button', { name: 'Opening...' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Opening...' }));
    expect(api.launchAISession).toHaveBeenCalledTimes(1);
    await act(async () => resolveLaunch({ accepted: true, provider: 'codex', terminal: 'terminal', contextMode: 'card_context', startedAt: '2026-07-02T00:00:00Z' }));
  });

  it('allows workspace-only sessions when card context is unavailable', async () => {
    mockOptions(false);
    vi.mocked(api.launchAISession).mockResolvedValue({ accepted: true, provider: 'codex', terminal: 'terminal', contextMode: 'workspace_only', startedAt: '2026-07-02T00:00:00Z' });
    render(<AISessionLaunchDialog itemId="snapshot" onClose={vi.fn()} onLaunched={vi.fn()} />);
    fireEvent.click(await screen.findByLabelText(/workspace only/i));
    expect(screen.getByText(/no card context will be injected/i)).toBeInTheDocument();
    expect(screen.queryByText(/selected card path will be provided/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open session' }));
    await waitFor(() => expect(api.launchAISession).toHaveBeenCalledWith('snapshot', { provider: 'codex', terminal: 'terminal', contextMode: 'workspace_only', surface: 'external', presetId: 'implementation-plan', promptDraft: 'Create a plan', selectedSkills: undefined, selectedAgents: undefined }));
  });

	const withClaude = () => {
		mockOptions();
		vi.mocked(api.aiSettings).mockResolvedValue({ defaultProvider: 'claude', defaultTerminal: 'terminal', providers: { codex: { enabled: true, executable: 'codex', args: [] }, claude: { enabled: true, executable: 'claude', args: [] } }, terminals: {} });
		vi.mocked(api.aiCapabilities).mockResolvedValue(['codex', 'claude'].map((id) => ({ id, kind: 'provider' as const, detected: true, configured: true, executable: id })));
		vi.mocked(api.cardPrompt).mockResolvedValue({ workspaceId: 'w1', itemKey: 'KS-1', prompt: 'The card is at plans/KS-1. Create a plan' });
		vi.mocked(api.createChat).mockResolvedValue(chat('c1'));
		vi.mocked(api.sendChatMessage).mockResolvedValue(chat('c1', { state: 'answering' }));
	};

	it('offers a chat for Claude Code and a terminal for every provider', async () => {
		withClaude();
		const onChatStarted = vi.fn();
		const onLaunched = vi.fn();
		render(<AISessionLaunchDialog itemId="item-1" onClose={vi.fn()} onLaunched={onLaunched} onChatStarted={onChatStarted} />);
		fireEvent.click(await screen.findByRole('radio', { name: /^Chat/ }));
		fireEvent.change(screen.getByLabelText('AI provider'), { target: { value: 'codex' } });
		expect(screen.queryByRole('radio', { name: /^Chat/ })).not.toBeInTheDocument();
		expect(screen.getByRole('radio', { name: 'Embedded terminal' })).toBeChecked();
		fireEvent.change(screen.getByLabelText('AI provider'), { target: { value: 'claude' } });
		expect(screen.getByRole('radio', { name: /^Chat/ })).toBeChecked();
		// A chat needs no terminal of the machine, but it needs a message.
		fireEvent.click(screen.getByLabelText(/workspace only/i));
		fireEvent.change(screen.getByLabelText('Prompt'), { target: { value: '' } });
		expect(screen.getByText(/A chat starts with a message/)).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Open session' })).toBeDisabled();
		fireEvent.click(screen.getByLabelText(/selected card/i));
		fireEvent.click(screen.getByRole('button', { name: 'Open session' }));
		await waitFor(() => expect(onChatStarted).toHaveBeenCalledWith(chat('c1', { state: 'answering' }), expect.objectContaining({ provider: 'claude', surface: 'chat', contextMode: 'card_context' })));
		expect(api.createChat).toHaveBeenCalledWith({ workspaceId: 'w1', itemKey: 'KS-1', level: 'ask' });
		expect(api.sendChatMessage).toHaveBeenCalledWith('c1', 'The card is at plans/KS-1. Create a plan');
		expect(onLaunched).not.toHaveBeenCalled();
	});

	it('offers no chat where its opener shows none', async () => {
		withClaude();
		render(<AISessionLaunchDialog itemId="item-1" preference={{ provider: 'claude', terminal: 'terminal', contextMode: 'card_context', surface: 'chat' }} onClose={vi.fn()} onLaunched={vi.fn()} />);
		expect(await screen.findByRole('radio', { name: 'Embedded terminal' })).toBeChecked();
		expect(screen.queryByRole('radio', { name: /^Chat/ })).not.toBeInTheDocument();
	});

	it('opens on the first preset when the saved one is no longer offered', async () => {
		mockOptions();
		render(<AISessionLaunchDialog itemId="item-1" preference={{ provider: 'codex', terminal: 'terminal', contextMode: 'card_context', presetId: 'technical-design' }} onClose={vi.fn()} onLaunched={vi.fn()} />);
		await screen.findByText(/selected card path/i);
		expect(screen.getByLabelText('AI prompt')).toHaveValue('implementation-plan');
		expect(screen.getByLabelText('Prompt')).toHaveValue('Create a plan');
	});

  it('passes a free prompt when selected', async () => {
    mockOptions();
    vi.mocked(api.launchAISession).mockResolvedValue({ accepted: true, provider: 'codex', terminal: 'terminal', contextMode: 'card_context', startedAt: '2026-07-02T00:00:00Z' });
    render(<AISessionLaunchDialog itemId="item-1" onClose={vi.fn()} onLaunched={vi.fn()} />);
    await screen.findByText(/selected card path/i);
    fireEvent.change(screen.getByLabelText('AI prompt'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Prompt'), { target: { value: 'Use the Jira context first.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open session' }));
    await waitFor(() => expect(api.launchAISession).toHaveBeenCalledWith('item-1', { provider: 'codex', terminal: 'terminal', contextMode: 'card_context', surface: 'external', presetId: undefined, promptDraft: 'Use the Jira context first.', selectedSkills: undefined, selectedAgents: undefined }));
  });

	it('fetches the Jira ticket description into the prompt when selected', async () => {
		mockOptions();
		vi.mocked(api.jiraIssue).mockResolvedValue({ state: 'available', issue: { key: 'DI-170', summary: 'Search', status: 'Open', description: 'Remote Jira description', issueType: 'Story', labels: [], browserUrl: 'https://jira/browse/DI-170', attachments: [] } });
		vi.mocked(api.launchAISession).mockResolvedValue({ accepted: true, provider: 'codex', terminal: 'terminal', contextMode: 'card_context', startedAt: '2026-07-02T00:00:00Z' });
		render(<AISessionLaunchDialog itemId="item-1" onClose={vi.fn()} onLaunched={vi.fn()} />);
		await screen.findByText(/selected card path/i);
		fireEvent.click(screen.getByLabelText(/fetch jira ticket description/i));
		await waitFor(() => expect((screen.getByLabelText('Prompt') as HTMLTextAreaElement).value).toContain('Remote Jira description'));
		fireEvent.click(screen.getByRole('button', { name: 'Open session' }));
		await waitFor(() => expect(api.launchAISession).toHaveBeenCalledWith('item-1', expect.objectContaining({
			promptDraft: expect.stringContaining('Remote Jira description'),
			includeJiraDescription: true
		})));
	});

	it('removes the fetched Jira description when the Jira option is unchecked', async () => {
		mockOptions();
		vi.mocked(api.jiraIssue).mockResolvedValue({ state: 'available', issue: { key: 'DI-170', summary: 'Search', status: 'Open', description: 'Remote Jira description', issueType: 'Story', labels: [], browserUrl: 'https://jira/browse/DI-170', attachments: [] } });
		render(<AISessionLaunchDialog itemId="item-1" onClose={vi.fn()} onLaunched={vi.fn()} />);
		await screen.findByText(/selected card path/i);
		const jiraOption = screen.getByLabelText(/fetch jira ticket description/i);
		fireEvent.click(jiraOption);
		await waitFor(() => expect((screen.getByLabelText('Prompt') as HTMLTextAreaElement).value).toContain('Remote Jira description'));
		expect(screen.queryByRole('button', { name: /use preset text again/i })).not.toBeInTheDocument();
		fireEvent.click(jiraOption);
		await waitFor(() => expect((screen.getByLabelText('Prompt') as HTMLTextAreaElement).value).not.toContain('Remote Jira description'));
		expect(screen.getByLabelText('Prompt')).toHaveValue('Create a plan');
	});

	it('empties the prompt and stops fetching Jira when Free prompt is chosen', async () => {
		mockOptions();
		vi.mocked(api.jiraIssue).mockResolvedValue({ state: 'available', issue: { key: 'DI-170', summary: 'Search', status: 'Open', description: 'Remote Jira description', issueType: 'Story', labels: [], browserUrl: 'https://jira/browse/DI-170', attachments: [] } });
		render(<AISessionLaunchDialog itemId="item-1" onClose={vi.fn()} onLaunched={vi.fn()} />);
		await screen.findByText(/selected card path/i);
		const jiraOption = screen.getByLabelText(/fetch jira ticket description/i);
		fireEvent.click(jiraOption);
		await waitFor(() => expect((screen.getByLabelText('Prompt') as HTMLTextAreaElement).value).toContain('Remote Jira description'));
		fireEvent.change(screen.getByLabelText('Prompt'), { target: { value: 'My own words' } });
		fireEvent.change(screen.getByLabelText('AI prompt'), { target: { value: '' } });
		expect(screen.getByLabelText('Prompt')).toHaveValue('');
		expect(jiraOption).not.toBeChecked();
		fireEvent.change(screen.getByLabelText('AI prompt'), { target: { value: 'test-scenarios' } });
		expect(screen.getByLabelText('Prompt')).toHaveValue('Create scenarios');
		expect(jiraOption).not.toBeChecked();
	});

	it('starts an embedded session without requiring an external terminal', async () => {
		mockOptions();
		vi.mocked(api.startEmbeddedAISession).mockResolvedValue({ session: { id: 'session-1', itemId: 'item-1', workspaceId: 'workspace-1', provider: 'codex', intent: 'card_context', state: 'running', startedAt: '2026-07-03T00:00:00Z' }, grant: { sessionId: 'session-1', token: 'secret', expiresAt: '2026-07-03T00:01:00Z' } });
		const launched = vi.fn();
		render(<AISessionLaunchDialog itemId="item-1" onClose={vi.fn()} onLaunched={launched} />);
		expect(await screen.findByLabelText('Integrated terminal')).toBeChecked();
		fireEvent.click(screen.getByLabelText('Embedded terminal'));
		expect(screen.queryByLabelText('Terminal')).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Open session' }));
		await waitFor(() => expect(api.startEmbeddedAISession).toHaveBeenCalledWith('item-1', { provider: 'codex', contextMode: 'card_context', presetId: 'implementation-plan', promptDraft: 'Create a plan', selectedSkills: undefined, selectedAgents: undefined, columns: 80, rows: 24 }));
		expect(launched).toHaveBeenCalledWith(expect.objectContaining({ session: expect.objectContaining({ id: 'session-1' }) }), expect.objectContaining({ surface: 'embedded' }));
	});

	it('starts a workspace-root embedded session without card context', async () => {
		mockOptions();
		vi.mocked(api.startEmbeddedWorkspaceAISession).mockResolvedValue({ session: { id: 'session-1', itemId: '', workspaceId: 'workspace-1', provider: 'codex', intent: 'workspace_only', state: 'running', startedAt: '2026-07-03T00:00:00Z' }, grant: { sessionId: 'session-1', token: 'secret', expiresAt: '2026-07-03T00:01:00Z' } });
		render(<AISessionLaunchDialog workspaceTarget={{ workspaceId: 'workspace-1' }} onClose={vi.fn()} onLaunched={vi.fn()} />);
		expect(await screen.findByText(/workspace root/i)).toBeInTheDocument();
		expect(screen.queryByText('Selected card — provide its path and related documents')).not.toBeInTheDocument();
		fireEvent.click(screen.getByLabelText('Embedded terminal'));
		fireEvent.click(screen.getByRole('button', { name: 'Open session' }));
		await waitFor(() => expect(api.startEmbeddedWorkspaceAISession).toHaveBeenCalledWith('workspace-1', expect.objectContaining({ contextMode: 'workspace_only', contextPath: '' })));
	});

	it('preserves embedded launch guards supplied by a canvas', async () => {
		mockOptions();
		vi.mocked(api.startEmbeddedAISession).mockResolvedValue({ session: { id: 'session-1', itemId: 'item-1', workspaceId: 'workspace-1', provider: 'codex', intent: 'card_context', state: 'running', startedAt: '2026-07-03T00:00:00Z' }, grant: { sessionId: 'session-1', token: 'secret', expiresAt: '2026-07-03T00:01:00Z' } });
		render(<AISessionLaunchDialog itemId="item-1" embeddedLaunchGuards={{ expectedWorkspaceId: 'workspace-1', expectedBranch: 'main', observedCommit: 'abc123', idempotencyKey: 'canvas-launch-1' }} onClose={vi.fn()} onLaunched={vi.fn()} />);
		fireEvent.click(await screen.findByLabelText('Embedded terminal'));
		fireEvent.click(screen.getByRole('button', { name: 'Open session' }));
		await waitFor(() => expect(api.startEmbeddedAISession).toHaveBeenCalledWith('item-1', expect.objectContaining({ expectedWorkspaceId: 'workspace-1', expectedBranch: 'main', observedCommit: 'abc123', idempotencyKey: 'canvas-launch-1' })));
	});

	it('includes selected provider capabilities in the launch payload', async () => {
		mockOptions();
		vi.mocked(api.launchAISession).mockResolvedValue({ accepted: true, provider: 'codex', terminal: 'terminal', contextMode: 'card_context', startedAt: '2026-07-02T00:00:00Z' });
		render(<AISessionLaunchDialog itemId="item-1" onClose={vi.fn()} onLaunched={vi.fn()} />);
		await screen.findByText(/selected card path/i);
		fireEvent.click(await screen.findByRole('button', { name: /skills/i }));
		await screen.findByText('.codex/skills/implementation-planning.md');
		fireEvent.click(screen.getByRole('checkbox', { name: /Implementation planning/i }));
		fireEvent.click(screen.getByRole('button', { name: /agents/i }));
		fireEvent.click(screen.getAllByRole('tab', { name: /global/i })[1]);
		fireEvent.click(screen.getByRole('checkbox', { name: /Reviewer/i }));
		expect(screen.getByLabelText('Selected skills')).toHaveTextContent('Implementation planning');
		expect(screen.getByLabelText('Selected agents')).toHaveTextContent('Reviewer');
		expect(screen.getByText('.codex/skills/implementation-planning.md')).toBeInTheDocument();
		expect(screen.getByText('.codex/agents/reviewer.md')).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Open session' }));
		await waitFor(() => expect(api.launchAISession).toHaveBeenCalledWith('item-1', { provider: 'codex', terminal: 'terminal', contextMode: 'card_context', surface: 'external', presetId: 'implementation-plan', promptDraft: 'Create a plan', selectedSkills: ['implementation-planning'], selectedAgents: ['reviewer'] }));
	});

	it('does not preselect provider capabilities from saved preferences', async () => {
		mockOptions();
		render(<AISessionLaunchDialog itemId="item-1" preference={{ provider: 'codex', terminal: 'terminal', contextMode: 'card_context', selectedSkills: ['implementation-planning'], selectedAgents: ['reviewer'] }} onClose={vi.fn()} onLaunched={vi.fn()} />);
		fireEvent.click(await screen.findByRole('button', { name: /skills/i }));
		expect(await screen.findByRole('checkbox', { name: /Implementation planning/i })).not.toBeChecked();
		fireEvent.click(screen.getByRole('button', { name: /agents/i }));
		fireEvent.click(screen.getAllByRole('tab', { name: /global/i })[1]);
		expect(screen.getByRole('checkbox', { name: /Reviewer/i })).not.toBeChecked();
	});

	it('allows deselecting chosen capabilities from summary badges', async () => {
		mockOptions();
		render(<AISessionLaunchDialog itemId="item-1" onClose={vi.fn()} onLaunched={vi.fn()} />);
		fireEvent.click(await screen.findByRole('button', { name: /skills/i }));
		await screen.findByRole('checkbox', { name: /Implementation planning/i });
		fireEvent.click(screen.getByRole('checkbox', { name: /Implementation planning/i }));
		expect(screen.getByLabelText('Selected skills')).toHaveTextContent('Implementation planning');
		fireEvent.click(screen.getByRole('button', { name: 'Remove Implementation planning' }));
		expect(screen.queryByLabelText('Selected skills')).not.toBeInTheDocument();
		expect(screen.getByRole('checkbox', { name: /Implementation planning/i })).not.toBeChecked();
	});

	it('filters capability rows and supports bulk selection', async () => {
		mockOptions();
		vi.mocked(api.aiProviderCapabilities).mockResolvedValue({
			provider: 'codex',
			skills: [
				capability('implementation-planning', 'Implementation planning'),
				capability('technical-design', 'Technical design'),
				capability('test-scenarios', 'Test scenarios', 'global')
			],
			agents: [],
			supportsNativeSelection: false,
			supportsPromptFallback: true
		});
		render(<AISessionLaunchDialog itemId="item-1" onClose={vi.fn()} onLaunched={vi.fn()} />);
		fireEvent.click(await screen.findByRole('button', { name: /skills/i }));
		await screen.findByText('Technical design');
		fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
		expect(screen.getByRole('checkbox', { name: /Implementation planning/i })).toBeChecked();
		expect(screen.getByLabelText('Selected skills')).toHaveTextContent('Implementation planning');
		expect(screen.getByLabelText('Selected skills')).toHaveTextContent('Technical design');
		fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
		fireEvent.change(screen.getByLabelText(/filter skills/i), { target: { value: 'design' } });
		expect(screen.getByText('Technical design')).toBeInTheDocument();
		expect(screen.queryByText('Implementation planning')).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
		expect(screen.getByRole('checkbox', { name: /Technical design/i })).toBeChecked();
		fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
		expect(screen.getByRole('checkbox', { name: /Technical design/i })).not.toBeChecked();
		fireEvent.change(screen.getByLabelText(/filter skills/i), { target: { value: '' } });
		fireEvent.click(screen.getAllByRole('tab', { name: /global/i })[0]);
		expect(screen.getByText('Test scenarios')).toBeInTheDocument();
	});

	it('collapses long capability lists until expanded', async () => {
		mockOptions();
		vi.mocked(api.aiProviderCapabilities).mockResolvedValue({
			provider: 'codex',
			skills: [
				capability('skill-1', 'Skill 1'),
				capability('skill-2', 'Skill 2'),
				capability('skill-3', 'Skill 3'),
				capability('skill-4', 'Skill 4'),
				capability('skill-5', 'Skill 5'),
				capability('skill-6', 'Skill 6'),
				capability('skill-7', 'Skill 7')
			],
			agents: [],
			supportsNativeSelection: false,
			supportsPromptFallback: true
		});
		render(<AISessionLaunchDialog itemId="item-1" onClose={vi.fn()} onLaunched={vi.fn()} />);
		fireEvent.click(await screen.findByRole('button', { name: /skills/i }));
		await screen.findByText('Skill 6');
		expect(screen.queryByText('Skill 7')).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Show 1 more' }));
		expect(screen.getByText('Skill 7')).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Show less' }));
		expect(screen.queryByText('Skill 7')).not.toBeInTheDocument();
	});

	it('collapses and expands capability sections', async () => {
		mockOptions();
		render(<AISessionLaunchDialog itemId="item-1" onClose={vi.fn()} onLaunched={vi.fn()} />);
		expect(screen.queryByLabelText(/filter skills/i)).not.toBeInTheDocument();
		fireEvent.click(await screen.findByRole('button', { name: /skills/i }));
		expect(screen.getByLabelText(/filter skills/i)).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: /skills/i }));
		expect(screen.queryByLabelText(/filter skills/i)).not.toBeInTheDocument();
	});

	it('locks an E2E launch to the returned result path and discovered workspace skill ID', async () => {
		mockOptions();
		vi.mocked(api.aiProviderCapabilities).mockResolvedValue({
			provider: 'codex',
			skills: [{ ...capability('workspace-skill-17', 'E2E testing'), sourcePath: '.codex/skills/e2e-testing/SKILL.md' }],
			agents: [],
			supportsNativeSelection: false,
			supportsPromptFallback: true
		});
		vi.mocked(api.launchWorkspaceAISession).mockResolvedValue({ accepted: true, provider: 'codex', terminal: 'terminal', contextMode: 'workspace_only', startedAt: '2026-07-02T00:00:00Z' });
		render(<AISessionLaunchDialog
			workspaceTarget={{ workspaceId: 'workspace-1', contextPath: 'plans/platform/PM-036/automation/scenario-01.md' }}
			e2eRunbook={{ title: 'Quality journey', path: 'plans/platform/PM-036/automation/scenario-01.md', resultPath: 'plans/platform/PM-036/automation/results/latest.md', source: 'plan' }}
			onClose={vi.fn()}
			onLaunched={vi.fn()}
		/>);
		expect(await screen.findByText(/required skill ready/i)).toHaveTextContent('E2E testing');
		expect(api.aiProviderCapabilities).toHaveBeenCalledWith('codex', expect.objectContaining({ workspaceId: 'workspace-1', signal: expect.any(AbortSignal) }));
		expect(screen.getByLabelText('Prompt')).toHaveValue('Execute the E2E runbook at plans/platform/PM-036/automation/scenario-01.md. Use the e2e-testing skill, request missing runtime inputs, and record the result at plans/platform/PM-036/automation/results/latest.md.');
		expect(screen.getByLabelText('Prompt')).toBeDisabled();
		fireEvent.click(screen.getByRole('button', { name: 'Open session' }));
		await waitFor(() => expect(api.launchWorkspaceAISession).toHaveBeenCalledWith('workspace-1', expect.objectContaining({
			contextMode: 'workspace_only',
			contextPath: 'plans/platform/PM-036/automation/scenario-01.md',
			selectedSkills: ['workspace-skill-17'],
			promptDraft: expect.stringContaining('plans/platform/PM-036/automation/results/latest.md')
		})));
	});

	it('blocks E2E launch when the provider lacks the required workspace skill', async () => {
		mockOptions();
		render(<AISessionLaunchDialog
			workspaceTarget={{ workspaceId: 'workspace-1', contextPath: 'plans/platform/PM-036/automation/scenario-01.md' }}
			e2eRunbook={{ title: 'Quality journey', path: 'plans/platform/PM-036/automation/scenario-01.md', resultPath: 'plans/platform/PM-036/automation/results/latest.md', source: 'plan' }}
			onClose={vi.fn()}
			onLaunched={vi.fn()}
		/>);
		expect(await screen.findByText(/does not expose the required/i)).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Open session' })).toBeDisabled();
	});
});
