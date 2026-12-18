import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api } from '../../shared/api';
import type { HostedWorkspaceEntry, HostedWorkspaces } from '../../lib/types';
import { parseSources } from './sourceSettings';
import { inferWorkspaceNameFromRemoteURL } from './workspaceDraft';
import { BranchField, SourcesField } from './workspaceFields';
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

// The Remote Git URL form of a server with sign-in. The server clones the repository and hosts the workspace.
export function HostedWorkspaceForm({ hosted, onAdded, onCancel }: {
  hosted: HostedWorkspaces;
  onAdded: (entry: HostedWorkspaceEntry) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [remoteUrl, setRemoteUrl] = useState('');
  const [name, setName] = useState('');
  const [nameEdited, setNameEdited] = useState(false);
  const [branch, setBranch] = useState('');
  const [sources, setSources] = useState('plans');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const entry = await api.addHostedWorkspace({
        remoteUrl: remoteUrl.trim(),
        name: name.trim() || undefined,
        defaultBranch: branch.trim() || undefined,
        folders: parseSources(sources).map((path) => ({ path }))
      });
      await onAdded(entry);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The workspace was not added.');
      setBusy(false);
    }
  };

  return <form className="workspace-registration-form" onSubmit={submit}>
    <div className="registration-mode-toggle" role="radiogroup" aria-label="Workspace registration mode">
      <button className="secondary active" type="button" role="radio" aria-checked="true">Remote Git URL</button>
    </div>
    <div className="hosted-workspace-allowed">
      <span>This server clones only from its allowed remotes:</span>
      <ul>{hosted.allowedRemotes.map((remote) => <li key={remote}><code>{remote}</code></li>)}</ul>
    </div>
    <label className="repo-field">Remote Git URL<input value={remoteUrl} onChange={(event) => {
      const next = event.target.value; setRemoteUrl(next); if (!nameEdited) setName(inferWorkspaceNameFromRemoteURL(next));
    }} placeholder="https://git.example.com/projects/KEY/repos/name" disabled={busy} autoComplete="off" spellCheck={false} autoFocus /></label>

    {remoteUrl.trim() && <div className="workspace-registration-revealed">
      <label className="repo-field">Workspace Name<input value={name} onChange={(event) => { setName(event.target.value); setNameEdited(true); }} placeholder="Discovery" disabled={busy} /></label>
      <div className="repo-field-grid"><BranchField value={branch} onChange={setBranch} placeholder="The remote's default" /><SourcesField value={sources} onChange={setSources} /></div>
    </div>}
    {error && <p className="hosted-workspace-error" role="alert">{error}</p>}
    <div className="workspace-registration-actions">
      <button className="secondary" type="button" onClick={onCancel} disabled={busy}>Cancel</button>
      <button className="primary" type="submit" disabled={busy || !remoteUrl.trim() || !name.trim()}>{busy ? 'Adding...' : 'Add workspace'}</button>
    </div>
  </form>;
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
