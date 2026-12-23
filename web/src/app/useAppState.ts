import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../shared/api';
import type { AppState, RuntimeContext, WorkspaceConfig } from '../lib/types';
import { pathForRoute, routeDescriptors, routeFromLocation } from './router';
import type { Route } from './router';
import { readStringPreference, removePreference, writePreference } from '../shared/preferences/store';
import { openRuntimeContext } from './runtimeCapabilities';

// The server reports the person, if anyone signs in, and what they may do. A person without a role is a viewer.
function normalizeRuntimeContext(state?: AppState): RuntimeContext {
  return {
    user: state?.user,
    role: state?.role ?? (state?.user ? 'viewer' : 'admin'),
    capabilities: { ...openRuntimeContext.capabilities, ...(state?.capabilities ?? {}) }
  };
}

const unavailableRuntimeContext: RuntimeContext = {
  role: 'viewer', capabilities: {
    read: false, write: false, workspace_registration: false, git: false, system: false,
    terminal: false, ai: false, host: false, verification: false, harness: false, chat: false
  }
};

export type AppDataStatus = 'loading' | 'ready' | 'unavailable';

export function useAppState() {
  const [route, setRoute] = useState<Route>(routeFromLocation);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => readStringPreference('theme') === 'dark' ? 'dark' : 'light');
  const [workspaces, setWorkspaces] = useState<WorkspaceConfig[]>([]);
  const [runtimeContext, setRuntimeContext] = useState<RuntimeContext>(unavailableRuntimeContext);
  const [dataStatus, setDataStatus] = useState<AppDataStatus>('loading');
  const [activeWorkspaceId, setActiveWorkspaceId] = useState(() => readStringPreference('activeWorkspaceId'));
  const [contentRefreshKey, setContentRefreshKey] = useState(0);
  const generation = useRef(0);
  const controller = useRef<AbortController | undefined>(undefined);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    writePreference('theme', theme);
  }, [theme]);

  useEffect(() => {
    const onPop = () => setRoute(routeFromLocation());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    const descriptor = routeDescriptors[route.name];
    document.title = descriptor.title;
    const main = document.getElementById(descriptor.mainId);
    main?.focus();
  }, [route]);

  const navigate = useCallback((next: Route) => {
    history.pushState(null, '', pathForRoute(next));
    setRoute(next);
  }, []);

  const replace = useCallback((next: Route) => {
    history.replaceState(null, '', pathForRoute(next));
    setRoute(next);
  }, []);

  useEffect(() => {
    if (route.name === 'workstream' && window.location.pathname.startsWith('/harness')) history.replaceState(null, '', '/');
  }, [route.name]);

  const refreshAppData = useCallback(async (advanceContent = true) => {
    controller.current?.abort();
    const active = new AbortController();
    controller.current = active;
    const requestGeneration = ++generation.current;
    setDataStatus('loading');
    try {
      const [state, nextWorkspaces] = await Promise.all([api.state(active.signal), api.workspaces(active.signal)]);
      if (active.signal.aborted || requestGeneration !== generation.current) return false;
      setRuntimeContext(normalizeRuntimeContext(state));
      setWorkspaces(nextWorkspaces);
      setDataStatus('ready');
      if (advanceContent) setContentRefreshKey((key) => key + 1);
      return true;
    } catch (error) {
      if (active.signal.aborted || requestGeneration !== generation.current) return false;
      // A failure must never look like a trusted admin session or an empty registry. A context the server already
      // reported with no person keeps its capabilities, since nobody signs in to that server.
      setRuntimeContext((current) => current !== unavailableRuntimeContext && !current.user ? current : unavailableRuntimeContext);
      setDataStatus('unavailable');
      return false;
    }
  }, []);
  const refreshAppStateOnly = useCallback(async () => refreshAppData(false), [refreshAppData]);

  useEffect(() => {
    void refreshAppData();
    return () => controller.current?.abort();
  }, [refreshAppData]);

  useEffect(() => {
    const refreshCheckoutContext = () => void refreshAppData();
    const refreshVisibleCheckoutContext = () => {
      if (document.visibilityState === 'visible') refreshCheckoutContext();
    };
    window.addEventListener('focus', refreshCheckoutContext);
    document.addEventListener('visibilitychange', refreshVisibleCheckoutContext);
    return () => {
      window.removeEventListener('focus', refreshCheckoutContext);
      document.removeEventListener('visibilitychange', refreshVisibleCheckoutContext);
    };
  }, [refreshAppData]);

  useEffect(() => {
    if (dataStatus !== 'ready') return;
    if (workspaces.length === 0) {
      setActiveWorkspaceId('');
      removePreference('activeWorkspaceId');
      return;
    }
    const routeWorkspaceId = workspaceIdFromRoute(route);
    const routeWorkspaceExists = Boolean(routeWorkspaceId && workspaces.some((repo) => repo.id === routeWorkspaceId));
    const activeWorkspaceExists = workspaces.some((repo) => repo.id === activeWorkspaceId);
    const nextId = routeWorkspaceExists ? routeWorkspaceId : activeWorkspaceExists ? activeWorkspaceId : workspaces[0].id;
    if (nextId && nextId !== activeWorkspaceId) {
      setActiveWorkspaceId(nextId);
      writePreference('activeWorkspaceId', nextId);
    }
  }, [activeWorkspaceId, dataStatus, route, workspaces]);

  const activateWorkspace = (id: string) => {
    setActiveWorkspaceId(id);
    writePreference('activeWorkspaceId', id);
  };

  const selectWorkspace = (repo: WorkspaceConfig) => {
    activateWorkspace(repo.id);
    if (route.name === 'knowledge') {
      navigate({ name: 'knowledge', location: { workspaceId: repo.id, view: 'browse' } });
      return;
    }
		if (route.name === 'canvas') {
			navigate({ name: 'canvas', location: { workspaceId: repo.id } });
			return;
		}
    if (route.name === 'review') {
      navigate({ name: 'review', location: { workspaceId: repo.id } });
      return;
    }
    navigate({ name: 'workstream' });
  };

  const routedWorkspaceId = workspaceIdFromRoute(route);
  const activeRepo = workspaces.find((repo) => repo.id === routedWorkspaceId)
    ?? workspaces.find((repo) => repo.id === activeWorkspaceId)
    ?? workspaces[0];
  const lastSync = useMemo(() => {
    return lastScanText(activeRepo?.lastScannedAt, Date.now());
  }, [activeRepo]);

  return {
    route,
    theme,
    setTheme,
    workspaces,
    activeRepo,
    runtimeContext,
    dataStatus,
    contentRefreshKey,
    navigate,
    replace,
    selectWorkspace,
    activateWorkspace,
    refreshAppData,
    refreshAppStateOnly,
    lastSync
  };
}

function workspaceIdFromRoute(route: Route): string | undefined {
  if (route.name === 'canvas' || route.name === 'knowledge' || route.name === 'review') return route.location?.workspaceId;
  return undefined;
}

/** A workspace that was never scanned has no time, or year 1 from an older server. */
export function lastScanText(scannedAt: string | undefined, now: number): string {
  const time = scannedAt ? new Date(scannedAt).getTime() : NaN;
  if (!(time > 0)) return 'Not scanned';
  return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(Math.round((time - now) / 60000), 'minute');
}
