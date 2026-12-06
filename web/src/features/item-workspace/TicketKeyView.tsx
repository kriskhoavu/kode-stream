import { useMemo } from 'react';
import type { ItemView } from '../../app/router';
import type { WorkspaceConfig } from '../../lib/types';
import { TicketTab } from '../harness/runTabs';
import { cardWork, hasActiveRun } from '../workstream/harnessJoin';
import { useBoardHarness } from '../workstream/useBoardHarness';
import { ItemRunView } from './ItemRunView';
import { KeyBranchPicker } from './KeyBranchPicker';
import { KeyHeader, KeyPath, KeyTabs } from './KeyTabs';
import { RunNotStarted } from './RunNotStarted';

// The item page of a key that has a ticket and no plan: the Plan tab shows the ticket, the Run tab the run.
export function TicketKeyView({ taskId, view, workspaces, onViewChange, onBack, onContentChanged }: { taskId: string; view?: ItemView; workspaces: WorkspaceConfig[]; onViewChange?: (view: ItemView) => void; onBack: () => void; onContentChanged?: () => void | Promise<void> }) {
	const harness = useBoardHarness();
	const task = harness.state.tasks[taskId];
	const work = useMemo(() => (task ? cardWork(task, harness.state, true) : undefined), [task, harness.state]);
	if (!harness.state.loaded) return <section className="empty-state" role="status">Loading the ticket…</section>;
	if (!task || !work) return <section className="empty-state" role="alert"><p>The harness no longer holds this ticket.</p><button type="button" className="secondary" onClick={onBack}>Back to the board</button></section>;
	const tab: ItemView = view ?? (work.run || hasActiveRun(task, work.run) ? 'run' : 'plan');
	const tabs = <KeyTabs value={tab} run onChange={(next) => onViewChange?.(next)} />;
	const path = <KeyPath branch={<KeyBranchPicker workspace={workspaces.find((workspace) => workspace.id === task.workspaceId)} onSwitched={onContentChanged} />} task={task} run={work.run} />;
	if (tab === 'run' && work.run) return <ItemRunView title={task.title} path={path} tabs={tabs} work={{ ...work, run: work.run }} harness={harness} onBack={onBack} />;
	return (
		<section className="workspace-page hx" aria-label={`${task.source.key}, ${tab === 'run' ? 'run' : 'ticket'}`}>
			<KeyHeader title={task.title} path={path} tabs={tabs} onBack={onBack} />
			{tab === 'run'
				? <RunNotStarted work={work} harness={harness} />
				: <div className="ticket-plan">
					<TicketTab task={task} fixture={Boolean(harness.client.fixture)} />
					<p className="ticket-plan-note">No plan yet. The harness writes it when the run starts.</p>
				</div>}
		</section>
	);
}
