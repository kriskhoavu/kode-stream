import { useEffect, useState } from 'react';
import type { WorkspaceConfig } from '../../lib/types';
import { commonFolder } from '../harness/RunPlanPanel';
import { ItemGitPanel } from '../item-git/ItemGitPanel';
import { useItemGit } from '../item-git/useItemGit';
import { normalizePath } from '../item-workspace/itemPaths';
import type { DetailViewMode } from '../item-workspace/itemWorkspaceTypes';
import { PlanWorkspace } from '../item-workspace/PlanWorkspace';
import type { AgentsFrame } from '../item-workspace/PlanWorkspace';
import type { ExplorerLocation } from '../workstream-explorer/types';

// AgentSpaceFrame is Agent Space's Sessions view in the plan page's panels, as an item's Agents tab shows them: Plan,
// Explorer and Git on the left, the chosen agent in the middle and every agent on the right. The Plan view is the
// chosen agent's plan folder.
export function AgentSpaceFrame({ workspace, frame, planPath }: { workspace: WorkspaceConfig; frame: AgentsFrame; planPath?: string }) {
	const runPlanPath = useRunPlanFolder(frame);
	const root = frame.run ? runPlanPath : planPath;
	const [mode, setMode] = useState<DetailViewMode>('plan');
	const [location, setLocation] = useState<ExplorerLocation | undefined>({ workspaceId: workspace.id, path: root, mode: 'all' });
	const [collapsed, setCollapsed] = useState(false);
	const [gitProblem, setGitProblem] = useState('');
	const git = useItemGit({ workspaceId: workspace.id, activityPath: '', onChanged: () => undefined, onProblem: (problem) => setGitProblem('result' in problem ? problem.result.message ?? 'The Git action failed.' : problem.caught instanceof Error ? problem.caught.message : problem.fallback) });
	useEffect(() => {
		if (mode === 'plan') setLocation({ workspaceId: workspace.id, path: root, mode: 'all' });
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [root]);
	const changeMode = (next: DetailViewMode) => {
		setLocation((current) => ({ workspaceId: workspace.id, path: next === 'plan' ? root : current?.path, mode: 'all' }));
		setMode(next);
	};
	return (
		<PlanWorkspace
			workspace={workspace}
			location={location}
			onLocationChange={setLocation}
			mode={mode}
			onModeChange={changeMode}
			treeRootPath={root}
			gitPanel={<>
				<ItemGitPanel git={git} className="git-panel git-side-panel" activityOpenPreference="agentSpace.gitActivityOpen" branchPlaceholder="New Branch" onOpenPath={(change) => { const path = normalizePath(change.path); if (path) setLocation({ workspaceId: workspace.id, path, mode: 'all' }); }} unavailable={{ className: 'metadata-callout git-side-panel', hint: 'Refresh the workspace or scan the source to load Git information.' }} />
				{gitProblem && <div className="operation-error"><p className="error">{gitProblem}</p></div>}
			</>}
			collapsed={collapsed}
			onToggleCollapsed={() => setCollapsed((value) => !value)}
			agents={frame}
		/>
	);
}

// The plan folder a headless agent's run wrote, read from its own copy.
function useRunPlanFolder(frame: AgentsFrame): string | undefined {
	const run = frame.run;
	const [folder, setFolder] = useState<string>();
	useEffect(() => {
		setFolder(undefined);
		if (!run?.client.runPlan) return;
		const controller = new AbortController();
		run.client.runPlan(run.runId, controller.signal)
			.then((plan) => { if (!controller.signal.aborted) setFolder(commonFolder(plan.files.map((file) => file.path)).replace(/\/$/, '') || undefined); })
			.catch(() => undefined);
		return () => controller.abort();
	}, [run?.client, run?.runId, run?.version]);
	return folder;
}
