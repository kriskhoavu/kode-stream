import type { SafeSessionRecord } from '../../lib/types';

/** How a session ended, in the place its terminal had. */
export function SessionLifecycle({ record, classPrefix }: { record: SafeSessionRecord; classPrefix: string }) {
	return <div className={`${classPrefix}-lifecycle`}>
		<strong>Terminal session {record.state}</strong>
		<span>Branch {record.requestedBranch}</span>
		{record.exitCode !== undefined && <span>Exit code {record.exitCode}</span>}
		{record.state === 'interrupted' && <p>The application restarted without this process. Reconnect is unavailable; launch a new session.</p>}
	</div>;
}
