import { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useItemGit } from '../item-git/useItemGit';
import type { ItemView } from '../../app/router';
import type { WorkspaceConfig } from '../../lib/types';
import { cardWork, hasActiveRun } from '../workstream/harnessJoin';
import { useBoardHarness } from '../workstream/useBoardHarness';
import { ItemAgentsView, headlessStart } from './ItemAgentsView';
import { KeyBranchPicker } from './KeyBranchPicker';
import { KeyHeader, KeyPath, KeyTabs } from './KeyTabs';
import { TaskPlanView, useRunPlan } from './TaskPlanView';

// The item page of a key that has a ticket and no plan on the checkout. Its first tab has the plan page's panels: the
// plan its harness run wrote, read only, the checkout's Explorer and Git, and the ticket. It is named Plan once that plan has files, Task before.
export function TicketKeyView({ taskId, view, workspaces, onViewChange, onBack, onContentChanged }: { taskId: string; view?: ItemView; workspaces: WorkspaceConfig[]; onViewChange?: (view: ItemView) => void; onBack: () => void; onContentChanged?: () => void | Promise<void> }) {
	const harness = useBoardHarness();
	const task = harness.state.tasks[taskId];
	const work = useMemo(() => (task ? cardWork(task, harness.state, true) : undefined), [task, harness.state]);
	const runPlan = useRunPlan(harness.client, work?.run);
	const workspace = workspaces.find((candidate) => candidate.id === task?.workspaceId);
	const [gitProblem, setGitProblem] = useState('');
	const git = useItemGit({ workspaceId: workspace?.id, activityPath: '', onChanged: () => onContentChanged?.(), onProblem: (problem) => setGitProblem('result' in problem ? problem.result.message ?? 'The Git action failed.' : problem.caught instanceof Error ? problem.caught.message : problem.fallback) });
	if (!harness.state.loaded) return <section className="empty-state" role="status">Loading the ticket…</section>;
	if (!task || !work) return <section className="empty-state" role="alert"><p>The harness no longer holds this ticket.</p><button type="button" className="secondary" onClick={onBack}>Back to the board</button></section>;
	const tab: ItemView = view ?? (work.run || hasActiveRun(task, work.run) ? 'agents' : 'plan');
	const tabs = <KeyTabs value={tab} planLabel={runPlan.plan?.files.length ? 'Plan' : 'Task'} agents={hasActiveRun(task, work.run) ? 1 : 0} onChange={(next) => onViewChange?.(next)} />;
	const path = <KeyPath branch={<KeyBranchPicker workspace={workspaces.find((workspace) => workspace.id === task.workspaceId)} onSwitched={onContentChanged} />} run={work.run} />;
	if (tab === 'agents') return <ItemAgentsView title={task.title} path={path} tabs={tabs} itemId={taskId} workspaceId={task.workspaceId} workspaceName={workspace?.name} branch={workspace?.baselineBranch ?? ''} planKey={task.source.key} work={work} harness={harness} headless={headlessStart(harness, work)} interactiveDisabledReason="An interactive agent starts from a plan. The harness writes this ticket's plan when its run starts." onReloadAgents={() => harness.refresh()} onBack={onBack} />;
	return (
		<section className="workspace-page" aria-label={`${task.source.key}, task`}>
			<KeyHeader title={task.title} path={path} tabs={tabs} onBack={onBack} actions={workspace && <button
				className={`icon-button workspace-git-status-button${git.status?.dirty ? ' is-dirty' : ''}`}
				type="button"
				aria-label={git.status?.dirty ? 'Refresh Git status and activity; local changes present' : 'Refresh Git status and activity'}
				title={git.status?.dirty ? 'Local changes present. Refresh Git status and activity.' : 'Refresh Git status and activity'}
				disabled={git.statusLoading}
				onClick={() => { setGitProblem(''); void Promise.all([git.loadStatus(), git.loadActivity()]); }}
			><RefreshCw size={18} /></button>} />
			<TaskPlanView task={task} run={work.run} runPlan={runPlan} fixture={Boolean(harness.client.fixture)} workspace={workspace} git={git} gitProblem={gitProblem} />
		</section>
	);
}
