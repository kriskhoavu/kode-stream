import { act, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../shared/api';
import { remotePairingRequiredEvent, request } from '../../shared/api/http';
import { RemoteGate, takePairingCode } from './RemoteGate';

vi.mock('../../shared/api', () => ({ api: { pairRemoteBrowser: vi.fn() } }));

describe('takePairingCode', () => {
  afterEach(() => history.replaceState(null, '', '/'));

  it('takes the code and clears the fragment', () => {
    history.replaceState(null, '', '/workstream?x=1#pair=abc-DEF_123');
    expect(takePairingCode()).toBe('abc-DEF_123');
    expect(window.location.hash).toBe('');
    expect(window.location.pathname + window.location.search).toBe('/workstream?x=1');
    expect(takePairingCode()).toBe('');
  });

  it('leaves another fragment alone', () => {
    history.replaceState(null, '', '/#section');
    expect(takePairingCode()).toBe('');
    expect(window.location.hash).toBe('#section');
  });
});

describe('RemoteGate', () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows the app when no pairing is needed', () => {
    render(<RemoteGate pairingCode=""><p>the app</p></RemoteGate>);
    expect(screen.getByText('the app')).toBeInTheDocument();
    expect(api.pairRemoteBrowser).not.toHaveBeenCalled();
  });

  it('redeems the code once and then shows the app with the result', async () => {
    vi.mocked(api.pairRemoteBrowser).mockResolvedValue({ login: 'owner@example.com', deviceName: 'phone' });
    render(<StrictMode><RemoteGate pairingCode="the-code"><p>the app</p></RemoteGate></StrictMode>);
    expect(screen.queryByText('the app')).not.toBeInTheDocument();
    expect(await screen.findByText('the app')).toBeInTheDocument();
    expect(screen.getByText(/paired as owner@example.com on phone/)).toBeInTheDocument();
    expect(api.pairRemoteBrowser).toHaveBeenCalledTimes(1);
    expect(api.pairRemoteBrowser).toHaveBeenCalledWith('the-code');
  });

  it('shows how to pair, and not the app, when the code is refused', async () => {
    vi.mocked(api.pairRemoteBrowser).mockRejectedValue(new Error('the pairing code is not valid'));
    render(<RemoteGate pairingCode="old-code"><p>the app</p></RemoteGate>);
    expect(await screen.findByRole('alert')).toHaveTextContent('the pairing code is not valid');
    expect(screen.getByText('This browser is not paired')).toBeInTheDocument();
    expect(screen.queryByText('the app')).not.toBeInTheDocument();
  });

  it('replaces the app with the pairing page when the server asks for a pairing', async () => {
    render(<RemoteGate pairingCode=""><p>the app</p></RemoteGate>);
    act(() => { window.dispatchEvent(new Event(remotePairingRequiredEvent)); });
    expect(await screen.findByText('This browser is not paired')).toBeInTheDocument();
    expect(screen.queryByText('the app')).not.toBeInTheDocument();
  });
});

describe('request', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('announces a refusal of gate 4 and no other refusal', async () => {
    const heard = vi.fn();
    window.addEventListener(remotePairingRequiredEvent, heard);
    const answer = (status: number, body: unknown) => ({ ok: false, status, json: async () => body });
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(answer(401, { error: 'sign in', code: 'unauthenticated' }))
      .mockResolvedValueOnce(answer(403, { error: 'no', code: 'remote_pairing_required' }))
      .mockResolvedValueOnce(answer(401, { error: 'not paired', code: 'remote_pairing_required' })));
    await expect(request('/api/state', undefined, false)).rejects.toThrow('sign in');
    await expect(request('/api/state', undefined, false)).rejects.toThrow('no');
    expect(heard).not.toHaveBeenCalled();
    await expect(request('/api/state', undefined, false)).rejects.toThrow('not paired');
    await waitFor(() => expect(heard).toHaveBeenCalledTimes(1));
    window.removeEventListener(remotePairingRequiredEvent, heard);
  });
});
