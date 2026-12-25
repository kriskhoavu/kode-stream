import { useEffect, useState } from 'react';
import type { RuntimeContext } from '../../lib/types';
import { readStringPreference, writePreference } from '../../shared/preferences/store';

const seenKey = 'remoteAccessSeenAt';
const seenEvent = 'kode-stream:remote-activity-seen';
export const openRemoteSettingsEvent = 'kode-stream:open-remote-settings';

// The owner has looked at Settings, Remote access. This browser keeps the time, and the notice goes.
export function markRemoteActivitySeen(at = new Date()) {
  writePreference(seenKey, at.toISOString());
  window.dispatchEvent(new Event(seenEvent));
}

// True when the server reports activity that is newer than the owner's last look.
export function remoteActivityUnseen(activityAt?: string): boolean {
  if (!activityAt) return false;
  const at = Date.parse(activityAt);
  if (Number.isNaN(at)) return false;
  const seen = Date.parse(readStringPreference(seenKey));
  return Number.isNaN(seen) || at > seen;
}

// The notice at the machine: an unknown device tried to connect, or a new browser paired, since the owner last opened
// Settings, Remote access. A remote session never gets it: the server sends it no activity.
export function useRemoteNotice(context: RuntimeContext): boolean {
  const activityAt = context.remote ? undefined : context.remoteAccess?.activityAt;
  const [unseen, setUnseen] = useState(() => remoteActivityUnseen(activityAt));
  useEffect(() => {
    const check = () => setUnseen(remoteActivityUnseen(activityAt));
    check();
    window.addEventListener(seenEvent, check);
    return () => window.removeEventListener(seenEvent, check);
  }, [activityAt]);
  return unseen;
}
