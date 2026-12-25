import type { RemoteAccessView, RemotePairing, RemotePairResult, RemoteSession } from '../../lib/types';
import { request } from './http';

// The first six answer the machine's own browser only. The last two answer a remote browser only.
export const remoteApi = {
  remoteAccess: (signal?: AbortSignal) => request<RemoteAccessView>('/api/remote/access', { signal }, !signal)
    .then((view) => ({ ...view, logins: Array.isArray(view.logins) ? view.logins : [], attempts: Array.isArray(view.attempts) ? view.attempts : [] })),
  createRemotePairing: () => request<RemotePairing>('/api/remote/pairings', { method: 'POST' }),
  remoteSessions: (signal?: AbortSignal) => request<RemoteSession[]>('/api/remote/sessions', { signal }, !signal)
    .then((sessions) => (Array.isArray(sessions) ? sessions : [])),
  endRemoteSession: (id: string) => request<unknown>(`/api/remote/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  endRemoteSessions: () => request<unknown>('/api/remote/sessions', { method: 'DELETE' }),
  clearRemoteAttempts: () => request<unknown>('/api/remote/attempts', { method: 'DELETE' }),
  // The code travels in the body, never in the address.
  pairRemoteBrowser: (code: string) => request<RemotePairResult>('/api/remote/pair', { method: 'POST', body: JSON.stringify({ code }) }),
  endOwnRemoteSession: () => request<unknown>('/api/remote/session/end', { method: 'POST' })
};
