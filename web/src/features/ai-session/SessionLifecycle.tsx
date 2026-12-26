import type { SafeSessionRecord } from '../../lib/types';
import { chatIdOf, showSessionWindow } from './terminalSessions';

const chatEnds: Partial<Record<SafeSessionRecord['state'], string>> = { failed: 'The last answer of the chat failed', interrupted: 'The last answer of the chat was interrupted' };

/** How a session ended, in the place its terminal had. A chat between its turns goes on in its window. */
export function SessionLifecycle({ record, classPrefix }: { record: SafeSessionRecord; classPrefix: string }) {
	if (chatIdOf(record) !== undefined) return <div className={`${classPrefix}-lifecycle`}>
		<strong>{chatEnds[record.state] ?? 'The chat waits for your next message'}</strong>
		<span>Branch {record.requestedBranch}</span>
		<button type="button" className="secondary" onClick={() => showSessionWindow(record)}>Show the chat</button>
	</div>;
	return <div className={`${classPrefix}-lifecycle`}>
		<strong>Terminal session {record.state}</strong>
		<span>Branch {record.requestedBranch}</span>
		{record.exitCode !== undefined && <span>Exit code {record.exitCode}</span>}
		{record.state === 'interrupted' && <p>The application restarted without this process. Reconnect is unavailable; launch a new session.</p>}
	</div>;
}
