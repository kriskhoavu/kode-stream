import { Link2, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../shared/api';
import type { RemoteAccessView, RemotePairing, RemoteSession } from '../../lib/types';
import { QrCode } from './QrCode';
import { markRemoteActivitySeen } from './remoteNotice';
import './remote.css';

// Remote access at the machine: where the remote listener answers, who may use it, the pairing of one browser and
// the browsers that are paired. A remote browser never sees this screen: the server refuses each of its routes.
export function RemoteAccessSettings() {
  const [access, setAccess] = useState<RemoteAccessView | null>(null);
  const [sessions, setSessions] = useState<RemoteSession[]>([]);
  const [pairing, setPairing] = useState<RemotePairing | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (signal?: AbortSignal) => {
    const [nextAccess, nextSessions] = await Promise.all([api.remoteAccess(signal), api.remoteSessions(signal)]);
    if (signal?.aborted) return;
    setAccess(nextAccess);
    setSessions(nextSessions);
    // The owner is reading this screen, so the notice in the app has done its work.
    markRemoteActivitySeen();
    // A redeemed or expired pairing is no longer open, so its link leaves the screen.
    if (!nextAccess.pairingExpiresAt) setPairing(null);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).catch((caught) => { if (!controller.signal.aborted) setError(errorMessage(caught)); });
    return () => controller.abort();
  }, [load]);

  // The screen keeps itself current: quickly while a pairing waits for its browser, slowly for a new attempt.
  useEffect(() => {
    const timer = window.setInterval(() => { void load().catch(() => undefined); }, pairing ? 3000 : 15000);
    return () => window.clearInterval(timer);
  }, [pairing, load]);

  const run = async (action: () => Promise<unknown>) => {
    setPending(true); setError('');
    try {
      await action();
      await load();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending(false);
    }
  };

  const createPairing = () => run(async () => {
    const created = await api.createRemotePairing();
    setAccess((current) => current ? { ...current, pairingExpiresAt: created.expiresAt } : current);
    setPairing(created);
  });

  return <section className="settings-section remote-settings-section">
    <header>
      <div>
        <span className="settings-group-label">This machine</span>
        <h2>Remote access</h2>
        <p>Your own devices reach Kode Stream through Tailscale. A browser must be paired here before the server answers it.</p>
      </div>
      {access && <span className="settings-count">{access.on ? 'On' : access.enabled ? 'Closed' : 'Off'}</span>}
    </header>
    {access ? <div className="remote-settings-fields">
      {!access.enabled && <p className="settings-inline-status">Remote access is off. Name the allowed Tailscale logins in <code>KS_TAILSCALE_USERS</code>, then restart Kode Stream.</p>}
      {access.enabled && !access.on && <p className="settings-error" role="alert">The remote listener is closed{access.closed ? `: ${access.closed}` : ''}. Restart Kode Stream to open it again.</p>}
      {access.on && <div className="remote-settings-row"><span>Address</span><code>{access.url}</code></div>}
      {access.enabled && <div className="remote-settings-row"><span>Allowed logins</span><code>{access.logins.join(', ') || 'none'}</code></div>}

      {access.on && <div className="remote-pairing">
        <h3>Pair a browser</h3>
        <p>Create a pairing, then scan the code with the device, or open the link in its browser. The link works once, for five minutes.</p>
        <button className="primary" type="button" disabled={pending} onClick={() => void createPairing()}><Link2 size={15} /> {pairing ? 'Create a new pairing' : 'Create pairing'}</button>
        {pairing && <div className="remote-pairing-link">
          <QrCode text={pairing.url} label="Pairing link as a QR code" />
          <div>
            <label>Pairing link
              <input readOnly value={pairing.url} onFocus={(event) => event.target.select()} />
            </label>
            <p className="settings-inline-status" role="status">Open until {formatTime(pairing.expiresAt)}.</p>
          </div>
        </div>}
      </div>}

      {access.enabled && <div className="remote-sessions remote-attempts">
        <h3>Unknown devices</h3>
        <p>Devices that tried to connect and were refused: their login is not allowed, or no browser on them is paired. A device with a paired browser is not listed. If you do not know a device, check your tailnet.</p>
        {access.attempts.length === 0 ? <p className="settings-inline-status">No unknown device tried to connect.</p> : <ul>
          {access.attempts.map((attempt) => <li key={attempt.address}>
            <span><strong>{attempt.deviceName || 'Unknown device'}</strong><small>{attempt.login || 'no login'}</small></span>
            <span><small>{attempt.address}</small><small>{attempt.reason}</small></span>
            <span><small>Last seen {formatDate(attempt.lastSeenAt)}</small><small>{attempt.count === 1 ? '1 request' : `${attempt.count} requests`}</small></span>
          </li>)}
        </ul>}
        {access.attempts.length > 0 && <button className="secondary" type="button" disabled={pending} onClick={() => void run(() => api.clearRemoteAttempts())}>Clear the list</button>}
      </div>}

      <div className="remote-sessions">
        <h3>Paired browsers</h3>
        {sessions.length === 0 ? <p className="settings-inline-status">No browser is paired.</p> : <ul>
          {sessions.map((session) => <li key={session.id}>
            <span><strong>{session.deviceName || session.deviceId}</strong><small>{session.login}</small></span>
            <span><small>Paired {formatDate(session.createdAt)}</small><small>Last seen {formatDate(session.lastSeenAt)}</small></span>
            <button className="secondary" type="button" disabled={pending} aria-label={`End the session of ${session.deviceName || session.deviceId}`} onClick={() => void run(() => api.endRemoteSession(session.id))}><Trash2 size={15} /> End</button>
          </li>)}
        </ul>}
        {sessions.length > 0 && <button className="secondary" type="button" disabled={pending} onClick={() => void run(() => api.endRemoteSessions())}>End every session</button>}
      </div>
    </div> : !error && <p className="settings-inline-status" role="status">Loading remote access...</p>}
    {error && <p className="settings-error" role="alert">{error}</p>}
  </section>;
}

function errorMessage(caught: unknown): string {
  return caught instanceof Error ? caught.message : 'The request failed.';
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
