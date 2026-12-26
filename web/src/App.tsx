import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useDismiss } from './components/useDismiss';
import { LeftNav, WorkspaceMenu } from './app/AppNavigation';
import { Bell, ChevronDown, Globe, GripVertical, KanbanSquare as WorkstreamIcon, LogOut, Menu, Moon, Search, Sun, Settings } from 'lucide-react';
import type { WorkspaceConfig } from './lib/types';
import { useAppState } from './app/useAppState';
import { useLeftNavWidth } from './app/useLeftNavWidth';
import { useNarrow } from './app/useNarrow';
import { routeFromPath, type Route } from './app/router';
import { api } from './shared/api';
import { ActivityPanel } from './components/ReliabilityPanels';
import { HeaderBackdrop, bandClasses } from './components/HeaderBackdrop';
import { SearchDialog } from './components/SearchDialog';
import { useQuickSwitcher } from './features/search/hooks';
import { useAppSettings } from './features/settings/appSettings';
import { applyTheme, bandOf } from './app/theme';
import { SessionWindow } from './features/ai-session/SessionWindow';
import { useDockedWindowWidth } from './features/ai-session/terminalSessions';
import { ChatsContext } from './features/chat/chatSessions';
import { readStringPreference, writePreference } from './shared/preferences/store';
import { RuntimeContextProvider } from './app/runtimeCapabilities';
import { ToastProvider } from './components/Toasts';
import { ChatHeader } from './features/chat/ChatHeader';
import { ClaudeSessionHeader } from './features/chat/ClaudeSessionHeader';
import { waitingChats } from './features/chat/chatDisplay';
import { conversationList } from './features/chat/conversations';
import { useChats } from './features/chat/useChats';
import { useClaudeSessions } from './features/chat/useClaudeSessions';
import { runItemId } from './features/workstream/runItem';
import './features/harness/harness.css';
import { openRemoteSettingsEvent, useRemoteNotice } from './features/remote/remoteNotice';
import './features/remote/remote.css';

const WorkstreamPage = lazy(() => import('./pages/WorkstreamPage').then((module) => ({ default: module.WorkstreamPage })));
const ItemWorkspacePage = lazy(() => import('./pages/ItemWorkspacePage').then((module) => ({ default: module.ItemWorkspacePage })));
const WorkspacesPage = lazy(() => import('./pages/WorkspacesPage').then((module) => ({ default: module.WorkspacesPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((module) => ({ default: module.SettingsPage })));
const KnowledgePage = lazy(() => import('./pages/KnowledgePage').then((module) => ({ default: module.KnowledgePage })));
const CanvasPage = lazy(() => import('./pages/CanvasPage').then((module) => ({ default: module.CanvasPage })));
const ChatPage = lazy(() => import('./pages/ChatPage').then((module) => ({ default: module.ChatPage })));
const ConversationsPage = lazy(() => import('./pages/ConversationsPage').then((module) => ({ default: module.ConversationsPage })));
const ClaudeSessionPage = lazy(() => import('./pages/ClaudeSessionPage').then((module) => ({ default: module.ClaudeSessionPage })));

export function App() {
  const {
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
    selectWorkspace: selectWorkspaceState,
    refreshAppData,
    refreshAppStateOnly
  } = useAppState();
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [leftNavCollapsed, setLeftNavCollapsed] = useState(() => readStringPreference('leftNavCollapsed') === 'true');
  const narrow = useNarrow();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [appSettings, setAppSettings] = useAppSettings();
  const quickSwitcher = useQuickSwitcher();
  const remoteNotice = useRemoteNotice(runtimeContext);
  const chatOn = runtimeContext.capabilities.chat !== false;
  const chats = useChats(chatOn);
  const waiting = waitingChats(chats.list);
  // The chat that Continue just made takes the focus on a phone too, for as long as it stays open.
  const [continuedChat, setContinuedChat] = useState<string>();
  const claudeSessions = useClaudeSessions(chatOn, (narrow ? drawerOpen : !leftNavCollapsed) || route.name === 'claude-session' || route.name === 'conversations');
  const conversations = useMemo(() => chats.list && conversationList(chats.list, claudeSessions), [chats.list, claudeSessions]);
  const workspaceMenuRef = useRef<HTMLDivElement | null>(null);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  // A server people sign in to names the person. One nobody signs in to has no person to name.
  const person = runtimeContext.user;
  const personLabel = person?.name || person?.email || person?.id || '';
  const accessLabel = dataStatus === 'unavailable' ? 'Runtime unavailable' : person ? runtimeContext.role ?? 'viewer' : '';

  // A run's link opens its key's item page on the Run tab.
  const runLinkId = route.name === 'harness-run' ? route.runId : '';
  useEffect(() => {
    if (!runLinkId) return;
    const controller = new AbortController();
    void runItemId(runLinkId, controller.signal).then((itemId) => {
      if (!controller.signal.aborted) replace(itemId ? { name: 'item', itemId, view: 'agents' } : { name: 'workstream' });
    });
    return () => controller.abort();
  }, [runLinkId]);

  useDismiss(workspaceMenuRef, workspaceMenuOpen, () => setWorkspaceMenuOpen(false));
  useDismiss(profileMenuRef, profileMenuOpen, () => setProfileMenuOpen(false));

  const selectWorkspace = (repo: WorkspaceConfig) => {
    selectWorkspaceState(repo);
    setWorkspaceMenuOpen(false);
  };

  const collapseLeftNav = (next: boolean) => {
    writePreference('leftNavCollapsed', String(next));
    setLeftNavCollapsed(next);
  };
  const toggleLeftNav = () => collapseLeftNav(!leftNavCollapsed);
  const leftNav = useLeftNavWidth(leftNavCollapsed, collapseLeftNav);
  const dockedWidth = useDockedWindowWidth();

  // On a narrow window the left nav is a drawer. It closes with every move to another page, Back included.
  const drawer = narrow && drawerOpen;
  const closeDrawer = () => {
    setDrawerOpen(false);
    window.setTimeout(() => menuButtonRef.current?.focus(), 0);
  };
  const navigateFromNav = (next: Route) => {
    setDrawerOpen(false);
    navigate(next);
  };
  useEffect(() => setDrawerOpen(false), [route, narrow]);
  useEffect(() => setContinuedChat((chatId) => (route.name === 'chat' && route.chatId === chatId ? chatId : undefined)), [route]);
  useEffect(() => {
    if (!drawer) return;
    document.querySelector<HTMLElement>('#left-nav .left-nav-toggle')?.focus();
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') closeDrawer(); };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [drawer]);

  useEffect(() => applyTheme(appSettings.theme), [appSettings.theme]);

  const onChat = route.name === 'chat' && chatOn;
  const onClaudeSession = route.name === 'claude-session' && chatOn;
  const claudeSession = onClaudeSession ? claudeSessions?.find((session) => session.id === route.sessionId) : undefined;
  const onConversations = route.name === 'conversations' && chatOn;
  const band = bandClasses(route.name === 'claude-session' ? 'chat' : route.name, bandOf(appSettings.theme));
  // The drawer of a narrow window has its own width.
  const navResizable = !narrow;
  // The page stands beside a docked window, so the window covers none of it.
  const shellStyle = { ...(navResizable ? leftNav.style : undefined), ...(dockedWidth > 0 && { paddingRight: dockedWidth }) };
  const shellClasses = ['app-shell', leftNavCollapsed && !narrow ? 'left-nav-collapsed' : '', drawer ? 'drawer-open' : '', band, appSettings.agentFaces ? '' : 'plain-agent-status'].filter(Boolean).join(' ');

  return (
    <RuntimeContextProvider value={runtimeContext}>
    <ChatsContext.Provider value={chats.list}>
    <ToastProvider>
    <div className={shellClasses} ref={leftNav.shellRef} style={shellStyle}>
      {band && <HeaderBackdrop variant={bandOf(appSettings.theme)} />}
      <LeftNav route={route} navigate={navigateFromNav} activeWorkspace={activeRepo} collapsed={leftNavCollapsed && !narrow} onToggle={toggleLeftNav} drawer={narrow ? { open: drawerOpen, onClose: closeDrawer } : undefined} conversations={chatOn ? { list: conversations, waiting } : undefined} />
      {navResizable && <button className="panel-resize-handle left-nav-resize-handle" type="button" aria-label="Resize the navigation" title="Drag to resize. Double-click for the usual width." onPointerDown={leftNav.startResize} onDoubleClick={leftNav.reset}><GripVertical size={16} /></button>}
      {drawer && <div className="nav-scrim" onClick={closeDrawer} />}

      <header className={onChat || onClaudeSession ? 'topbar is-chat' : 'topbar'} inert={drawer}>
        {narrow && <button ref={menuButtonRef} className="icon-button topbar-icon nav-menu-button" type="button" aria-label={waiting > 0 ? `Open the navigation, ${waiting} ${waiting === 1 ? 'chat waits' : 'chats wait'} on you` : 'Open the navigation'} aria-controls="left-nav" aria-expanded={drawer} onClick={() => setDrawerOpen(true)}><Menu size={20} />{waiting > 0 && <span className="chat-menu-count" aria-hidden="true">{waiting}</span>}</button>}
        {onChat ? <ChatHeader key={route.chatId ?? ''} chatId={route.chatId} chat={chats.list?.find((chat) => chat.id === route.chatId)} chats={chats} workspaces={workspaces} onDeleted={() => replace({ name: 'chat' })} onOpenSession={(sessionId) => navigate({ name: 'claude-session', sessionId })} /> : onClaudeSession ? <ClaudeSessionHeader session={claudeSession} /> : <div className="workspace-switcher" ref={workspaceMenuRef}>
          <button className="workspace-title" type="button" onClick={() => {
            setProfileMenuOpen(false);
            setActivityOpen(false);
            quickSwitcher.close();
            setWorkspaceMenuOpen((open) => !open);
          }} aria-haspopup="menu" aria-expanded={workspaceMenuOpen}>
            <WorkstreamIcon size={16} />
            <span>{activeRepo?.name ?? 'No workspace selected'}</span>
            <ChevronDown className={workspaceMenuOpen ? 'workspace-title-chevron open' : 'workspace-title-chevron'} size={15} />
          </button>
          {workspaceMenuOpen && <WorkspaceMenu workspaces={workspaces} activeWorkspaceId={activeRepo?.id} onSelect={selectWorkspace} onManage={() => {
            setWorkspaceMenuOpen(false);
            navigate({ name: 'workspaces' });
          }} />}
        </div>}
        <div className="topbar-actions">
          {runtimeContext.remoteAccess?.on && <span className="remote-access-badge" role="status" title={runtimeContext.remote ? 'You reach this server through remote access.' : `Remote access is on at ${runtimeContext.remoteAccess.url ?? 'this machine'}.`}>{runtimeContext.remote ? 'Remote session' : 'Remote access on'}</span>}
          <button className="search-trigger" type="button" onClick={() => {
            setWorkspaceMenuOpen(false);
            setProfileMenuOpen(false);
            setActivityOpen(false);
            quickSwitcher.setOpen(true);
          }} aria-label="Global search">
            <span className="global-search-icon" aria-hidden="true"><Globe size={16} /><Search size={10} strokeWidth={2.6} /></span><span>Global Search</span>
          </button>
          <button className="icon-button topbar-icon" type="button" aria-label="Recent activity" aria-expanded={activityOpen} onClick={() => {
            setWorkspaceMenuOpen(false);
            setProfileMenuOpen(false);
            quickSwitcher.close();
            setActivityOpen((open) => !open);
          }}>
            <Bell size={17} />
          </button>
          <button className="icon-button topbar-icon" onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')} aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}>
            {theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}
          </button>
          <div className="profile-menu-wrapper" ref={profileMenuRef}>
            <button
              className="user-avatar profile-trigger"
              type="button"
              aria-label="Current user"
              aria-haspopup="menu"
              aria-expanded={profileMenuOpen}
              onClick={() => {
                setWorkspaceMenuOpen(false);
                setActivityOpen(false);
                quickSwitcher.close();
                setProfileMenuOpen((open) => !open);
              }}
            >
              K
            </button>
            {profileMenuOpen && (
              <div className="profile-menu" role="menu" aria-label="User menu">
                {(person || accessLabel) && <div className="profile-menu-header">
                  {person && <strong>{personLabel[0]?.toUpperCase()}</strong>}
                  {person && <span>{personLabel}</span>}
                  {accessLabel && <span className={person ? 'profile-menu-mode is-cloud' : 'profile-menu-mode'}>{accessLabel}</span>}
                </div>}
                <button
                  className={route.name === 'settings' ? 'profile-menu-item active' : 'profile-menu-item'}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    navigate({ name: 'settings' });
                  }}
                >
                  <Settings size={15} />
                  <span>Settings</span>
                </button>
                {runtimeContext.remote && <button
                  className="profile-menu-item"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    void api.endOwnRemoteSession().finally(() => window.location.reload());
                  }}
                >
                  <LogOut size={15} />
                  <span>End remote session</span>
                </button>}
                {person && <button
                  className="profile-menu-item"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    void api.logout().then(() => refreshAppData());
                  }}
                >
                  <Settings size={15} />
                  <span>Logout</span>
                </button>}
              </div>
            )}
          </div>
        </div>
      </header>

      {activityOpen && <ActivityPanel workspaceId={activeRepo?.id} onClose={() => setActivityOpen(false)} />}
      {quickSwitcher.open && <SearchDialog workspaceId={activeRepo?.id} onClose={quickSwitcher.close} onNavigate={(path) => navigate(routeFromNavigationPath(path))} />}

      <main id="app-main" className="main-content" tabIndex={-1} inert={drawer}>
        {remoteNotice && <section className="remote-notice" role="status">
          <p>An unknown device tried to connect, or a new browser paired. Review it in Settings, Remote access.</p>
          <button type="button" className="secondary" onClick={() => {
            navigate({ name: 'settings' });
            window.dispatchEvent(new Event(openRemoteSettingsEvent));
          }}>Review</button>
        </section>}
        {dataStatus === 'unavailable' && <section className="empty-state" role="alert"><p>Application data is unavailable. Your existing workspace view is retained.</p><button type="button" className="primary" onClick={() => void refreshAppData()}>Retry</button></section>}
        {route.name === 'workstream' && <Suspense fallback={<section className="empty-state">Loading Workstream...</section>}>
          <WorkstreamPage
            workspace={activeRepo}
            refreshKey={contentRefreshKey}
            visibleStatuses={appSettings.visibleWorkstreamStatuses}
            focusedItemId={route.focusedItemId}
            focusedSessionId={route.focusedSessionId}
            onOpenPlan={(itemId, view) => navigate({ name: 'item', itemId, view })}
            onOpenHarnessRun={(runId) => navigate({ name: 'harness-run', runId })}
            onWorkspacesChanged={async () => { await refreshAppStateOnly(); }}
            onOpenWorkspaces={() => navigate({ name: 'workspaces' })}
            chats={chats.list}
            onOpenChat={(chatId) => navigate({ name: 'chat', chatId })}
          />
        </Suspense>}
        {route.name === 'item' && <Suspense fallback={<section className="empty-state">Loading item...</section>}><ItemWorkspacePage key={route.itemId} itemId={route.itemId} view={route.view} onViewChange={(view) => navigate({ name: 'item', itemId: route.itemId, view })} refreshKey={contentRefreshKey} workspaces={workspaces} onOpenChat={(chatId) => navigate({ name: 'chat', chatId })} onBack={() => navigate({ name: 'workstream' })} onContentChanged={async () => { await refreshAppStateOnly(); }} /></Suspense>}
        {route.name === 'workspaces' && <Suspense fallback={<section className="empty-state">Loading workspaces...</section>}><WorkspacesPage workspaces={workspaces} runtimeContext={runtimeContext} onChanged={async () => { await refreshAppData(); }} /></Suspense>}
        {route.name === 'settings' && <Suspense fallback={<section className="empty-state">Loading settings...</section>}><SettingsPage settings={appSettings} onChange={setAppSettings} /></Suspense>}
        {route.name === 'knowledge' && <Suspense fallback={<section className="empty-state">Loading Knowledge...</section>}><KnowledgePage workspaces={workspaces} activeWorkspace={activeRepo} location={route.location} onLocationChange={(location) => navigate({ name: 'knowledge', location })} /></Suspense>}
		{route.name === 'canvas' && <Suspense fallback={<section className="empty-state">Loading Agent Space...</section>}><CanvasPage workspace={workspaces.find((candidate) => candidate.id === route.location?.workspaceId) ?? activeRepo} location={route.location} onLocationChange={(location) => navigate({ name: 'canvas', location })} onOpenItem={(itemId) => navigate({ name: 'item', itemId })} onOpenOnCard={(itemId, sessionId) => navigate({ name: 'workstream', focusedItemId: itemId, focusedSessionId: sessionId })} onOpenHarnessRun={(runId) => navigate({ name: 'harness-run', runId })} onOpenWorkspaces={() => navigate({ name: 'workspaces' })} /></Suspense>}
        {onChat && <Suspense fallback={<section className="empty-state">Loading Chat...</section>}><ChatPage key={route.chatId ?? ''} chatId={route.chatId} chats={chats} workspaces={workspaces} focusComposer={!narrow || (route.chatId !== undefined && route.chatId === continuedChat)} onCreated={(chatId) => replace({ name: 'chat', chatId })} onNew={() => navigate({ name: 'chat' })} onOpenItem={(itemId, view) => navigate({ name: 'item', itemId, view })} /></Suspense>}
        {onClaudeSession && <Suspense fallback={<section className="empty-state">Loading Chat...</section>}><ClaudeSessionPage key={route.sessionId} sessionId={route.sessionId} session={claudeSession} chats={chats} onContinued={(chatId) => { setContinuedChat(chatId); navigate({ name: 'chat', chatId }); }} onNew={() => navigate({ name: 'chat' })} /></Suspense>}
        {onConversations && <Suspense fallback={<section className="empty-state">Loading conversations...</section>}><ConversationsPage conversations={conversations} location={route} onOpen={navigate} /></Suspense>}
        {(route.name === 'chat' || route.name === 'claude-session' || route.name === 'conversations') && !chatOn && (dataStatus === 'loading'
          ? <section className="empty-state">Loading Chat...</section>
          : <section className="empty-state" role="alert"><h1>Chat is off</h1><p>This server does not serve chats.</p><button type="button" className="primary" onClick={() => navigate({ name: 'workstream' })}>Go to Workstream</button></section>)}
        {route.name === 'harness-run' && <section className="empty-state" role="status">Opening this run…</section>}
        {route.name === 'not-found' && <section className="empty-state" role="alert"><h1>Page not found</h1><p>This link is not a Kode Stream route.</p><button type="button" className="primary" onClick={() => navigate({ name: 'workstream' })}>Go to Workstream</button></section>}
      </main>

		<SessionWindow workspaces={workspaces} chat={chatOn ? { chats, pageChatId: onChat ? route.chatId : undefined, onOpenPage: (chatId) => navigate({ name: 'chat', chatId }), onOpenItem: (itemId, view) => navigate({ name: 'item', itemId, view }) } : undefined} />
    </div>
    </ToastProvider>
    </ChatsContext.Provider>
    </RuntimeContextProvider>
  );
}

function routeFromNavigationPath(path: string) {
  const url = new URL(path, window.location.origin);
  return routeFromPath(url.pathname, url.search);
}

