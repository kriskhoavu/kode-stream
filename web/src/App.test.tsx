import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { closeWindowChat, setWindowMode, showChatWindow } from './features/ai-session/terminalSessions';
import { chat, claudeSession, FakeEventSource } from './features/chat/testData';
import { api } from './shared/api';
import type { WorkspaceConfig } from './lib/types';

vi.mock('./pages/CanvasPage', () => ({
  CanvasPage: ({ workspace, location }: { workspace?: WorkspaceConfig; location?: { view?: string } }) => <div data-testid="canvas-page">{location?.view === 'sessions' ? 'Sessions' : 'Canvas'} for {workspace?.name ?? 'none'}</div>
}));

function workspace(id: string, name: string): WorkspaceConfig {
  return { id, name, path: `/${id}`, baselineBranch: 'main', sources: [], createdAt: '2026-01-01T00:00:00.000Z' };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  window.history.replaceState(null, '', '/workstream');
});

describe('App route transitions', () => {
  it('navigates from quick search, focuses the page, and omits redundant route announcements', async () => {
    vi.stubGlobal('fetch', vi.fn((path: string) => {
      const payload = path.includes('/api/state')
        ? {}
        : path.includes('/api/recent-items')
          ? [{ itemId: 'settings', route: '/settings', title: 'Settings', subtitle: 'Configure Kode Stream' }]
          : [];
      return Promise.resolve(new Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json' } }));
    }));
    window.history.replaceState(null, '', '/workstream');
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: 'Global search' }));
    fireEvent.click(await screen.findByRole('button', { name: /Settings/ }));
    await waitFor(() => expect(document.title).toBe('Settings · Kode Stream'));
    expect(screen.queryByText('Navigated to settings')).not.toBeInTheDocument();
    expect(document.getElementById('app-main')).toHaveFocus();

    window.history.back();
    await waitFor(() => expect(window.location.pathname).toBe('/workstream'));
    await waitFor(() => expect(document.title).toBe('Workstream · Kode Stream'));
    expect(screen.queryByText('Navigated to workstream')).not.toBeInTheDocument();
    expect(document.getElementById('app-main')).toHaveFocus();

    window.history.forward();
    await waitFor(() => expect(window.location.pathname).toBe('/settings'));
    await waitFor(() => expect(document.title).toBe('Settings · Kode Stream'));
    expect(screen.queryByText('Navigated to settings')).not.toBeInTheDocument();
    expect(document.getElementById('app-main')).toHaveFocus();
  });
});

describe('App workspace routing', () => {
	it('restores the URL-selected workspace in the page and header after reload', async () => {
		vi.spyOn(api, 'state').mockResolvedValue({} as never);
		vi.spyOn(api, 'workspaces').mockResolvedValue([workspace('workspace-a', 'Workspace A'), workspace('workspace-b', 'Workspace B')]);
		localStorage.setItem('kodeStream.activeWorkspaceId', 'workspace-a');
		window.history.replaceState(null, '', '/canvas?workspaceId=workspace-b');

		render(<App />);

		expect(await screen.findByTestId('canvas-page')).toHaveTextContent('Canvas for Workspace B');
		expect(await screen.findByRole('button', { name: 'Workspace B', expanded: false })).toBeInTheDocument();
		expect(localStorage.getItem('kodeStream.activeWorkspaceId')).toBe('workspace-b');
	});

  it('opens the legacy Sessions URL as the active workspace Sessions view', async () => {
    vi.spyOn(api, 'state').mockResolvedValue({} as never);
    vi.spyOn(api, 'workspaces').mockResolvedValue([workspace('workspace-a', 'Workspace A'), workspace('workspace-b', 'Workspace B')]);
    localStorage.setItem('kodeStream.activeWorkspaceId', 'workspace-a');
    window.history.replaceState(null, '', '/sessions');

    render(<App />);

    expect(await screen.findByRole('button', { name: 'Workspace A', expanded: false })).toBeInTheDocument();

    expect(await screen.findByTestId('canvas-page')).toHaveTextContent('Sessions for Workspace A');
    expect(screen.queryByRole('button', { name: 'Sessions' })).not.toBeInTheDocument();
  });
});

describe('App beside a docked window', () => {
	it('leaves the docked window its width, and takes the width back when the window floats', async () => {
		const width = window.innerWidth;
		Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
		vi.spyOn(api, 'state').mockResolvedValue({} as never);
		vi.spyOn(api, 'workspaces').mockResolvedValue([workspace('workspace-a', 'Workspace A')]);
		window.history.replaceState(null, '', '/canvas?workspaceId=workspace-a');
		const { container } = render(<App />);
		await screen.findByTestId('canvas-page');
		const shell = container.querySelector<HTMLElement>('.app-shell')!;
		expect(shell.style.paddingRight).toBe('');

		act(() => { showChatWindow('a'); setWindowMode('side_panel'); });
		await waitFor(() => expect(shell.style.paddingRight).toMatch(/^\d+px$/));
		act(() => setWindowMode('floating'));
		await waitFor(() => expect(shell.style.paddingRight).toBe(''));

		act(() => closeWindowChat('a'));
		Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
	});
});

describe('App on a narrow window', () => {
  function narrow() {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    vi.spyOn(api, 'state').mockResolvedValue({} as never);
    vi.spyOn(api, 'workspaces').mockResolvedValue([]);
    vi.spyOn(api, 'chats').mockResolvedValue([]);
    vi.spyOn(api, 'claudeSessions').mockResolvedValue([claudeSession('a', { title: 'Cart work' })]);
    vi.spyOn(api, 'claudeSessionTurns').mockResolvedValue({ turns: [{ role: 'user', text: 'Look at the cart' }], before: 0 });
  }

  it('opens the navigation as a drawer, and closes it with Escape and with a choice', async () => {
    narrow();
    render(<App />);
    const menu = screen.getByRole('button', { name: 'Open the navigation' });
    const nav = document.getElementById('left-nav');
    expect(nav).toHaveAttribute('inert');
    fireEvent.click(menu);
    expect(nav).not.toHaveAttribute('inert');
    expect(document.getElementById('app-main')).toHaveAttribute('inert');
    expect(screen.getByRole('button', { name: 'Close the navigation' })).toHaveFocus();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(nav).toHaveAttribute('inert');
    await waitFor(() => expect(menu).toHaveFocus());

    fireEvent.click(menu);
    fireEvent.click(await screen.findByRole('button', { name: 'New chat' }));
    await waitFor(() => expect(window.location.pathname).toBe('/chat'));
    expect(nav).toHaveAttribute('inert');
    expect(document.title).toBe('Chat · Kode Stream');
  });

  it('opens a Claude session from the drawer', async () => {
    narrow();
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Open the navigation' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Claude DesktopCart work|^Claude Desktop Cart work/ }, { timeout: 4000 }));
    expect(await screen.findByText('Look at the cart', undefined, { timeout: 4000 })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/chat/claude/a');
    expect(screen.getByRole('heading', { name: 'Cart work' })).toBeInTheDocument();
    expect(document.getElementById('left-nav')).toHaveAttribute('inert');
  });
});

describe('All conversations', () => {
  it('opens from the find field with its words, and the filter keeps the focus while it changes the address', async () => {
    vi.spyOn(api, 'state').mockResolvedValue({} as never);
    vi.spyOn(api, 'workspaces').mockResolvedValue([workspace('workspace-a', 'Workspace A')]);
    vi.spyOn(api, 'chats').mockResolvedValue([chat('one', { title: 'Voucher codes' }), chat('two', { title: 'Invoice export' })]);
    vi.spyOn(api, 'claudeSessions').mockResolvedValue([claudeSession('a', { title: 'Cart work' })]);
    window.history.replaceState(null, '', '/workstream');
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Find a conversation' }));
    fireEvent.change(await screen.findByRole('searchbox', { name: 'Find a conversation' }), { target: { value: 'voucher' } });
    fireEvent.click(await screen.findByRole('button', { name: /^All conversations with/ }));
    const filter = await screen.findByRole('searchbox', { name: 'Search titles' }, { timeout: 4000 });
    expect(window.location.pathname + window.location.search).toBe('/chat/all?q=voucher');
    expect(document.title).toBe('All conversations · Kode Stream');
    expect(document.querySelectorAll('.conversations-page-open')).toHaveLength(1);
    // The workspace menu is on this page, as on the board.
    expect(screen.getByRole('button', { name: 'Workspace A', expanded: false })).toBeInTheDocument();
    filter.focus();
    fireEvent.change(filter, { target: { value: 'cart' } });
    expect(filter).toHaveFocus();
    expect(window.location.search).toBe('?q=cart');
    expect(document.querySelector('.conversations-page-open')).toHaveTextContent('Cart work');
  });
});

describe('Continue here', () => {
  it('opens the new chat with the composer in focus, on a narrow window too', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.spyOn(api, 'state').mockResolvedValue({} as never);
    vi.spyOn(api, 'workspaces').mockResolvedValue([]);
    vi.spyOn(api, 'chats').mockResolvedValue([]);
    vi.spyOn(api, 'chatTimeline').mockResolvedValue([]);
    vi.spyOn(api, 'claudeSessions').mockResolvedValue([claudeSession('a', { title: 'Cart work' })]);
    vi.spyOn(api, 'claudeSessionTurns').mockResolvedValue({ turns: [{ role: 'user', text: 'Look at the cart' }], before: 0 });
    vi.spyOn(api, 'continueClaudeSession').mockResolvedValue(chat('made', { title: 'Cart work', turns: 0, origin: { session: 'a', source: 'desktop' } }));
    window.history.replaceState(null, '', '/chat/claude/a');
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Continue here' }, { timeout: 4000 }));
    await waitFor(() => expect(window.location.pathname).toBe('/chat/made'));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Message' })).toHaveFocus(), { timeout: 4000 });
    fireEvent.click(within(screen.getByRole('heading', { name: 'Cart work' })).getByRole('button'));
    fireEvent.click(screen.getByRole('menuitem', { name: /^Open its Claude session/ }));
    await waitFor(() => expect(window.location.pathname).toBe('/chat/claude/a'));
  });
});

describe('App without the chat capability', () => {
  it('has no Conversations section and says on the page that chat is off', async () => {
    vi.spyOn(api, 'state').mockResolvedValue({ capabilities: { chat: false } } as never);
    vi.spyOn(api, 'workspaces').mockResolvedValue([]);
    const chats = vi.spyOn(api, 'chats').mockResolvedValue([]);
    window.history.replaceState(null, '', '/chat');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Chat is off' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Conversations' })).not.toBeInTheDocument();
    expect(chats).not.toHaveBeenCalled();
  });

  it('says so on All conversations too', async () => {
    vi.spyOn(api, 'state').mockResolvedValue({ capabilities: { chat: false } } as never);
    vi.spyOn(api, 'workspaces').mockResolvedValue([]);
    window.history.replaceState(null, '', '/chat/all');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Chat is off' })).toBeInTheDocument();
  });

  it('has no Claude sessions either', async () => {
    vi.spyOn(api, 'state').mockResolvedValue({ capabilities: { chat: false } } as never);
    vi.spyOn(api, 'workspaces').mockResolvedValue([]);
    const sessions = vi.spyOn(api, 'claudeSessions').mockResolvedValue([]);
    const turns = vi.spyOn(api, 'claudeSessionTurns');
    window.history.replaceState(null, '', '/chat/claude/a');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Chat is off' })).toBeInTheDocument();
    expect(sessions).not.toHaveBeenCalled();
    expect(turns).not.toHaveBeenCalled();
  });
});
