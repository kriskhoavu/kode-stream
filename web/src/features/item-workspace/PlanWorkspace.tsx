import { useEffect, useMemo, useRef } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { GitBranch, GitCompare, Info, RefreshCw, Ticket } from 'lucide-react';
import type { HarnessClient } from '../harness/harnessClient';
import { runExplorerSource } from '../harness/runExplorerSource';
import { ChangesTree } from '../harness/workbench/WorkbenchTrees';
import { useRunChanges } from '../harness/workbench/useRunWorkbenchData';
import type { Loaded } from '../harness/workbench/workbenchTypes';
import type { SessionChanges } from '../../lib/types';
import type { ItemStatus, WorkspaceConfig } from '../../lib/types';
import { labels } from '../../lib/vocabulary';
import { StatusBadge } from './ItemBadges';
import type { ExplorerLocation } from '../workstream-explorer/types';
import { WorkstreamExplorer } from '../../pages/WorkstreamExplorer';
import type { DetailViewMode, RightPanelTab } from './itemWorkspaceTypes';
import { useSlidingMarker } from '../../components/SlidingMarker';
import { OpenFileContext } from '../ai-session/openFile';
import type { OpenFile } from '../ai-session/openFile';
import './keyPage.css';

// PlanWorkspace is an item page's Plan tab: the explorer with its Plan, Explorer and Git views, and the Work Item
// panel with Info, the ticket and Quality. A plan and a task without one both open it, so they look the same.
export function PlanWorkspace({ workspace, location, onLocationChange, mode, onModeChange, treeRootPath, gitPanel, workItemTab, onWorkItemTabChange, ticketLabel = 'Jira', info, ticket, quality, footer, collapsed, onToggleCollapsed, agents }: {
	workspace: WorkspaceConfig;
	location?: ExplorerLocation;
	onLocationChange: (location?: ExplorerLocation) => void;
	mode: DetailViewMode;
	onModeChange: (mode: DetailViewMode) => void;
	/** The plan folder, the tree's root in the Plan view. */
	treeRootPath?: string;
	gitPanel: ReactNode;
	/** The Work Item panel. The Agents tab puts the agent list there instead. */
	workItemTab?: RightPanelTab;
	onWorkItemTabChange?: (tab: RightPanelTab) => void;
	ticketLabel?: string;
	info?: ReactNode;
	ticket?: ReactNode;
	quality?: ReactNode;
	/** Shown under every Work Item tab, such as an operation's error. */
	footer?: ReactNode;
	collapsed: boolean;
	onToggleCollapsed: () => void;
	/** The Agents tab: the chosen agent in the middle, kept mounted while a file is open, and the agent list in the side panel. */
	agents?: AgentsFrame;
}) {
	// A headless agent's run: Plan, Explorer and Git read its own copy, read only.
	const run = agents?.run;
	const changes = useRunChanges(run?.client, run?.runId, run?.version ?? '');
	// Once Headless has removed the run's worktree and branch, there is nothing of its own to read.
	const gone = changes.value?.availability === 'unavailable';
	const source = useMemo(() => (run && !gone ? runExplorerSource(run.client, run.runId, run.version) : undefined), [run?.client, run?.runId, run?.version, gone]);
	const sourceKey = source?.key ?? '';
	const shownSource = useRef(sourceKey);
	useEffect(() => {
		if (shownSource.current === sourceKey) return;
		shownSource.current = sourceKey;
		onLocationChange({ workspaceId: workspace.id, path: mode === 'plan' ? treeRootPath : undefined, mode: 'all' });
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [sourceKey]);
	// The Plan view shows the plan folder only. An agent without one leaves it empty, and Explorer shows the workspace.
	const noPlan = mode === 'plan' && !treeRootPath;
	const openRunPath = (path: string) => onLocationChange({ workspaceId: workspace.id, path, mode: 'all' });
	const viewGroup = useSlidingMarker();
	const view = (value: DetailViewMode, label: string) => <button type="button" className={mode === value ? 'active' : ''} aria-selected={mode === value} onClick={() => onModeChange(value)}>{label}</button>;
	// The explorer opens its first file on its own, so only a person's click in it hands the middle to the editor.
	const onExplorerClick = (event: MouseEvent<HTMLDivElement>) => {
		const target = event.target as HTMLElement;
		if (!agents || !target.closest('.explorer-tree-panel') || target.closest('[aria-label="Item detail view mode"]')) return;
		if (target.closest('button, [role="treeitem"], a')) agents.onExplorerNavigate();
	};
	// A file chip in an agent's conversation opens the file in the Explorer and the editor beside it.
	const openFile = useMemo<OpenFile>(() => ({
		root: workspace.path,
		open: (path) => {
			onModeChange('workspace');
			onLocationChange({ workspaceId: workspace.id, path, mode: 'all' });
			agents?.onExplorerNavigate();
		}
	}), [agents, onLocationChange, onModeChange, workspace.id, workspace.path]);
	return (
		<OpenFileContext.Provider value={openFile}>
		<div className="plan-workspace" onClickCapture={onExplorerClick}>
		<WorkstreamExplorer
			embedded
			showModeSelector={false}
			treeRootPath={mode === 'plan' ? treeRootPath : undefined}
			leftPanelContent={mode === 'git' ? (source ? <RunChanges changes={changes} active={location?.path} onOpen={openRunPath} /> : gitPanel) : noPlan ? <p className="explorer-empty plan-workspace-no-plan">{agents ? 'This agent has no plan.' : 'This item has no plan folder.'} Open Explorer to browse the workspace.</p> : undefined}
			source={source}
			sourceNotice={run && (source
				? <span title="The headless agent works in a copy of its own. Nothing here changes your checkout."><GitBranch size={13} aria-hidden="true" /> {run.branch} · read only</span>
				: gone && <span><GitBranch size={13} aria-hidden="true" /> {run.branch} is gone. This is your checkout.</span>)}
			preferDiff={Boolean(source) && mode === 'git'}
			agentArea={agents && { content: agents.center, active: agents.centerActive }}
			rightPanel={agents ? {
				title: agents.sideTitle,
				content: agents.side,
				collapsed,
				onToggle: onToggleCollapsed,
				className: 'metadata-panel side-panel item-agents-side',
				collapsedLabel: 'Expand agents',
				expandedLabel: 'Collapse agents'
			} : {
				title: <><Info size={16} /> Work Item</>,
				content: <WorkItemContent tab={workItemTab ?? 'info'} onTabChange={onWorkItemTabChange ?? (() => undefined)} ticketLabel={ticketLabel} info={info} ticket={ticket} quality={quality} footer={footer} />,
				collapsed,
				onToggle: onToggleCollapsed,
				className: 'metadata-panel side-panel',
				collapsedLabel: 'Expand item info',
				expandedLabel: 'Collapse item info'
			}}
			embeddedHeaderContent={
				<div {...viewGroup.group} className="segmented-control segmented-control-compact has-sliding-marker" role="tablist" aria-label="Item detail view mode">
					{viewGroup.marker}
					{view('plan', 'Plan')}
					{view('workspace', 'Explorer')}
					{view('git', 'Git')}
				</div>
			}
			workspaces={[workspace]}
			location={location}
			onLocationChange={onLocationChange}
		/>
		</div>
		</OpenFileContext.Provider>
	);
}

// AgentsFrame is what the Agents tab puts in the plan page's panels.
export type AgentsFrame = {
	center: ReactNode;
	centerActive: boolean;
	side: ReactNode;
	sideTitle: ReactNode;
	onExplorerNavigate: () => void;
	/** The chosen headless agent's run, whose own copy the panels read in place of the checkout. */
	run?: AgentRunSource;
};

export type AgentRunSource = { client: HarnessClient; runId: string; branch: string; version: string };

// RunChanges is the Git view of a headless agent's run: the files it changed in its own copy.
function RunChanges({ changes, active, onOpen }: { changes: Loaded<SessionChanges>; active?: string; onOpen: (path: string) => void }) {
	return (
		<div className="git-panel git-side-panel run-changes" role="tree" aria-label="Files the run changed">
			<ChangesTree changes={changes} files={changes.value?.files ?? []} active={active ? `file:${active}` : undefined} onOpen={(key) => onOpen(key.replace(/^file:/, ''))} />
		</div>
	);
}

// WorkItemContent is the Work Item panel's tabs and the chosen tab's content.
export function WorkItemContent({ tab, onTabChange, ticketLabel = 'Jira', info, ticket, quality, footer }: { tab: RightPanelTab; onTabChange: (tab: RightPanelTab) => void; ticketLabel?: string; info: ReactNode; ticket: ReactNode; quality: ReactNode; footer?: ReactNode }) {
	const tabs = useSlidingMarker();
	const button = (value: RightPanelTab, icon: ReactNode, label: string) => <button type="button" className={tab === value ? 'active' : ''} title={label} onClick={() => onTabChange(value)}>{icon} <span className="side-panel-tab-label">{label}</span></button>;
	return <>
		<div {...tabs.group} className="side-panel-tabs has-sliding-marker" role="tablist" aria-label="Item side panel">
			{tabs.marker}
			{button('info', <Info size={14} />, 'Info')}
			{button('jira', <Ticket size={14} />, ticketLabel)}
			{button('quality', <GitCompare size={14} />, 'Quality')}
		</div>
		{tab === 'info' && info}
		{tab === 'jira' && ticket}
		{tab === 'quality' && quality}
		{footer}
	</>;
}

// ItemFacts is the Info tab's list of what the item is and where it lives.
export function ItemFacts({ workspaceName, scope, identifier, branch, status, metadata, author, files }: { workspaceName?: string; scope?: string; identifier?: string; branch?: string; status?: ItemStatus; metadata: string; author: string; files: number }) {
	return (
		<dl>
			<dt>{labels.workspace}</dt><dd>{workspaceName}</dd>
			<dt>{labels.scope}</dt><dd>{scope}</dd>
			<dt>{labels.identifier}</dt><dd>{identifier}</dd>
			<dt>Branch</dt><dd>{branch}</dd>
			<dt>Status</dt><dd>{status && <StatusBadge status={status} />}</dd>
			<dt>Metadata</dt><dd>{metadata}</dd>
			<dt>Author</dt><dd>{author}</dd>
			<dt>Files</dt><dd>{files}</dd>
		</dl>
	);
}

// GitRefreshButton is the item page header's Git refresh. It turns amber while the checkout has local changes.
export function GitRefreshButton({ dirty, disabled, onRefresh }: { dirty?: boolean; disabled?: boolean; onRefresh: () => void }) {
	return (
		<button
			className={`icon-button workspace-git-status-button${dirty ? ' is-dirty' : ''}`}
			type="button"
			aria-label={dirty ? 'Refresh Git status, activity, and diff; local changes present' : 'Refresh Git status, activity, and diff'}
			title={dirty ? 'Local changes present. Refresh Git status, activity, and diff.' : 'Refresh Git status, activity, and diff'}
			disabled={disabled}
			onClick={onRefresh}
		>
			<RefreshCw size={18} />
		</button>
	);
}
