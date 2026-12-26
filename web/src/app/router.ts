export type KnowledgeView = 'browse' | 'read' | 'graph';
export interface KnowledgeLocation { workspaceId?: string; slug?: string; view?: KnowledgeView; }
export type WorkbenchView = 'canvas' | 'sessions' | 'crew';
export interface CanvasLocation { workspaceId?: string; selectedNodeId?: string; view?: WorkbenchView; }
export type ItemView = 'plan' | 'agents';
export type HarnessRunTab = 'ticket' | 'plan' | 'stages' | 'findings' | 'changes' | 'live' | 'links';

export type Route =
  | { name: 'workstream'; focusedItemId?: string; focusedSessionId?: string }
  | { name: 'workspaces' }
  | { name: 'settings' }
  | { name: 'knowledge'; location?: KnowledgeLocation }
  | { name: 'canvas'; location?: CanvasLocation }
  /** The Chat page's panes, left to right, by the key of the conversation in each. `chatRoute` builds it. */
  | { name: 'chat'; panes: string[] }
  /** Every conversation. `q` is what its title filter asks for. */
  | { name: 'conversations'; q?: string }
  /** One key's page. `plan` or `run` names its tab; without one the page picks. A ticket without a plan has the id `harness:<taskId>`. */
  | { name: 'item'; itemId: string; view?: ItemView }
  /** Opens the key's item page on its Run tab. */
  | { name: 'harness-run'; runId: string }
  | { name: 'not-found'; path: string };

export const routeDescriptors: Record<Route['name'], { title: string; mainId: string }> = {
  workstream: { title: 'Workstream · Kode Stream', mainId: 'app-main' },
  workspaces: { title: 'Workspaces · Kode Stream', mainId: 'app-main' },
  settings: { title: 'Settings · Kode Stream', mainId: 'app-main' },
  knowledge: { title: 'Knowledge · Kode Stream', mainId: 'app-main' },
  canvas: { title: 'Agent Space · Kode Stream', mainId: 'app-main' },
  chat: { title: 'Chat · Kode Stream', mainId: 'app-main' },
  conversations: { title: 'All conversations · Kode Stream', mainId: 'app-main' },
  item: { title: 'Item · Kode Stream', mainId: 'app-main' },
  'harness-run': { title: 'Workstream · Kode Stream', mainId: 'app-main' },
  'not-found': { title: 'Page not found · Kode Stream', mainId: 'app-main' }
};

/** The key of a pane with a new chat. A chat's key is its id, and a Claude session's is `claude:<session id>`. */
export const newChatKey = 'new';
/** The most panes that the Chat page holds. */
export const maxPanes = 3;
const claudePrefix = 'claude:';
export const claudeSessionKey = (sessionId: string) => `${claudePrefix}${sessionId}`;
/** The Claude session that a key names, or nothing for a chat's key. */
export const claudeSessionOf = (key: string) => (key.startsWith(claudePrefix) ? key.slice(claudePrefix.length) : undefined);

/** The Chat page with a pane for each conversation. No key is a new chat, and a conversation has one pane at most. */
export function chatRoute(...keys: string[]): Extract<Route, { name: 'chat' }> {
  const panes = [...new Set(keys.filter((key) => key && key !== claudePrefix))].slice(0, maxPanes);
  return { name: 'chat', panes: panes.length > 0 ? panes : [newChatKey] };
}

export function routeFromLocation(): Route {
  return routeFromPath(window.location.pathname, window.location.search);
}

export function routeFromPath(path: string, search = ''): Route {
  if (path.startsWith('/items/')) {
    const itemId = decodeURIComponent(path.split('/')[2] ?? '');
    if (!itemId) return { name: 'not-found', path };
    const asked = new URLSearchParams(search).get('view');
    // `run` is the tab's former name, so an old link still opens the Agents tab.
    const view: ItemView | undefined = asked === 'agents' || asked === 'run' ? 'agents' : asked === 'plan' ? 'plan' : undefined;
    return view ? { name: 'item', itemId, view } : { name: 'item', itemId };
  }
  if (path === '/harness' || path.startsWith('/harness/')) {
    const segments = path.replace(/\/+$/, '').split('/').slice(2);
    const runId = segments.length === 2 && segments[0] === 'runs' ? decodeURIComponent(segments[1]) : '';
    return runId ? { name: 'harness-run', runId } : { name: 'workstream' };
  }
  if (path === '/chat' || path.startsWith('/chat/')) {
    const segments = path.replace(/\/+$/, '').split('/').slice(2);
    const beside = new URLSearchParams(search).get('beside')?.split(',').map((key) => key.trim()) ?? [];
    if (segments.length === 2 && segments[0] === 'claude') return chatRoute(claudeSessionKey(decodeURIComponent(segments[1])), ...beside);
    if (segments.length > 1) return { name: 'not-found', path };
    if (segments[0] === 'all') {
      const q = new URLSearchParams(search).get('q')?.trim();
      return q ? { name: 'conversations', q } : { name: 'conversations' };
    }
    return chatRoute(segments[0] ? decodeURIComponent(segments[0]) : newChatKey, ...beside);
  }
  if (path === '/workspaces') {
    return { name: 'workspaces' };
  }
  if (path === '/settings') {
    return { name: 'settings' };
  }
  if (path === '/knowledge') {
    return { name: 'knowledge', location: knowledgeLocationFromSearch(search) };
  }
	if (path === '/canvas') {
    return { name: 'canvas', location: canvasLocationFromSearch(search) };
	}
  if (path === '/sessions') {
    return { name: 'canvas', location: { view: 'sessions' } };
  }
  if (path === '/workstream' || path === '/') {
    return { name: 'workstream', ...workstreamFocusFromSearch(search) };
  }
  return { name: 'not-found', path };
}

export function pathForRoute(route: Route): string {
	if (route.name === 'knowledge') return knowledgePath(route.location);
	if (route.name === 'canvas') return canvasPath(route.location);
  if (route.name === 'chat') return chatPath(route.panes);
  if (route.name === 'conversations') return route.q ? `/chat/all?${new URLSearchParams({ q: route.q })}` : '/chat/all';
  if (route.name === 'harness-run') return `/harness/runs/${encodeURIComponent(route.runId)}`;
  return route.name === 'not-found' ? route.path
    : route.name === 'item'
    ? `/items/${encodeURIComponent(route.itemId)}${route.view ? `?view=${route.view}` : ''}`
    : route.name === 'workspaces'
      ? '/workspaces'
      : route.name === 'settings'
        ? '/settings'
        : workstreamPath(route.focusedItemId, route.focusedSessionId);
}

function chatPath([first, ...beside]: string[]): string {
  const session = claudeSessionOf(first);
  const path = session !== undefined ? `/chat/claude/${encodeURIComponent(session)}` : first === newChatKey ? '/chat' : `/chat/${encodeURIComponent(first)}`;
  // The colon of a session's key may stand in a query as it is.
  return beside.length > 0 ? `${path}?beside=${beside.map((key) => encodeURIComponent(key).replace('%3A', ':')).join(',')}` : path;
}

export function canvasLocationFromSearch(search: string): CanvasLocation | undefined {
	const query = new URLSearchParams(search);
	const workspaceId = query.get('workspaceId')?.trim() || undefined;
	const selectedNodeId = query.get('selectedNodeId')?.trim() || undefined;
	const asked = query.get('view');
	const view: WorkbenchView | undefined = asked === 'canvas' || asked === 'sessions' || asked === 'crew' ? asked : selectedNodeId ? 'canvas' : undefined;
	return workspaceId || selectedNodeId || view ? { workspaceId, selectedNodeId, view } : undefined;
}

export function canvasPath(location?: CanvasLocation): string {
	const query = new URLSearchParams();
	if (location?.workspaceId) query.set('workspaceId', location.workspaceId);
	if (location?.selectedNodeId) query.set('selectedNodeId', location.selectedNodeId);
	// Agent Space opens on Crew, so only the other views are named in the address.
	if (location?.view === 'canvas' || location?.view === 'sessions') query.set('view', location.view);
	return query.size ? `/canvas?${query.toString()}` : '/canvas';
}

export function knowledgeLocationFromSearch(search: string): KnowledgeLocation | undefined {
	const query = new URLSearchParams(search);
	const workspaceId = query.get('workspaceId')?.trim() || undefined;
	const slug = query.get('slug')?.trim() || undefined;
	const rawView = query.get('view');
	const view = rawView === 'browse' || rawView === 'read' || rawView === 'graph' ? rawView : undefined;
	return workspaceId || slug || view ? { workspaceId, slug, view } : undefined;
}

export function knowledgePath(location?: KnowledgeLocation): string {
	const query = new URLSearchParams();
	if (location?.workspaceId) query.set('workspaceId', location.workspaceId);
	if (location?.slug) query.set('slug', location.slug);
	if (location?.view) query.set('view', location.view);
	return query.size ? `/knowledge?${query.toString()}` : '/knowledge';
}

/** `agent` means nothing without `itemId`. */
function workstreamFocusFromSearch(search: string): { focusedItemId?: string; focusedSessionId?: string } {
  const query = new URLSearchParams(search);
  const focusedItemId = query.get('itemId')?.trim() || undefined;
  const focusedSessionId = focusedItemId ? query.get('agent')?.trim() || undefined : undefined;
  return focusedSessionId ? { focusedItemId, focusedSessionId } : { focusedItemId };
}

function workstreamPath(focusedItemId?: string, focusedSessionId?: string): string {
  if (!focusedItemId) return '/workstream';
  const query = new URLSearchParams({ itemId: focusedItemId });
  if (focusedSessionId) query.set('agent', focusedSessionId);
  return `/workstream?${query.toString()}`;
}
