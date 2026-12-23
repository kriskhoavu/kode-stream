import { useMemo, useState } from 'react';
import { useItemGit } from '../item-git/useItemGit';
import type { ItemView } from '../../app/router';
import type { WorkspaceConfig } from '../../lib/types';
import { cardWork, hasActiveRun } from '../workstream/harnessJoin';
import { useBoardHarness } from '../workstream/useBoardHarness';
import { ItemAgentsView, headlessStart, startableTask } from './ItemAgentsView';
import { RunWithHarnessDialog } from '../workstream/RunWithHarnessDialog';
import { KeyBranchPicker } from './KeyBranchPicker';
import { KeyHeader, KeyPath, KeyTabs } from './KeyTabs';
import { GitRefreshButton } from './PlanWorkspace';
import type { AgentsFrame } from './PlanWorkspace';
import { TaskPlanView, useRunPlan } from './TaskPlanView';

// The item page of a key that has a ticket and no plan on the checkout. Its first tab is the plan page with an empty
// plan folder: the checkout's Plan, Explorer and Git views, and the ticket in the Work Item panel. Its first tab is
// named Task.
export function TicketKeyView({ taskId, view, workspaces, onViewChange, onOpenChat, onBack, onContentChanged }: { taskId: string; view?: ItemView; workspaces: WorkspaceConfig[]; onViewChange?: (view: ItemView) => void; onOpenChat?: (chatId: string) => void; onBack: () => void; onContentChanged?: () => void | Promise<void> }) {
	const harness = useBoardHarness();
	const task = harness.state.tasks[taskId];
	const work = useMemo(() => (task ? cardWork(task, harness.state, true) : undefined), [task, harness.state]);
	const runPlan = useRunPlan(harness.client, work?.run);
	const workspace = workspaces.find((candidate) => candidate.id === task?.workspaceId);
	const [gitProblem, setGitProblem] = useState('');
	const [runDialogOpen, setRunDialogOpen] = useState(false);
	const git = useItemGit({ workspaceId: workspace?.id, activityPath: '', onChanged: () => onContentChanged?.(), onProblem: (problem) => setGitProblem('result' in problem ? problem.result.message ?? 'The Git action failed.' : problem.caught instanceof Error ? problem.caught.message : problem.fallback) });
	if (!harness.state.loaded) return <section className="empty-state" role="status">Loading the ticket…</section>;
	if (!task || !work) return <section className="empty-state" role="alert"><p>Headless no longer holds this ticket.</p><button type="button" className="secondary" onClick={onBack}>Back to the board</button></section>;
	const tab: ItemView = view ?? (work.run || hasActiveRun(task, work.run) ? 'agents' : 'plan');
	const tabs = <KeyTabs value={tab} planLabel="Task" agents={hasActiveRun(task, work.run) ? 1 : 0} onChange={(next) => onViewChange?.(next)} />;
	const path = <KeyPath branch={<KeyBranchPicker workspace={workspaces.find((workspace) => workspace.id === task.workspaceId)} onSwitched={onContentChanged} />} run={work.run} />;
	const gitRefresh = workspace && <GitRefreshButton dirty={git.status?.dirty} disabled={git.statusLoading} onRefresh={() => { setGitProblem(''); void Promise.all([git.loadStatus(), git.loadActivity()]); }} />;
	const taskPlan = (agents?: AgentsFrame) => workspace
		? <TaskPlanView task={task} runPlan={runPlan} fixture={Boolean(harness.client.fixture)} workspace={workspace} branch={git.status?.branch || workspace.baselineBranch} git={git} gitProblem={gitProblem} agents={agents} />
		: <p className="empty-state" role="alert">The workspace of this ticket is not registered here.</p>;
	const queued = startableTask(work);
	const runDialog = runDialogOpen && queued && <RunWithHarnessDialog task={queued} workspace={workspace} harness={harness} onClose={() => setRunDialogOpen(false)} onStarted={() => { setRunDialogOpen(false); void harness.refresh(); }} />;
	if (tab === 'agents') return <>{runDialog}<ItemAgentsView title={task.title} path={path} tabs={tabs} actions={gitRefresh} frame={workspace ? taskPlan : undefined} itemId={taskId} workspaceId={task.workspaceId} workspaceName={workspace?.name} branch={workspace?.baselineBranch ?? ''} planKey={task.source.key} work={work} harness={harness} headless={headlessStart(harness, work, { onRunWithHarness: () => setRunDialogOpen(true) })} interactiveDisabledReason="An interactive agent starts from a plan. Headless writes this ticket's plan when its run starts." onOpenChat={onOpenChat} onReloadAgents={() => harness.refresh()} onBack={onBack} /></>;
	return (
		<section className="workspace-page" aria-label={`${task.source.key}, task`}>
			<KeyHeader title={task.title} path={path} tabs={tabs} onBack={onBack} actions={gitRefresh} />
			{taskPlan()}
		</section>
	);
}
