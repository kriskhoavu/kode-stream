import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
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

describe('App on a narrow window', () => {
  function narrow() {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    vi.spyOn(api, 'state').mockResolvedValue({} as never);
    vi.spyOn(api, 'workspaces').mockResolvedValue([]);
    vi.spyOn(api, 'chats').mockResolvedValue([]);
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
});

describe('App without the chat capability', () => {
  it('has no Chats section and says on the page that chat is off', async () => {
    vi.spyOn(api, 'state').mockResolvedValue({ capabilities: { chat: false } } as never);
    vi.spyOn(api, 'workspaces').mockResolvedValue([]);
    const chats = vi.spyOn(api, 'chats').mockResolvedValue([]);
    window.history.replaceState(null, '', '/chat');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Chat is off' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Chats' })).not.toBeInTheDocument();
    expect(chats).not.toHaveBeenCalled();
  });
});
