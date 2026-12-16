import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../shared/api';
import { StorageSettings } from './StorageSettings';

vi.mock('../../shared/api', () => ({ api: {
  systemConfigPaths: vi.fn(),
  storageStatus: vi.fn(),
  selectDirectory: vi.fn(),
  openPath: vi.fn(),
  updateSystemConfigPaths: vi.fn()
} }));

describe('StorageSettings', () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('saves a selected data directory and explains restart behavior', async () => {
    vi.mocked(api.systemConfigPaths).mockResolvedValue({ dataDir: '/old', defaultDataDir: '/default', cloneRootDir: '/old/clones' });
    vi.mocked(api.storageStatus).mockResolvedValue(storageStatus());
    vi.mocked(api.selectDirectory).mockResolvedValue({ path: '/new' });
    vi.mocked(api.updateSystemConfigPaths).mockResolvedValue({ dataDir: '/new', defaultDataDir: '/default', cloneRootDir: '/new/clones', restartRequired: true });
    render(<StorageSettings />);

    fireEvent.click(await screen.findByRole('button', { name: 'Browse' }));
    await waitFor(() => expect(screen.getByDisplayValue('/new')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Save data directory' }));

    await waitFor(() => expect(api.updateSystemConfigPaths).toHaveBeenCalledWith({ dataDir: '/new' }));
    expect(await screen.findByText(/Restart Kode Stream/)).toBeInTheDocument();
  });

  it('reports a bootstrap write failure without claiming restart success', async () => {
    vi.mocked(api.systemConfigPaths).mockResolvedValue({ dataDir: '/old', defaultDataDir: '/default', cloneRootDir: '/old/clones' });
    vi.mocked(api.storageStatus).mockResolvedValue(storageStatus());
    vi.mocked(api.updateSystemConfigPaths).mockRejectedValue(new Error('invalid bootstrap settings'));
    render(<StorageSettings />);

    fireEvent.change(await screen.findByDisplayValue('/old'), { target: { value: '/new' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save data directory' }));

    expect(await screen.findByText('invalid bootstrap settings')).toBeInTheDocument();
    expect(screen.queryByText(/Restart Kode Stream/)).not.toBeInTheDocument();
  });

  it('shows the store path, its size and its migration version, with no choice and no sync', async () => {
    vi.mocked(api.systemConfigPaths).mockResolvedValue({ dataDir: '/data', defaultDataDir: '/default', cloneRootDir: '/data/clones' });
    vi.mocked(api.storageStatus).mockResolvedValue(storageStatus({ bytes: 3 * 1024 * 1024 }));
    render(<StorageSettings />);

    expect(await screen.findByText('/data/kode-stream.db')).toBeInTheDocument();
    expect(screen.getByText('3.0 MB')).toBeInTheDocument();
    expect(screen.getByText('Migration version 18')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /sync|data-dir to|to data-dir/i })).not.toBeInTheDocument();
  });

  it('reports a store that fails its health check', async () => {
    vi.mocked(api.systemConfigPaths).mockResolvedValue({ dataDir: '/data', defaultDataDir: '/default', cloneRootDir: '/data/clones' });
    vi.mocked(api.storageStatus).mockResolvedValue(storageStatus({ database: { ok: false, migrationVersion: 18, error: 'disk I/O error' } }));
    render(<StorageSettings />);

    expect(await screen.findByText('Migration version 18: disk I/O error')).toHaveClass('settings-error');
  });

  it('disables data-directory editing when the environment owns the setting', async () => {
    vi.mocked(api.systemConfigPaths).mockResolvedValue({ dataDir: '/locked', defaultDataDir: '/default', cloneRootDir: '/locked/clones', dataDirEnvironmentLocked: true });
    vi.mocked(api.storageStatus).mockResolvedValue(storageStatus());
    render(<StorageSettings />);

    expect(await screen.findByDisplayValue('/locked')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Browse' })).toBeDisabled();
    expect(screen.getByText(/controlled by KODE_STREAM_DATA_DIR/)).toBeInTheDocument();
  });
});

function storageStatus(overrides: Partial<Awaited<ReturnType<typeof api.storageStatus>>> = {}) {
  return {
    path: '/data/kode-stream.db',
    bytes: 512,
    database: { ok: true, migrationVersion: 18 },
    ...overrides
  } as Awaited<ReturnType<typeof api.storageStatus>>;
}
