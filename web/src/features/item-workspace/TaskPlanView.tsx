import { useEffect, useMemo, useState } from 'react';
import type { GitChange, HarnessRun, HarnessRunPlan, HarnessTask, ItemDetail, ItemStatus, WorkspaceConfig } from '../../lib/types';
import type { ItemView } from '../../app/router';
import type { ExplorerLocation } from '../workstream-explorer/types';
import type { HarnessClient } from '../harness/harnessClient';
import { commonFolder } from '../harness/RunPlanPanel';
import { TicketTab } from '../harness/runTabs';
import { plainError } from '../harness/useHarness';
import { sourceLabels } from '../harness/vocabulary';
import { ItemGitPanel } from '../item-git/ItemGitPanel';
import type { ItemGit } from '../item-git/useItemGit';
import { JiraItemPanel } from '../jira/JiraItemPanel';
import { syntheticItemPrefix } from '../workstream/harnessJoin';
import { ItemQualityPanel } from './ItemQualityPanel';
import { normalizePath } from './itemPaths';
import type { DetailViewMode, RightPanelTab } from './itemWorkspaceTypes';
import { ItemFacts, PlanWorkspace } from './PlanWorkspace';
import type { AgentsFrame } from './PlanWorkspace';
import { useItemQuality } from './useItemQuality';
// RunPlan is the plan a key's headless run wrote: undefined while it loads or with no run, empty files before the
// Planner writes it.
export type RunPlan = { plan?: HarnessRunPlan; error: string; reload: () => void };

// useRunPlan reads the plan folder of a key's latest run, again whenever the run moves.
export function useRunPlan(client: HarnessClient, run?: HarnessRun): RunPlan {
	const [plan, setPlan] = useState<HarnessRunPlan | undefined>();
	const [error, setError] = useState('');
	const [reloads, setReloads] = useState(0);
	const version = run ? `${run.id}:${run.revision}:${run.state}:${reloads}` : '';
	useEffect(() => {
		setPlan(undefined);
		setError('');
		if (!run || !client.runPlan) return;
		const controller = new AbortController();
		client.runPlan(run.id, controller.signal)
			.then((result) => { if (!controller.signal.aborted) setPlan(result); })
			.catch((caught) => { if (!controller.signal.aborted) setError(plainError(caught, 'The plan could not be read.')); });
		return () => controller.abort();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [client, version]);
	return { plan, error, reload: () => setReloads((value) => value + 1) };
}

const statusByState: Partial<Record<HarnessTask['state'], ItemStatus>> = { running: 'in_progress', blocked: 'review', done: 'done' };

// taskItem stands for the plan a task does not have yet, so the plan page's panels read it as an empty plan.
function taskItem(task: HarnessTask, workspace: WorkspaceConfig, branch: string, folder: string): ItemDetail {
	return { id: `${syntheticItemPrefix}${task.id}`, workspaceId: workspace.id, workspaceName: workspace.name, branch, scope: '', identifier: task.source.key, title: task.title, status: statusByState[task.state] ?? 'draft', tags: [], metadataSource: '', itemPath: folder, documents: [], metadata: {}, counts: { files: 0 } };
}

// TaskPlanView is the panels of a key that has a ticket and no plan on the checkout: the plan page with an empty
// plan folder. Its Plan view is rooted where the run wrote the plan, or where the plan will go. `view` says whether
// the Work Item panel shows the agents.
export function TaskPlanView({ task, runPlan, fixture, workspace, branch, git, gitProblem, agents, view, onViewChange, liveAgents = 0 }: { task: HarnessTask; runPlan: RunPlan; fixture: boolean; workspace: WorkspaceConfig; branch: string; git: ItemGit; gitProblem?: string; agents?: AgentsFrame; view: ItemView; onViewChange: (view: ItemView) => void; liveAgents?: number }) {
	const folder = useMemo(() => commonFolder((runPlan.plan?.files ?? []).map((file) => file.path)).replace(/\/$/, '') || `plans/${task.source.key}`, [runPlan.plan, task.source.key]);
	const item = useMemo(() => taskItem(task, workspace, branch, folder), [task, workspace, branch, folder]);
	const workspaces = useMemo(() => [workspace], [workspace]);
	const quality = useItemQuality({ plan: item, workspaceConfig: workspace, workspaces });
	const [mode, setMode] = useState<DetailViewMode>('plan');
	const [workItemTab, setWorkItemTab] = useState<RightPanelTab>('jira');
	const [collapsed, setCollapsed] = useState(false);
	const [location, setLocation] = useState<ExplorerLocation | undefined>({ workspaceId: workspace.id, path: folder, mode: 'all' });
	const changeMode = (next: DetailViewMode) => {
		setLocation((current) => ({ workspaceId: workspace.id, path: next === 'plan' ? folder : current?.path, mode: current?.mode ?? 'all' }));
		setMode(next);
	};
	const openChange = (change: GitChange) => { const path = normalizePath(change.path); if (path) setLocation((current) => ({ workspaceId: workspace.id, path, mode: current?.mode ?? 'all' })); };
	const jira = task.source.kind === 'jira' && !fixture;
	return (
		<PlanWorkspace
			workspace={workspace}
			location={location}
			onLocationChange={setLocation}
			mode={mode}
			onModeChange={changeMode}
			treeRootPath={folder}
			gitPanel={<ItemGitPanel git={git} className="git-panel git-side-panel" activityOpenPreference="item.details.gitActivityOpen" branchPlaceholder="New Branch" onOpenPath={openChange} unavailable={{ className: 'metadata-callout git-side-panel', hint: 'Refresh the workspace or scan the source to load Git information.' }} />}
			workItemTab={view === 'agents' ? 'agents' : workItemTab}
			onWorkItemTabChange={(next) => {
				if (next === 'agents') return onViewChange('agents');
				setWorkItemTab(next);
				if (view === 'agents') onViewChange('plan');
			}}
			agentsTab={{ live: liveAgents }}
			ticketLabel={task.source.kind === 'jira' ? 'Jira' : sourceLabels[task.source.kind]}
			info={<>
				<div className="metadata-callout">
					<strong>No plan yet</strong>
					<span>{runPlan.plan?.files.length ? `Headless wrote the plan on its own branch, in ${folder}. It shows here once merged, and Agents shows it now.` : 'Headless writes the plan when its run starts. The Plan view shows it once it is on the checkout.'}</span>
				</div>
				<ItemFacts workspaceName={workspace.name} identifier={task.source.key} branch={branch} status={item.status} metadata="No plan yet" author={task.source.assignee || 'Unknown'} files={0} />
			</>}
			ticket={jira ? <JiraItemPanel workspaceId={task.workspaceId} issueKey={task.source.key} /> : <TicketTab task={task} fixture={fixture} />}
			quality={<ItemQualityPanel quality={quality} plan={item} workspaceConfig={workspace} />}
			footer={gitProblem ? <div className="operation-error"><p className="error">{gitProblem}</p></div> : undefined}
			collapsed={collapsed}
			onToggleCollapsed={() => setCollapsed((value) => !value)}
			agents={agents}
		/>
	);
}
