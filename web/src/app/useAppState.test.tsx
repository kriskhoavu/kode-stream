import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAppState } from './useAppState';

describe('useAppState runtime context', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
		window.history.replaceState(null, '', '/workstream');
  });

  it('normalizes the signed-in person and capabilities from the API', async () => {
    vi.stubGlobal('fetch', vi.fn((path: string) => Promise.resolve({
      ok: true,
      json: async () => path === '/api/state'
        ? { role: 'editor', user: { id: 'u1', role: 'editor' }, capabilities: { terminal: true, system: false } }
        : []
    })));

    const { result } = renderHook(() => useAppState());

    await waitFor(() => expect(result.current.dataStatus).toBe('ready'));
    expect(result.current.runtimeContext).toMatchObject({
      role: 'editor',
      user: { id: 'u1' },
      capabilities: { terminal: true, system: false }
    });
  });

  it('reports a remote session with the capabilities the server sends', async () => {
    vi.stubGlobal('fetch', vi.fn((path: string) => Promise.resolve({
      ok: true,
      json: async () => path === '/api/state'
        ? { role: 'admin', remote: true, capabilities: { host: false, workspace_registration: false, terminal: false, chat: true } }
        : []
    })));

    const { result } = renderHook(() => useAppState());

    await waitFor(() => expect(result.current.dataStatus).toBe('ready'));
    expect(result.current.runtimeContext).toMatchObject({
      remote: true,
      capabilities: { host: false, workspace_registration: false, terminal: false, chat: true }
    });
  });

  it('fails closed instead of granting an administrator context when state fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn((path: string) => Promise.resolve(path === '/api/state'
      ? { ok: false, status: 500, json: async () => ({ error: 'failed' }) }
      : { ok: true, json: async () => [] }
    )));

    const { result } = renderHook(() => useAppState());

    await waitFor(() => expect(result.current.dataStatus).toBe('unavailable'));
    expect(result.current.runtimeContext).toMatchObject({ role: 'viewer', capabilities: { write: false, workspace_registration: false } });
  });

  it('keeps a confirmed server without sign-in and refreshes only accepted snapshots', async () => {
    vi.stubGlobal('fetch', vi.fn((path: string) => Promise.resolve({ ok: true, json: async () => path === '/api/state' ? {} : [{ id: 'first', name: 'First', path: '/repo', baselineBranch: 'main', createdAt: '' }] })));
    const { result } = renderHook(() => useAppState());
    await waitFor(() => expect(result.current.dataStatus).toBe('ready'));
    expect(result.current.runtimeContext).toMatchObject({ role: 'admin', capabilities: { write: true } });
    const before = result.current.contentRefreshKey;
    await act(async () => { await result.current.refreshAppStateOnly(); });
    expect(result.current.contentRefreshKey).toBe(before);
    expect(result.current.activeRepo?.id).toBe('first');
  });

	it('keeps the saved workspace while data loads and lets a valid workspace URL take precedence', async () => {
		localStorage.setItem('kodeStream.activeWorkspaceId', 'first');
		window.history.replaceState(null, '', '/canvas?workspaceId=second');
		vi.stubGlobal('fetch', vi.fn((path: string) => Promise.resolve({ ok: true, json: async () => path === '/api/state' ? {} : [
			{ id: 'first', name: 'First', path: '/first', baselineBranch: 'main', createdAt: '' },
			{ id: 'second', name: 'Second', path: '/second', baselineBranch: 'main', createdAt: '' }
		] })));

		const { result } = renderHook(() => useAppState());
		expect(localStorage.getItem('kodeStream.activeWorkspaceId')).toBe('first');
		await waitFor(() => expect(result.current.activeRepo?.id).toBe('second'));
		expect(localStorage.getItem('kodeStream.activeWorkspaceId')).toBe('second');
	});

  it('ignores an obsolete refresh success after a newer snapshot is accepted', async () => {
    const pending: Array<(response: unknown) => void> = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => {
      pending.push((payload) => resolve({ ok: true, json: async () => payload }));
    })));
    const { result } = renderHook(() => useAppState());
    await act(async () => { pending.shift()?.({ role: 'viewer', user: { id: 'v', role: 'viewer' }, capabilities: {} }); pending.shift()?.([]); });
    await waitFor(() => expect(result.current.dataStatus).toBe('ready'));
    let older: Promise<boolean> = Promise.resolve(false);
    let newer: Promise<boolean> = Promise.resolve(false);
    await act(async () => { older = result.current.refreshAppData(); newer = result.current.refreshAppData(); });
    const olderResolvers = pending.splice(0, 2);
    const newerResolvers = pending.splice(0, 2);
    await act(async () => {
      newerResolvers[0]({ role: 'editor', user: { id: 'e', role: 'editor' }, capabilities: { write: true } });
      newerResolvers[1]([{ id: 'new', name: 'New', path: '/new', baselineBranch: 'main', createdAt: '' }]);
    });
    await newer;
    const acceptedKey = result.current.contentRefreshKey;
    expect(result.current).toMatchObject({ runtimeContext: { role: 'editor' }, activeRepo: { id: 'new' }, dataStatus: 'ready' });
    await act(async () => {
      olderResolvers[0]({ role: 'admin', user: { id: 'a', role: 'admin' }, capabilities: { write: false } });
      olderResolvers[1]([{ id: 'old', name: 'Old', path: '/old', baselineBranch: 'main', createdAt: '' }]);
      await older;
    });
    expect(result.current).toMatchObject({ runtimeContext: { role: 'editor' }, activeRepo: { id: 'new' }, dataStatus: 'ready' });
    expect(result.current.contentRefreshKey).toBe(acceptedKey);
  });

  it('ignores an obsolete refresh failure after a newer snapshot is accepted', async () => {
    const pending: Array<{ resolve: (payload: unknown) => void; reject: (error: Error) => void }> = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve, reject) => pending.push({ resolve: (payload) => resolve({ ok: true, json: async () => payload }), reject }))));
    const { result } = renderHook(() => useAppState());
    await act(async () => { pending.shift()?.resolve({ role: 'viewer', user: { id: 'v', role: 'viewer' }, capabilities: {} }); pending.shift()?.resolve([]); });
    await waitFor(() => expect(result.current.dataStatus).toBe('ready'));
    let old: Promise<boolean> = Promise.resolve(false); let current: Promise<boolean> = Promise.resolve(false);
    await act(async () => { old = result.current.refreshAppData(); current = result.current.refreshAppData(); });
    const oldPair = pending.splice(0, 2); const currentPair = pending.splice(0, 2);
    await act(async () => { currentPair[0].resolve({ role: 'editor', user: { id: 'e', role: 'editor' }, capabilities: { write: true } }); currentPair[1].resolve([{ id: 'new', name: 'New', path: '/new', baselineBranch: 'main', createdAt: '' }]); });
    await current;
    const acceptedKey = result.current.contentRefreshKey;
    await act(async () => { oldPair[0].reject(new Error('old state failed')); oldPair[1].reject(new Error('old workspaces failed')); await old; });
    expect(result.current).toMatchObject({ runtimeContext: { role: 'editor' }, activeRepo: { id: 'new' }, dataStatus: 'ready' });
    expect(result.current.contentRefreshKey).toBe(acceptedKey);
  });

  it.each(['focus', 'visibilitychange'])('refreshes a visible application on %s', async (event) => {
    vi.stubGlobal('fetch', vi.fn((path: string) => Promise.resolve({ ok: true, json: async () => path === '/api/state' ? {} : [{ id: 'ws', name: 'Workspace', path: '/repo', baselineBranch: 'main', createdAt: '' }] })));
    const { result } = renderHook(() => useAppState());
    await waitFor(() => expect(result.current.dataStatus).toBe('ready'));
    const key = result.current.contentRefreshKey;
    const descriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    act(() => { (event === 'focus' ? window : document).dispatchEvent(new Event(event)); });
    await waitFor(() => expect(result.current.contentRefreshKey).toBeGreaterThan(key));
    expect(result.current).toMatchObject({ dataStatus: 'ready', activeRepo: { id: 'ws' } });
    if (descriptor) Object.defineProperty(document, 'visibilityState', descriptor);
  });

  it('continues in memory when preference storage throws', async () => {
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } };
    vi.stubGlobal('localStorage', broken);
    vi.stubGlobal('fetch', vi.fn((path: string) => Promise.resolve({ ok: true, json: async () => path === '/api/state' ? {} : [] })));
    const { result } = renderHook(() => useAppState());
    await waitFor(() => expect(result.current.dataStatus).toBe('ready'));
    act(() => result.current.setTheme('dark'));
    expect(result.current.theme).toBe('dark');
  });

  it('publishes route title, focus, and a typed navigation transition', async () => {
    const main = document.createElement('main'); main.id = 'app-main'; main.tabIndex = -1; document.body.append(main);
    vi.stubGlobal('fetch', vi.fn((path: string) => Promise.resolve({ ok: true, json: async () => path === '/api/state' ? {} : [] })));
    const { result } = renderHook(() => useAppState());
    await waitFor(() => expect(result.current.dataStatus).toBe('ready'));
    act(() => result.current.navigate({ name: 'settings' }));
    await waitFor(() => expect(document.title).toBe('Settings · Kode Stream'));
    expect(main).toHaveFocus();
    main.remove();
  });

  it('takes the focus without a scroll, starts another page at its top and keeps the place inside a page', async () => {
    const main = document.createElement('main'); main.id = 'app-main'; main.tabIndex = -1; document.body.append(main);
    const focus = vi.spyOn(main, 'focus');
    vi.stubGlobal('fetch', vi.fn((path: string) => Promise.resolve({ ok: true, json: async () => path === '/api/state' ? {} : [] })));
    const { result } = renderHook(() => useAppState());
    await waitFor(() => expect(result.current.dataStatus).toBe('ready'));
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    document.documentElement.scrollTop = 120;
    act(() => result.current.navigate({ name: 'workstream', focusedItemId: 'p1' }));
    expect(focus).toHaveBeenCalledTimes(2);
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    expect(document.documentElement.scrollTop).toBe(120);
    act(() => result.current.navigate({ name: 'settings' }));
    expect(document.documentElement.scrollTop).toBe(0);
    main.remove();
  });

	it('sends an old harness link to the board and keeps the board when a workspace is chosen', async () => {
		window.history.replaceState(null, '', '/harness/queue');
		vi.stubGlobal('fetch', vi.fn((path: string) => Promise.resolve({ ok: true, json: async () => path === '/api/state' ? {} : [
			{ id: 'first', name: 'First', path: '/first', baselineBranch: 'main', createdAt: '' }
		] })));
		const { result } = renderHook(() => useAppState());
		await waitFor(() => expect(result.current.dataStatus).toBe('ready'));
		act(() => result.current.selectWorkspace(result.current.workspaces[0]));
		expect(result.current.route).toEqual({ name: 'workstream' });
		expect(window.location.pathname).toBe('/workstream');
	});
});
