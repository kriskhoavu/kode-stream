import { type FormEvent, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ModalLayer } from '../../components/ModalLayer';
import { useModalDialog } from '../../components/overlay';
import { api } from '../../shared/api';
import type { HostedWorkspaceEntry, HostedWorkspaces } from '../../lib/types';
import './hostedRepositories.css';

const pollMs = 2000;

// The server's hosted workspaces, for an admin. It reads again while a clone runs, and tells the page when one settles.
export function useHostedWorkspaces(enabled: boolean, onChanged: () => void | Promise<void>) {
  const [hosted, setHosted] = useState<HostedWorkspaces | null>(null);
  const cloning = useRef<Set<string>>(new Set());
  const changed = useRef(onChanged);
  changed.current = onChanged;

  const reload = useCallback(async () => {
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

// An admin may add a repository when the server lists a remote, and remove a workspace that was added.
export function offersHostedRepositories(hosted: HostedWorkspaces | null): boolean {
  return Boolean(hosted && (hosted.allowedRemotes.length > 0 || hosted.workspaces.some((entry) => !entry.declared)));
}

const stateLabels: Record<HostedWorkspaceEntry['state'], string> = { ready: 'Ready', cloning: 'Cloning', failed: 'Not ready' };

export function HostedRepositoriesDialog({ hosted, onReload, onChanged, onClose }: {
  hosted: HostedWorkspaces;
  onReload: () => Promise<void>;
  onChanged: () => void | Promise<void>;
  onClose: () => void;
}) {
  const [remoteUrl, setRemoteUrl] = useState('');
  const [folders, setFolders] = useState('plans');
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [branch, setBranch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState<HostedWorkspaceEntry | null>(null);
  const dialog = useModalDialog(onClose, !busy && !removing);
  const added = hosted.workspaces.filter((entry) => !entry.declared);
  const canAdd = hosted.allowedRemotes.length > 0;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.addHostedWorkspace({
        remoteUrl: remoteUrl.trim(),
        id: id.trim() || undefined,
        name: name.trim() || undefined,
        defaultBranch: branch.trim() || undefined,
        folders: folders.split(',').map((path) => path.trim()).filter(Boolean).map((path) => ({ path }))
      });
      setRemoteUrl('');
      setId('');
      setName('');
      await onReload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The repository was not added.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    setError('');
    try {
      await api.removeHostedWorkspace(removing.id);
      await onReload();
      await onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The workspace was not removed.');
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  };

  return (
    <ModalLayer>
      <section className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
        <div ref={dialog.ref as RefObject<HTMLDivElement>} className="modal-panel hosted-repositories-modal" role="dialog" aria-modal="true" aria-labelledby="hosted-repositories-title">
          <header>
            <div><h2 id="hosted-repositories-title">Add repository</h2><span>The server clones the repository and keeps it as a hosted workspace.</span></div>
            <button className="icon-button" type="button" onClick={onClose} disabled={busy} aria-label="Close add repository"><X size={16} /></button>
          </header>

          {canAdd ? <form className="hosted-repositories-form" onSubmit={submit}>
            <div className="hosted-repositories-allowed">
              <span>Allowed remotes</span>
              <ul>{hosted.allowedRemotes.map((remote) => <li key={remote}><code>{remote}</code></li>)}</ul>
            </div>
            <label className="repo-field">Repository URL
              <input data-autofocus aria-label="Repository URL" value={remoteUrl} onChange={(event) => setRemoteUrl(event.target.value)} placeholder="https://git.example.com/projects/KEY/repos/name" required disabled={busy} autoComplete="off" spellCheck={false} />
            </label>
            <label className="repo-field">Folders
              <input aria-label="Folders" value={folders} onChange={(event) => setFolders(event.target.value)} placeholder="plans, wiki" required disabled={busy} autoComplete="off" spellCheck={false} />
              <small>Folders of the repository that hold plans or knowledge, separated by commas. Each must exist.</small>
            </label>
            <div className="hosted-repositories-optional">
              <label className="repo-field">Workspace id
                <input aria-label="Workspace id" value={id} onChange={(event) => setId(event.target.value)} placeholder="the repository's name" disabled={busy} autoComplete="off" spellCheck={false} />
              </label>
              <label className="repo-field">Name
                <input aria-label="Workspace name" value={name} onChange={(event) => setName(event.target.value)} placeholder="the repository's name" disabled={busy} autoComplete="off" />
              </label>
              <label className="repo-field">Branch
                <input aria-label="Branch" value={branch} onChange={(event) => setBranch(event.target.value)} placeholder="the remote's default" disabled={busy} autoComplete="off" spellCheck={false} />
              </label>
            </div>
            <div className="modal-actions">
              <button className="primary" type="submit" disabled={busy || !remoteUrl.trim() || !folders.trim()}>Add repository</button>
            </div>
          </form> : <p className="modal-help">This server lists no allowed remote, so it adds no repository.</p>}

          {error && <p className="hosted-repositories-error" role="alert">{error}</p>}

          {added.length > 0 && <div className="hosted-repositories-added">
            <h3>Added repositories</h3>
            <ul>
              {added.map((entry) => <li key={entry.id}>
                <div>
                  <strong>{entry.name}</strong>
                  <code>{entry.remoteUrl}</code>
                  {entry.error && <small role="status">{entry.error}</small>}
                </div>
                <span className={`hosted-repositories-state ${entry.state}`}>{stateLabels[entry.state]}</span>
                <button className="icon-button" type="button" onClick={() => setRemoving(entry)} disabled={busy || entry.state === 'cloning'} aria-label={`Remove ${entry.name}`} title="Remove"><Trash2 size={15} /></button>
              </li>)}
            </ul>
          </div>}
        </div>
      </section>
      {removing && <ConfirmDialog
        title="Remove repository"
        message={`Remove ${removing.name}? The server deletes its checkout and its board. The remote repository stays as it is.`}
        confirmLabel="Remove"
        danger
        busy={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={() => void remove()}
      />}
    </ModalLayer>
  );
}
