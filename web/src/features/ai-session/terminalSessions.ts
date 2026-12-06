import type { EmbeddedAISessionResult, SafeSessionRecord } from '../../lib/types';
import { api } from '../../shared/api';

export const embeddedSessionStartedEvent = 'kode-stream:embedded-session-started';
export const embeddedSessionAttachEvent = 'kode-stream:embedded-session-attach';
export const embeddedSessionEndedEvent = 'kode-stream:embedded-session-ended';

export function openEmbeddedSession(result: EmbeddedAISessionResult) {
	window.dispatchEvent(new CustomEvent<EmbeddedAISessionResult>(embeddedSessionStartedEvent, { detail: result }));
}

export function notifyEmbeddedSessionEnded(sessionId: string) {
	window.dispatchEvent(new CustomEvent<{ sessionId: string }>(embeddedSessionEndedEvent, { detail: { sessionId } }));
}

// The result carries a fresh grant, so the dock connects on its own after the caller's terminal unmounts.
export function attachEmbeddedSession(result: EmbeddedAISessionResult) {
	window.dispatchEvent(new CustomEvent<EmbeddedAISessionResult>(embeddedSessionAttachEvent, { detail: result }));
}

// handOffToDock moves a live session to the terminal dock with a fresh grant, so it keeps a viewer after the view that
// showed it closes. Kode Stream cancels an embedded process shortly after its last viewer leaves.
export async function handOffToDock(record: SafeSessionRecord): Promise<void> {
	const [session, grant] = await Promise.all([api.embeddedAISession(record.id), api.embeddedAISessionGrant(record.id)]);
	attachEmbeddedSession({ session, grant, record });
}
