import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { FileText, GitCompare, Info, RefreshCw, Ticket } from 'lucide-react';
import type { GitChange, HarnessRun, HarnessRunPlan, HarnessTask, WorkspaceConfig } from '../../lib/types';
import { WorkstreamExplorer } from '../../pages/WorkstreamExplorer';
import type { ExplorerLocation } from '../workstream-explorer/types';
import { ItemGitPanel } from '../item-git/ItemGitPanel';
import { useItemGit } from '../item-git/useItemGit';
import { normalizePath } from './itemPaths';
import { MarkdownPreview } from '../content-viewer/renderers/MarkdownPreview';
import type { HarnessClient } from '../harness/harnessClient';
import { commonFolder, orderPlanFiles, planSourceLine } from '../harness/RunPlanPanel';
import { TicketTab } from '../harness/runTabs';
import { plainError } from '../harness/useHarness';
import { sourceLabels } from '../harness/vocabulary';

// RunPlan is the plan a key's harness run wrote: undefined while it loads or with no run, empty files before the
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

type Mode = 'plan' | 'workspace' | 'git';
type SideTab = 'info' | 'jira' | 'quality';

// TaskPlanView is the first tab of a key that has a ticket and no plan on the checkout: the plan page with an empty
// plan folder. Plan lists the plan its harness run wrote, read only, Explorer and Git are the checkout's, and the
// Work Item panel has the ticket.
export function TaskPlanView({ task, run, runPlan, fixture, workspace, onContentChanged }: { task: HarnessTask; run?: HarnessRun; runPlan: RunPlan; fixture: boolean; workspace?: WorkspaceConfig; onContentChanged?: () => void | Promise<void> }) {
	const { plan, error, reload } = runPlan;
	const files = useMemo(() => orderPlanFiles(plan?.files ?? []), [plan]);
	const folder = useMemo(() => commonFolder(files.map((file) => file.path)), [files]);
	const [chosen, setChosen] = useState<string>();
	const [mode, setMode] = useState<Mode>('plan');
	const [side, setSide] = useState<SideTab>('jira');
	const [rightCollapsed, setRightCollapsed] = useState(false);
	const [location, setLocation] = useState<ExplorerLocation | undefined>(workspace ? { workspaceId: workspace.id, mode: 'all' } : undefined);
	const [gitProblem, setGitProblem] = useState('');
	const git = useItemGit({ workspaceId: workspace?.id, activityPath: '', onChanged: () => onContentChanged?.(), onProblem: (problem) => setGitProblem('result' in problem ? problem.result.message ?? 'The Git action failed.' : problem.caught instanceof Error ? problem.caught.message : problem.fallback) });
	const workspaces = useMemo(() => workspace ? [workspace] : [], [workspace]);
	const file = files.find((candidate) => candidate.path === chosen) ?? files[0];
	const inner = (path: string) => path.slice(folder.length);
	const ticketLabel = task.source.kind === 'jira' ? 'Jira' : sourceLabels[task.source.kind];

	if (!workspace) return <p className="empty-state" role="alert">The workspace of this ticket is not registered here.</p>;

	const showMode = (next: Mode, path?: string) => {
		setLocation((current) => ({ workspaceId: workspace.id, path: path ?? current?.path, mode: current?.mode ?? 'all' }));
		setMode(next);
	};
	const openChange = (change: GitChange) => { const path = normalizePath(change.path); if (path) setLocation((current) => ({ workspaceId: workspace.id, path, mode: current?.mode ?? 'all' })); };

	const emptyFiles = !run
		? 'No plan yet. The harness writes it when the run starts.'
		: error || (!plan ? 'Reading the plan…' : plan.from === '' ? 'This run\'s copy and branch are gone. Once merged, the plan is on the board.' : 'The Planner has not written the plan yet.');

	const planFiles = <div className="task-plan-files-panel" aria-label="Plan files">
		<div className="task-plan-files-head">
			<span className="task-plan-folder" title={folder}>{folder ? folder.replace(/^plans\//, '') : 'Plan folder'}</span>
			{run && <button className="icon-button" type="button" aria-label="Read the plan again" title="Read the plan again" onClick={reload}><RefreshCw size={14} /></button>}
		</div>
		{files.length > 0
			? <ul className="task-plan-files">{files.map((candidate) => (
				<li key={candidate.path}>
					<button type="button" className={candidate.path === file?.path ? 'active' : ''} aria-current={candidate.path === file?.path ? 'true' : undefined} title={candidate.path} onClick={() => setChosen(candidate.path)}>
						<FileText size={14} aria-hidden="true" /><span>{inner(candidate.path)}</span>
					</button>
				</li>
			))}</ul>
			: <p className="task-plan-empty" role={error ? 'alert' : 'status'}>{emptyFiles}</p>}
	</div>;

	const planDocument = <div className="task-plan-document-panel">
		<div className="editor-file-strip">
			{file
				? <div className="task-plan-file-heading"><strong title={file.path}>{inner(file.path)}</strong><span>Read only · {plan ? planSourceLine(plan) : ''}</span></div>
				: <span className="file-tab-placeholder">No plan file</span>}
		</div>
		<div className="task-plan-document">
			{file
				? file.truncated
					? <p className="task-plan-empty">This file is too large to show here.</p>
					: /\.md$/i.test(file.path) ? <MarkdownPreview content={file.content} /> : <pre>{file.content}</pre>
				: <p className="task-plan-empty">{run ? 'No plan file to show. Explorer and Git show the checkout.' : 'Start an agent on the Agents tab. Explorer and Git show the checkout.'}</p>}
		</div>
	</div>;

	const gitPanel = <>
		<ItemGitPanel git={git} className="git-panel git-side-panel" activityOpenPreference="item.details.gitActivityOpen" branchPlaceholder="New Branch" onOpenPath={openChange} unavailable={{ className: 'metadata-callout git-side-panel', hint: 'Refresh the workspace or scan the source to load Git information.' }} />
		{gitProblem && <p className="error" role="alert">{gitProblem}</p>}
	</>;

	const tabButton = (value: SideTab, icon: ReactNode, label: string) => <button type="button" role="tab" aria-selected={side === value} className={side === value ? 'active' : ''} onClick={() => setSide(value)}>{icon} {label}</button>;
	const workItem = <>
		<div className="side-panel-tabs" role="tablist" aria-label="Item side panel">
			{tabButton('info', <Info size={14} />, 'Info')}
			{tabButton('jira', <Ticket size={14} />, ticketLabel)}
			{tabButton('quality', <GitCompare size={14} />, 'Quality')}
		</div>
		{side === 'info' && <dl>
			<dt>Workspace</dt><dd>{workspace.name}</dd>
			<dt>Key</dt><dd>{task.source.key}</dd>
			<dt>Harness</dt><dd>{task.state}</dd>
			{run && <><dt>Run branch</dt><dd>{run.prUrl && run.remoteBranch ? run.remoteBranch : run.branch}</dd></>}
			<dt>Plan</dt><dd>{files.length > 0 ? `${files.length} ${files.length === 1 ? 'file' : 'files'}, not merged yet` : 'Not written yet'}</dd>
		</dl>}
		{side === 'jira' && <div className="task-plan-ticket"><TicketTab task={task} fixture={fixture} /></div>}
		{side === 'quality' && <div className="metadata-callout"><strong>No plan to check</strong><span>Quality runs the tests a plan names. It opens once the plan is on the checkout.</span></div>}
	</>;

	return (
		<WorkstreamExplorer
			embedded
			showModeSelector={false}
			leftPanelContent={mode === 'plan' ? planFiles : mode === 'git' ? gitPanel : undefined}
			mainContent={mode === 'plan' ? planDocument : undefined}
			rightPanel={{ title: <><Info size={16} /> Work Item</>, content: workItem, collapsed: rightCollapsed, onToggle: () => setRightCollapsed((value) => !value), className: 'metadata-panel side-panel task-plan-side', collapsedLabel: 'Expand item info', expandedLabel: 'Collapse item info' }}
			embeddedHeaderContent={
				<div className="segmented-control segmented-control-compact" role="tablist" aria-label="Item detail view mode">
					<button type="button" className={mode === 'plan' ? 'active' : ''} aria-selected={mode === 'plan'} onClick={() => showMode('plan')}>Plan</button>
					<button type="button" className={mode === 'workspace' ? 'active' : ''} aria-selected={mode === 'workspace'} onClick={() => showMode('workspace')}>Explorer</button>
					<button type="button" className={mode === 'git' ? 'active' : ''} aria-selected={mode === 'git'} onClick={() => showMode('git')}>Git</button>
				</div>
			}
			workspaces={workspaces}
			location={location}
			onLocationChange={setLocation}
		/>
	);
}
