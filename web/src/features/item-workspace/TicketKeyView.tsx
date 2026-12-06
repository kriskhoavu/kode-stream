import { useMemo } from 'react';
import type { ItemView } from '../../app/router';
import type { WorkspaceConfig } from '../../lib/types';
import { TicketTab } from '../harness/runTabs';
import { cardWork, hasActiveRun } from '../workstream/harnessJoin';
import { useBoardHarness } from '../workstream/useBoardHarness';
import { ItemAgentsView, headlessStart } from './ItemAgentsView';
import { KeyBranchPicker } from './KeyBranchPicker';
import { KeyHeader, KeyPath, KeyTabs } from './KeyTabs';

// The item page of a key that has a ticket and no plan: the Task tab shows the ticket, the Agents tab its harness run.
export function TicketKeyView({ taskId, view, workspaces, onViewChange, onBack, onContentChanged }: { taskId: string; view?: ItemView; workspaces: WorkspaceConfig[]; onViewChange?: (view: ItemView) => void; onBack: () => void; onContentChanged?: () => void | Promise<void> }) {
	const harness = useBoardHarness();
	const task = harness.state.tasks[taskId];
	const work = useMemo(() => (task ? cardWork(task, harness.state, true) : undefined), [task, harness.state]);
	if (!harness.state.loaded) return <section className="empty-state" role="status">Loading the ticket…</section>;
	if (!task || !work) return <section className="empty-state" role="alert"><p>The harness no longer holds this ticket.</p><button type="button" className="secondary" onClick={onBack}>Back to the board</button></section>;
	const tab: ItemView = view ?? (work.run || hasActiveRun(task, work.run) ? 'agents' : 'plan');
	const tabs = <KeyTabs value={tab} planLabel="Task" agents={hasActiveRun(task, work.run) ? 1 : 0} onChange={(next) => onViewChange?.(next)} />;
	const path = <KeyPath branch={<KeyBranchPicker workspace={workspaces.find((workspace) => workspace.id === task.workspaceId)} onSwitched={onContentChanged} />} run={work.run} />;
	const workspace = workspaces.find((candidate) => candidate.id === task.workspaceId);
	if (tab === 'agents') return <ItemAgentsView title={task.title} path={path} tabs={tabs} itemId={taskId} workspaceId={task.workspaceId} workspaceName={workspace?.name} branch={workspace?.baselineBranch ?? ''} planKey={task.source.key} work={work} harness={harness} headless={headlessStart(harness, work)} interactiveDisabledReason="An interactive agent starts from a plan. The harness writes this ticket's plan when its run starts." onReloadAgents={() => harness.refresh()} onBack={onBack} />;
	return (
		<section className="workspace-page hx" aria-label={`${task.source.key}, task`}>
			<KeyHeader title={task.title} path={path} tabs={tabs} onBack={onBack} />
			<div className="ticket-plan">
				<TicketTab task={task} fixture={Boolean(harness.client.fixture)} wide aside={<p className="ticket-plan-note">{work.run ? 'The harness wrote this task\'s plan on its own branch. The Agents tab shows it in the run\'s workbench.' : 'No plan yet. The harness writes it when the run starts.'}</p>} />
			</div>
		</section>
	);
}
