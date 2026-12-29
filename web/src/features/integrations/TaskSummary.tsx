import { useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useToast } from '../../components/Toasts';
import type { HarnessClient } from '../harness/harnessClient';
import { plainError } from '../harness/useHarness';
import { plural, sourceLabels } from '../harness/vocabulary';
import type { ActiveSource, SystemId } from './integrationsDraft';
import { lookFact } from './lastLook';
import { MoreMenu } from './MoreMenu';

/** The first line of the tab: every source that is on, with its last look, and the one action on the Task Queue of the workspace. */
export function TaskSummary({ sources, now, workspaceId, workspaceName, client, onGoTo, onCleared }: {
	sources: ActiveSource[];
	now: number;
	workspaceId: string;
	workspaceName: string;
	client: HarnessClient;
	onGoTo: (system: SystemId) => void;
	onCleared: () => void;
}) {
	const [confirming, setConfirming] = useState(false);
	const [clearing, setClearing] = useState(false);
	const [error, setError] = useState('');
	const toast = useToast();

	const clear = async () => {
		setConfirming(false);
		setClearing(true);
		setError('');
		try {
			const { removed } = await client.clearQueue(workspaceId);
			toast(removed === 0 ? { title: 'The Task Queue had nothing to clear.' } : { tone: 'success', title: `Cleared ${plural(removed, 'task')} from the Task Queue.`, description: 'The Finder adds back what it still finds.' });
			onCleared();
		} catch (caught) {
			setError(plainError(caught, 'The Task Queue could not be cleared.'));
		} finally {
			setClearing(false);
		}
	};

	return (
		<div className="ig-summary">
			<div className="ig-summary-sources" role="status">
				<strong>Tasks come from</strong>
				{sources.length === 0 && <span className="ig-muted">nowhere yet. Connect a system, or turn on a local folder.</span>}
				{sources.map(({ system, source }, index) => (
					<button key={`${system}-${index}`} type="button" className="ig-chip" onClick={() => onGoTo(system)}>
						<span className="ig-dot" data-failed={source.lastError ? true : undefined} aria-hidden="true" />
						{sourceLabels[source.kind]}{source.kind === 'local' && source.name ? ` ${source.name}` : ''}{' '}
						<small>{lookFact(source, now)}</small>
					</button>
				))}
			</div>
			<MoreMenu label="More for the Task Queue" actions={[{ label: clearing ? 'Clearing…' : 'Clear the Task Queue', danger: true, disabled: clearing, onSelect: () => setConfirming(true) }]} />
			{error && <p className="ig-alert" role="alert">{error}</p>}
			{confirming && (
				<ConfirmDialog
					title={`Clear the Task Queue for ${workspaceName}?`}
					message="Every task that has not started yet is deleted from the Task Queue, including stale and dismissed ones. Work that is running, waiting on you or done stays. The Finder adds back whatever its search still returns on its next look."
					confirmLabel="Clear the Task Queue"
					onCancel={() => setConfirming(false)}
					onConfirm={() => void clear()}
				/>
			)}
		</div>
	);
}
