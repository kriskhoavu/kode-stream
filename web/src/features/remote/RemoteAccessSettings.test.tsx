import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../shared/api';
import type { RemoteAccessView, RemoteSession } from '../../lib/types';
import { RemoteAccessSettings } from './RemoteAccessSettings';
import { remoteActivityUnseen } from './remoteNotice';

vi.mock('../../shared/api', () => ({ api: {
  remoteAccess: vi.fn(),
  remoteSessions: vi.fn(),
  createRemotePairing: vi.fn(),
  endRemoteSession: vi.fn(),
  endRemoteSessions: vi.fn(),
  clearRemoteAttempts: vi.fn()
} }));

const on: RemoteAccessView = { enabled: true, on: true, url: 'https://machine.example.ts.net', logins: ['owner@example.com'], attempts: [] };
const phone: RemoteSession = { id: 's1', login: 'owner@example.com', deviceId: 'n1', deviceName: 'phone', createdAt: '2026-01-01T10:00:00Z', lastSeenAt: '2026-01-01T11:00:00Z' };

describe('RemoteAccessSettings', () => {
  afterEach(() => vi.clearAllMocks());

  it('says how to turn remote access on when the server runs without it', async () => {
    vi.mocked(api.remoteAccess).mockResolvedValue({ enabled: false, on: false, logins: [], attempts: [] });
    vi.mocked(api.remoteSessions).mockResolvedValue([]);
    render(<RemoteAccessSettings />);
    expect(await screen.findByText(/Remote access is off/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create pairing' })).not.toBeInTheDocument();
  });

  it('offers no pairing while the remote listener is closed', async () => {
    vi.mocked(api.remoteAccess).mockResolvedValue({ ...on, on: false, url: undefined, closed: 'the serve handler changed' });
    vi.mocked(api.remoteSessions).mockResolvedValue([]);
    render(<RemoteAccessSettings />);
    expect(await screen.findByRole('alert')).toHaveTextContent('the serve handler changed');
    expect(screen.queryByRole('button', { name: 'Create pairing' })).not.toBeInTheDocument();
  });

  it('shows the address and the logins, and draws a pairing as a link and a code', async () => {
    vi.mocked(api.remoteAccess).mockResolvedValue(on);
    vi.mocked(api.remoteSessions).mockResolvedValue([]);
    vi.mocked(api.createRemotePairing).mockResolvedValue({ url: 'https://machine.example.ts.net/#pair=abc', expiresAt: '2026-01-01T10:05:00Z' });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<RemoteAccessSettings />);
    expect(await screen.findByText('https://machine.example.ts.net')).toBeInTheDocument();
    expect(screen.getByText('owner@example.com')).toBeInTheDocument();

    vi.mocked(api.remoteAccess).mockResolvedValue({ ...on, pairingExpiresAt: '2026-01-01T10:05:00Z' });
    fireEvent.click(screen.getByRole('button', { name: 'Create pairing' }));
    expect(await screen.findByDisplayValue('https://machine.example.ts.net/#pair=abc')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Pairing link as a QR code' })).toBeInTheDocument();
    // The code is drawn in the page: no request leaves for it.
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('lists the paired browsers and ends one or all of them', async () => {
    vi.mocked(api.remoteAccess).mockResolvedValue(on);
    vi.mocked(api.remoteSessions).mockResolvedValue([phone]);
    vi.mocked(api.endRemoteSession).mockResolvedValue(undefined);
    vi.mocked(api.endRemoteSessions).mockResolvedValue(undefined);
    render(<RemoteAccessSettings />);
    expect(await screen.findByText('phone')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'End the session of phone' }));
    await waitFor(() => expect(api.endRemoteSession).toHaveBeenCalledWith('s1'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'End every session' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'End every session' }));
    await waitFor(() => expect(api.endRemoteSessions).toHaveBeenCalledTimes(1));
  });

  it('lists the unknown devices above the paired browsers and clears them', async () => {
    const attempts = [
      { address: '100.64.0.9', login: 'stranger@example.com', deviceId: '', deviceName: '', reason: 'login not allowed', firstSeenAt: '2026-01-01T09:00:00Z', lastSeenAt: '2026-01-01T09:30:00Z', count: 12 },
      { address: '100.64.0.7', login: 'owner@example.com', deviceId: 'n7', deviceName: 'tablet', reason: 'not paired', firstSeenAt: '2026-01-01T09:10:00Z', lastSeenAt: '2026-01-01T09:10:00Z', count: 1 }
    ];
    vi.mocked(api.remoteAccess).mockResolvedValue({ ...on, attempts });
    vi.mocked(api.remoteSessions).mockResolvedValue([phone]);
    vi.mocked(api.clearRemoteAttempts).mockResolvedValue(undefined);
    render(<RemoteAccessSettings />);

    expect(await screen.findByText('tablet')).toBeInTheDocument();
    expect(screen.getByText('Unknown device')).toBeInTheDocument();
    expect(screen.getByText('stranger@example.com')).toBeInTheDocument();
    expect(screen.getByText('100.64.0.9')).toBeInTheDocument();
    expect(screen.getByText('login not allowed')).toBeInTheDocument();
    expect(screen.getByText('12 requests')).toBeInTheDocument();
    expect(screen.getByText('1 request')).toBeInTheDocument();
    const headings = screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
    expect(headings.indexOf('Unknown devices')).toBeLessThan(headings.indexOf('Paired browsers'));

    vi.mocked(api.remoteAccess).mockResolvedValue(on);
    fireEvent.click(screen.getByRole('button', { name: 'Clear the list' }));
    await waitFor(() => expect(api.clearRemoteAttempts).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('No unknown device tried to connect.')).toBeInTheDocument();
  });

  it('marks the remote activity as seen once the owner reads the screen', async () => {
    localStorage.clear();
    const activityAt = new Date(Date.now() - 60_000).toISOString();
    expect(remoteActivityUnseen(activityAt)).toBe(true);
    vi.mocked(api.remoteAccess).mockResolvedValue(on);
    vi.mocked(api.remoteSessions).mockResolvedValue([]);
    render(<RemoteAccessSettings />);
    await screen.findByText('No browser is paired.');
    expect(remoteActivityUnseen(activityAt)).toBe(false);
  });
});
