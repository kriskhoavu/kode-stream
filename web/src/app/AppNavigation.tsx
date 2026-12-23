import type { ReactNode } from 'react';
import { Bot, BookOpen, Boxes, FolderGit2, KanbanSquare as WorkstreamIcon, PanelLeftClose, PanelLeftOpen, Settings, X } from 'lucide-react';
import type { Chat, WorkspaceConfig } from '../lib/types';
import { ChatHistory } from '../features/chat/ChatHistory';
import type { ClaudeSessions } from '../features/chat/useClaudeSessions';
import { sourcePaths } from '../lib/sources';
import type { Route } from './router';

/**
 * The header's workspace menu switches workspaces; the nav only links to Manage Workspaces. On a narrow window the nav
 * is a drawer over the page.
 */
export function LeftNav({ route, navigate, activeWorkspaceId, lastSync, collapsed, onToggle, drawer, chats, claudeSessions }: {
  route: Route;
  navigate: (route: Route) => void;
  activeWorkspaceId?: string;
  lastSync: string;
  collapsed: boolean;
  onToggle: () => void;
  /** Set on a narrow window. */
  drawer?: { open: boolean; onClose: () => void };
  /** Unset without the chat capability. */
  chats?: { list?: Chat[]; waiting: number };
  claudeSessions?: ClaudeSessions;
}) {
  const label = drawer ? 'Close the navigation' : collapsed ? 'Expand navigation' : 'Collapse navigation';
  return (
    <aside className="left-nav" id="left-nav" aria-label="Main navigation" inert={drawer ? !drawer.open : undefined}>
      <div className="left-nav-brand-row">
        <button className="brand" onClick={() => navigate({ name: 'workstream' })} aria-label="Kode Stream home">
          <Boxes size={20} />
          <span>Kode Stream</span>
        </button>
        <button className="left-nav-toggle" type="button" onClick={drawer ? drawer.onClose : onToggle} aria-label={label} title={label}>{drawer ? <X size={17} /> : collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</button>
      </div>
      <div className="nav-section">
        <span className="nav-section-label">Workspace</span>
        <NavButton active={route.name === 'workstream'} onClick={() => navigate({ name: 'workstream' })} icon={<WorkstreamIcon size={18} />} label="Workstream" />
        <NavButton active={route.name === 'canvas'} onClick={() => navigate({ name: 'canvas', location: { workspaceId: activeWorkspaceId } })} icon={<Bot size={18} />} label="Agent Space" />
        <NavButton active={route.name === 'knowledge'} onClick={() => navigate({ name: 'knowledge' })} icon={<BookOpen size={18} />} label="Knowledge" />
      </div>
      {chats && <ChatHistory chats={chats.list} waiting={chats.waiting} claudeSessions={claudeSessions} route={route} navigate={navigate} collapsed={collapsed} />}
      <button className="add-repository-button" type="button" onClick={() => navigate({ name: 'workspaces' })} aria-label="Manage workspaces" title="Manage workspaces">
        <Settings size={16} />
        <span>Manage Workspaces</span>
      </button>
      <div className="repo-status">
        <span className="repo-status-label">Last scan</span>
        <span>{lastSync}</span>
      </div>
    </aside>
  );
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
