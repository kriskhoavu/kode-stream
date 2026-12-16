import { ExternalLink, FolderOpen, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../shared/api';
import { useCapability } from '../../app/runtimeCapabilities';
import type { StorageStatus, SystemConfigPaths } from '../../lib/types';

// The store is one SQLite file. The screen shows where it is, how large it is and which migration it holds, and moves
// the data directory.
export function StorageSettings() {
  const [config, setConfig] = useState<SystemConfigPaths | null>(null);
  const [status, setStatus] = useState<StorageStatus | null>(null);
  const [dataDir, setDataDir] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const canUseHost = useCapability('host');
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([api.systemConfigPaths(controller.signal), api.storageStatus(controller.signal)]).then(([paths, storage]) => {
      if (controller.signal.aborted) return;
      setConfig(paths);
      setStatus(storage);
      setDataDir(paths.dataDir);
    }).catch((caught) => { if (!controller.signal.aborted) setError(errorMessage(caught)); });
    return () => controller.abort();
  }, []);

  const dataDirChanged = Boolean(config && dataDir.trim() !== config.dataDir);

  const browse = async () => {
    setPending(true); setError(''); setMessage('');
    try {
      const selection = await api.selectDirectory();
      setDataDir(selection.path);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending(false);
    }
  };

  const reveal = async (path: string) => {
    setPending(true); setError(''); setMessage('');
    try {
      await api.openPath(path);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending(false);
    }
  };

  const save = async () => {
    setPending(true); setError(''); setMessage('');
    try {
      const saved = await api.updateSystemConfigPaths({ dataDir: dataDir.trim() });
      setConfig(saved);
      setDataDir(saved.dataDir);
      setMessage('Data directory saved. Restart Kode Stream to use it.');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending(false);
    }
  };

  return <section className="settings-section storage-settings-section">
    <header>
      <div>
        <span className="settings-group-label">Application storage</span>
        <h2>Storage</h2>
        <p>Kode Stream keeps its state in one SQLite file in the data directory.</p>
      </div>
    </header>
    {config && status ? <div className="storage-settings-fields">
      <label>Data directory
        <div className="storage-settings-path-row">
          <input value={dataDir} disabled={pending || config.dataDirEnvironmentLocked} onChange={(event) => { setDataDir(event.target.value); setMessage(''); }} />
          {canUseHost && <button className="secondary" type="button" onClick={() => void browse()} disabled={pending || config.dataDirEnvironmentLocked}><FolderOpen size={15} /> Browse</button>}
          {canUseHost && <button className="secondary" type="button" onClick={() => void reveal(dataDir)} disabled={pending || !dataDir.trim()}><ExternalLink size={15} /> Reveal</button>}
        </div>
      </label>
      {config.dataDirEnvironmentLocked && <p className="storage-settings-warning">Data directory is controlled by KODE_STREAM_DATA_DIR.</p>}
      <div className="storage-settings-derived">
        <span>Store</span>
        <code>{status.path}</code>
        {canUseHost && status.path && <button className="secondary" type="button" onClick={() => void reveal(status.path)} disabled={pending}><ExternalLink size={15} /> Reveal</button>}
      </div>
      <div className="storage-settings-derived">
        <span>Size</span>
        <code>{formatBytes(status.bytes)}</code>
      </div>
      <div className="storage-settings-derived">
        <span>Managed clone directory</span>
        <code>{config.cloneRootDir}</code>
        {canUseHost && <button className="secondary" type="button" onClick={() => void reveal(config.cloneRootDir)} disabled={pending}><ExternalLink size={15} /> Reveal</button>}
      </div>
      {status.database && <p className={status.database.ok ? 'settings-inline-status storage-ok' : 'settings-error'}>Migration version {status.database.migrationVersion}{status.database.error ? `: ${status.database.error}` : ''}</p>}
    </div> : !error && <p className="settings-inline-status" role="status">Loading storage settings...</p>}
    {error && <p className="settings-error" role="alert">{error}</p>}
    <div className="settings-actions">
      {message && <span role="status">{message}</span>}
      <button className="primary" type="button" onClick={() => void save()} disabled={pending || !config || !dataDir.trim() || !dataDirChanged}>
        <Save size={15} /> {pending ? 'Saving...' : 'Save data directory'}
      </button>
    </div>
  </section>;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

function errorMessage(caught: unknown) {
  return caught instanceof Error ? caught.message : 'Storage settings failed.';
}
