import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AISessionLaunchResult } from '../../lib/types';
import { api } from '../../shared/api';
import { AISessionLaunchControl } from './AISessionLaunchControl';
import { openRuntimeContext, RuntimeContextProvider } from '../../app/runtimeCapabilities';
import { startCardChat } from '../chat/chatSessions';
import { chat } from '../chat/testData';
import { openEmbeddedSession, showChatWindow } from './terminalSessions';

vi.mock('../../shared/api', () => ({ api: { launchAISession: vi.fn(), startEmbeddedAISession: vi.fn(), cancelEmbeddedAISession: vi.fn() } }));
vi.mock('./terminalSessions', () => ({ openEmbeddedSession: vi.fn(), showChatWindow: vi.fn(), chatRecordId: (id: string) => `chat-${id}` }));
vi.mock('../chat/chatSessions', () => ({ startCardChat: vi.fn() }));
vi.mock('./AISessionLaunchDialog', () => ({
	AISessionLaunchDialog: ({ onLaunched }: { onLaunched: (result: AISessionLaunchResult, input: AISessionLaunchResult) => void }) => <button onClick={() => onLaunched({ accepted: true, provider: 'codex', terminal: 'iterm2', contextMode: 'workspace_only', startedAt: '2026-07-02T00:00:00Z' }, { accepted: true, provider: 'codex', terminal: 'iterm2', contextMode: 'workspace_only', surface: 'external', startedAt: '2026-07-02T00:00:00Z' })}>Save test choice</button>
}));

describe('AISessionLaunchControl', () => {
  afterEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it('opens configuration from the tile, then starts the remembered choice from the shortcut', async () => {
    vi.mocked(api.launchAISession).mockResolvedValue({ accepted: true, provider: 'codex', terminal: 'iterm2', contextMode: 'workspace_only', startedAt: '2026-07-02T00:00:00Z' });
    render(<AISessionLaunchControl itemId="item-1" onLaunched={vi.fn()} onError={vi.fn()} />);

    expect(screen.queryByRole('button', { name: /using saved choice/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open AI session' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save test choice' }));
  expect(JSON.parse(localStorage.getItem('kodeStream.aiSession.lastLaunch') ?? 'null')).toEqual({ provider: 'codex', terminal: 'iterm2', contextMode: 'workspace_only', surface: 'external' });
    expect(screen.getByRole('button', { name: 'Start now using saved choice: Codex · iTerm2 · workspace only' })).toHaveAttribute('title', 'Start now with the saved choice: Codex · iTerm2 · workspace only');
    expect(api.launchAISession).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /using saved choice/i }));

    await waitFor(() => expect(api.launchAISession).toHaveBeenCalledWith('item-1', { provider: 'codex', terminal: 'iterm2', contextMode: 'workspace_only', presetId: undefined, promptDraft: undefined, customPrompt: undefined, selectedSkills: undefined, selectedAgents: undefined }));
  });

  it('always opens configuration from the tile, whatever is saved', () => {
    localStorage.setItem('aiSession.lastLaunch', JSON.stringify({ provider: 'claude', terminal: 'wezterm', contextMode: 'card_context' }));
    render(<AISessionLaunchControl itemId="item-1" buttonLabel="Interactive" onLaunched={vi.fn()} onError={vi.fn()} />);

    const tile = screen.getByRole('button', { name: 'Open AI session' });
    expect(tile).toHaveTextContent('InteractiveYou steer it');
    expect(tile).not.toHaveClass('primary');
    fireEvent.click(tile);

    expect(screen.getByRole('button', { name: 'Save test choice' })).toBeInTheDocument();
    expect(api.launchAISession).not.toHaveBeenCalled();
  });

  it('reopens configuration when a remembered launch fails', async () => {
    localStorage.setItem('aiSession.lastLaunch', JSON.stringify({ provider: 'claude', terminal: 'wezterm', contextMode: 'card_context' }));
    vi.mocked(api.launchAISession).mockRejectedValue(new Error('Provider unavailable'));
    const onError = vi.fn();
    render(<AISessionLaunchControl itemId="item-1" onLaunched={vi.fn()} onError={onError} />);

    fireEvent.click(screen.getByRole('button', { name: /using saved choice/i }));

    expect(await screen.findByRole('button', { name: 'Save test choice' })).toBeInTheDocument();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Provider unavailable' }));
  });

	it('opens an embedded session in the window', async () => {
		localStorage.setItem('aiSession.lastLaunch', JSON.stringify({ provider: 'codex', terminal: 'iterm2', contextMode: 'card_context', surface: 'embedded' }));
		const result = { session: { id: 'session-1', itemId: 'item-1', workspaceId: 'ws-1', provider: 'codex', intent: 'card_context' as const, state: 'running' as const, startedAt: '' }, grant: { sessionId: 'session-1', token: 'token', expiresAt: '' } };
		vi.mocked(api.startEmbeddedAISession).mockResolvedValue(result);
		const onLaunched = vi.fn();
		const onOpened = vi.fn();
		render(<AISessionLaunchControl itemId="item-1" onLaunched={onLaunched} onError={vi.fn()} onOpened={onOpened} />);
		fireEvent.click(screen.getByRole('button', { name: /using saved choice/i }));
		await waitFor(() => expect(openEmbeddedSession).toHaveBeenCalledWith(result));
		expect(onOpened).toHaveBeenCalledWith('session-1');
		expect(onLaunched).toHaveBeenCalledWith('Codex opened in its window.');
	});

	it('starts the saved chat on the card and opens it in the window', async () => {
		localStorage.setItem('aiSession.lastLaunch', JSON.stringify({ provider: 'claude', terminal: 'iterm2', contextMode: 'card_context', surface: 'chat', promptDraft: 'Check the plan' }));
		vi.mocked(startCardChat).mockResolvedValue(chat('c1'));
		const onOpened = vi.fn();
		render(<AISessionLaunchControl itemId="item-1" onLaunched={vi.fn()} onError={vi.fn()} onOpened={onOpened} />);
		fireEvent.click(screen.getByRole('button', { name: 'Start now using saved choice: Claude · Chat · selected card · free prompt' }));
		await waitFor(() => expect(showChatWindow).toHaveBeenCalledWith('c1', false));
		expect(startCardChat).toHaveBeenCalledWith('item-1', expect.objectContaining({ provider: 'claude', contextMode: 'card_context', promptDraft: 'Check the plan' }));
		expect(onOpened).toHaveBeenCalledWith('chat-c1');
		expect(api.startEmbeddedAISession).not.toHaveBeenCalled();
	});

	it('opens configuration for a saved chat that the server does not serve', () => {
		localStorage.setItem('aiSession.lastLaunch', JSON.stringify({ provider: 'claude', terminal: 'iterm2', contextMode: 'card_context', surface: 'chat' }));
		render(<RuntimeContextProvider value={{ ...openRuntimeContext, capabilities: { ...openRuntimeContext.capabilities, chat: false } }}><AISessionLaunchControl itemId="item-1" onLaunched={vi.fn()} onError={vi.fn()} /></RuntimeContextProvider>);
		fireEvent.click(screen.getByRole('button', { name: /using saved choice/i }));
		expect(screen.getByRole('button', { name: 'Save test choice' })).toBeInTheDocument();
		expect(startCardChat).not.toHaveBeenCalled();
	});

	it('continues to open configuration when preference storage throws', () => {
		vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } });
		render(<AISessionLaunchControl itemId="item-1" onLaunched={vi.fn()} onError={vi.fn()} />);
		fireEvent.click(screen.getByRole('button', { name: 'Open AI session' }));
		expect(screen.getByRole('button', { name: 'Save test choice' })).toBeInTheDocument();
		vi.unstubAllGlobals();
	});
});
