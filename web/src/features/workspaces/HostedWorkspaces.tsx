import { useCallback, useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api } from '../../shared/api';
import type { HostedWorkspaceEntry, HostedWorkspaces } from '../../lib/types';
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
