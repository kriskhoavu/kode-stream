import { useCallback, useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api } from '../../shared/api';
import type { HostedJiraConnection, HostedWorkspaceEntry, HostedWorkspaces } from '../../lib/types';
import './hostedWorkspaces.css';

const pollMs = 2000;

// The server's hosted workspaces, for an admin. It reads again while a clone runs, and tells the page when one settles.
export function useHostedWorkspaces(enabled: boolean, onChanged: () => void | Promise<void>) {
  const [hosted, setHosted] = useState<HostedWorkspaces | null>(null);
  const cloning = useRef<Set<string>>(new Set());
  const changed = useRef(onChanged);
  changed.current = onChanged;

  // `added` names a workspace whose clone has just started, so a clone that ends before this read still settles.
  const reload = useCallback(async (added?: string) => {
    if (added) cloning.current.add(added);
    try {
      const next = await api.hostedWorkspaces();
      const now = new Set(next.workspaces.filter((entry) => entry.state === 'cloning').map((entry) => entry.id));
      const settled = [...cloning.current].some((id) => !now.has(id));
      cloning.current = now;
      setHosted(next);
      if (settled) void changed.current();
    } catch {
      // The route answers 403 to everyone but an admin, and the page then offers nothing.
      setHosted(null);
    }
  }, []);

  useEffect(() => {
    if (enabled) void reload();
    else setHosted(null);
  }, [enabled, reload]);

  const waiting = hosted?.workspaces.some((entry) => entry.state === 'cloning') ?? false;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => void reload(), pollMs);
    return () => window.clearInterval(timer);
  }, [waiting, reload]);

  return { hosted, reload };
}

// An admin adds a hosted workspace where the server lists a remote.
export function addsHostedWorkspaces(hosted: HostedWorkspaces | null): boolean {
  return Boolean(hosted && hosted.allowedRemotes.length > 0);
}

const stateLabels: Record<HostedWorkspaceEntry['state'], string> = { ready: 'Ready', cloning: 'Cloning', failed: 'Not ready' };

// The remotes a server with sign-in clones from, shown below the URL field.
export function AllowedRemotes({ hosted }: { hosted: HostedWorkspaces }) {
  return <div className="hosted-workspace-allowed">
    <span>This server clones only from its allowed remotes:</span>
    {hosted.allowedRemotes.map((remote) => <code key={remote}>{remote}</code>)}
  </div>;
}

// The Jira choice of a workspace added with sign-in: a connection of the workspaces file, and the workspace's project.
export interface HostedJiraChoice { from: string; projectKey: string }

// The Jira step of a server with sign-in. The server keeps each connection's host and token, so the form offers the
// connections its workspaces file declares and asks for the project alone.
export function HostedJiraFields({ connections, value, onChange }: {
  connections: HostedJiraConnection[];
  value: HostedJiraChoice | null;
  onChange: (value: HostedJiraChoice | null) => void;
}) {
  const chosen = connections.find((connection) => connection.from === value?.from);
  return <section className="jira-connection-fields">
    <label className="repo-field jira-connection-toggle">
      <span className="jira-connection-title">
        <input type="checkbox" checked={value !== null} onChange={(event) => onChange(event.target.checked ? { from: connections[0].from, projectKey: connections[0].projectKey } : null)} />
        Jira integration
      </span>
    </label>
    {value && <>
      {/* The connection fixes its type. The form shows it and does not change it. */}
      <div className="registration-mode-toggle hosted-workspace-jira-type" role="radiogroup" aria-label="Jira deployment type" title="The connection sets its type.">
        <button type="button" role="radio" aria-checked={chosen?.deploymentType === 'cloud'} className={chosen?.deploymentType === 'cloud' ? 'secondary active' : 'secondary'} disabled>Cloud</button>
        <button type="button" role="radio" aria-checked={chosen?.deploymentType === 'server'} className={chosen?.deploymentType === 'server' ? 'secondary active' : 'secondary'} disabled>Server / Data Center</button>
      </div>
      <div className="repo-field-grid">
        <label className="repo-field">Connection
          <select aria-label="Jira connection" value={value.from} onChange={(event) => onChange({ ...value, from: event.target.value })}>
            {connections.map((connection) => <option key={connection.from} value={connection.from}>{connection.host} ({connection.name})</option>)}
          </select>
        </label>
        <label className="repo-field">Project Key<input aria-label="Jira project key" value={value.projectKey} onChange={(event) => onChange({ ...value, projectKey: event.target.value.toUpperCase() })} placeholder="DI" /></label>
      </div>
      <small className="hosted-workspace-jira-note">The workspace uses a connection of the server's workspaces file. Its host and token stay on the server.</small>
    </>}
  </section>;
}

// A hosted workspace the board does not hold yet: its clone runs, or it failed.
export function PendingHostedWorkspace({ entry, onRemove }: { entry: HostedWorkspaceEntry; onRemove?: (entry: HostedWorkspaceEntry) => void }) {
  return <div className="workspace-manager-list-item hosted-workspace-pending" role="status">
    <div className="hosted-workspace-pending-body">
      <span className="workspace-manager-item-title">
        <strong>{entry.name}</strong>
        <span className={`workspace-manager-state hosted-workspace-${entry.state}`}>{stateLabels[entry.state]}</span>
      </span>
      <span className="workspace-manager-item-path" title={entry.remoteUrl}>{entry.remoteUrl}</span>
      {entry.error && <span className="hosted-workspace-pending-error">{entry.error}</span>}
    </div>
    {onRemove && !entry.declared && entry.state !== 'cloning' && <button className="icon-button" type="button" onClick={() => onRemove(entry)} aria-label={`Remove ${entry.name}`} title="Remove"><Trash2 size={15} /></button>}
  </div>;
}
