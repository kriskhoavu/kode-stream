import type { ReactNode } from 'react';
import { Bell, Bot, BookOpen, Boxes, FolderGit2, Globe, KanbanSquare as WorkstreamIcon, Moon, PanelLeftClose, PanelLeftOpen, Search, Settings, SlidersHorizontal, Sun, X } from 'lucide-react';
import type { WorkspaceConfig } from '../lib/types';
import { ConversationNav } from '../features/chat/ConversationNav';
import type { ChatPanes } from '../features/chat/chatPanes';
import type { Conversation } from '../features/chat/conversations';
import { sourcePaths } from '../lib/sources';
import type { Route } from './router';

/**
 * The header's workspace menu switches workspaces; the nav only links to Manage Workspaces. On a narrow window the nav
 * is a drawer over the page.
 */
export function LeftNav({ route, navigate, activeWorkspace, collapsed, onToggle, drawer, tools, conversations }: {
  route: Route;
  navigate: (route: Route) => void;
  activeWorkspace?: { id: string; name: string };
  collapsed: boolean;
  onToggle: () => void;
  /** Set on a narrow window. */
  drawer?: { open: boolean; onClose: () => void };
  /** What the top bar offers. The drawer shows it on a page that has no top bar: the Chat page of a phone. */
  tools?: DrawerTools;
  /** Unset without the chat capability. */
  conversations?: { list?: Conversation[]; /** Why there is no list yet. */ problem?: string; /** How many chats wait on the person. */ waiting: number; panes: ChatPanes };
}) {
  const label = drawer ? 'Close the navigation' : collapsed ? 'Expand navigation' : 'Collapse navigation';
  return (
    <aside className="left-nav" id="left-nav" aria-label="Main navigation" inert={drawer ? !drawer.open : undefined}>
      <div className="left-nav-brand-row">
        <button className="brand" onClick={() => navigate({ name: 'workstream' })} aria-label="Kode Stream home">
          <Boxes size={16} />
          <span>Kode Stream</span>
        </button>
        <button className="left-nav-toggle" type="button" onClick={drawer ? drawer.onClose : onToggle} aria-label={label} title={label}>{drawer ? <X size={17} /> : collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</button>
      </div>
      <div className="nav-section">
        <span className="nav-section-label">Workspace</span>
        <NavButton active={route.name === 'workstream'} onClick={() => navigate({ name: 'workstream' })} icon={<WorkstreamIcon size={16} />} label="Workstream" />
        <NavButton active={route.name === 'canvas'} onClick={() => navigate({ name: 'canvas', location: { workspaceId: activeWorkspace?.id } })} icon={<Bot size={16} />} label="Agent Space" />
        <NavButton active={route.name === 'knowledge'} onClick={() => navigate({ name: 'knowledge' })} icon={<BookOpen size={16} />} label="Knowledge" />
      </div>
      {conversations && <ConversationNav conversations={conversations.list} problem={conversations.problem} waiting={conversations.waiting} workspace={activeWorkspace} route={route} navigate={navigate} panes={conversations.panes} collapsed={collapsed} />}
      {tools && <div className="nav-drawer-tools" role="group" aria-label="Kode Stream">
        <button type="button" aria-label="Global search" title="Global search" onClick={tools.onSearch}><span className="global-search-icon" aria-hidden="true"><Globe size={18} /><Search size={10} strokeWidth={2.6} /></span></button>
        <button type="button" aria-label="Recent activity" title="Recent activity" onClick={tools.onActivity}><Bell size={18} aria-hidden="true" /></button>
        <button type="button" aria-label={tools.mode === 'light' ? 'Switch to dark mode' : 'Switch to light mode'} title={tools.mode === 'light' ? 'Dark mode' : 'Light mode'} onClick={tools.onMode}>{tools.mode === 'light' ? <Moon size={18} aria-hidden="true" /> : <Sun size={18} aria-hidden="true" />}</button>
        <button type="button" aria-label="Settings" title="Settings" aria-current={route.name === 'settings' ? 'page' : undefined} onClick={tools.onSettings}><SlidersHorizontal size={18} aria-hidden="true" /></button>
      </div>}
      <button className="add-repository-button" type="button" onClick={() => navigate({ name: 'workspaces' })} aria-label="Manage workspaces" title="Manage workspaces">
        <Settings size={16} />
        <span>Manage Workspaces</span>
      </button>
    </aside>
  );
}

export interface DrawerTools {
  /** Light or dark. */
  mode: string;
  onSearch: () => void;
  onActivity: () => void;
  onMode: () => void;
  onSettings: () => void;
}

export function WorkspaceMenu({ workspaces, activeWorkspaceId, onSelect, onManage }: {
  workspaces: WorkspaceConfig[];
  activeWorkspaceId?: string;
  onSelect: (workspace: WorkspaceConfig) => void;
  onManage: () => void;
}) {
  return (
    <div className="workspace-menu" role="menu">
        <div className="workspace-menu-header">
          <strong>Workspaces</strong>
          <span>{workspaces.length} workspace{workspaces.length === 1 ? '' : 's'}</span>
        </div>
        <div className="workspace-menu-list">
          {workspaces.map((repo) => (
            <button
              className={repo.id === activeWorkspaceId ? 'workspace-menu-item active' : 'workspace-menu-item'}
              key={repo.id}
              type="button"
              onClick={() => onSelect(repo)}
              role="menuitem"
              title={repo.path}
            >
              <FolderGit2 size={16} />
              <span>
                <strong>{repo.name}</strong>
                <small>{repo.accessMode === 'hosted' ? 'Hosted' : 'Local'} · {repo.baselineBranch} · {sourcePaths(repo).join(', ') || 'plans'}</small>
              </span>
            </button>
          ))}
          {workspaces.length === 0 && <span className="workspace-menu-empty">No workspaces registered</span>}
        </div>
        <button className="workspace-menu-add" type="button" onClick={onManage}>
          <Settings size={15} />
          Manage Workspaces
        </button>
      </div>
  );
}

function NavButton({ active, icon, label, onClick }: { active: boolean; icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button className={active ? 'nav-button active' : 'nav-button'} onClick={onClick}>
      {icon}
      <span>{label}</span>
    </button>
  );
}
