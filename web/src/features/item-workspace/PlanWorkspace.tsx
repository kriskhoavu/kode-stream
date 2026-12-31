import { useEffect, useMemo, useRef } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { Bot, GitBranch, GitCompare, Info, RefreshCw, Ticket } from 'lucide-react';
import type { HarnessClient } from '../harness/harnessClient';
import { runExplorerSource } from '../harness/runExplorerSource';
import type { ExplorerSource } from '../workstream-explorer/explorerSource';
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

// PlanWorkspace is an item page's panels: the explorer with its Plan, Explorer and Git views, and the Work Item panel
// with Info, the ticket, Quality and Agents. A plan and a task without one both open it, so they look the same. The
// Agents tab puts the chosen agent in the middle and the agent list in the panel, and the other tabs give the middle
// back to the file.
export function PlanWorkspace({ workspace, location, onLocationChange, mode: chosenMode, onModeChange, treeRootPath, gitPanel, workItemTab, onWorkItemTabChange, agentsTab, ticketLabel = 'Jira', info, ticket, quality, footer, collapsed, onToggleCollapsed, agents, planSource }: {
	workspace: WorkspaceConfig;
	location?: ExplorerLocation;
	onLocationChange: (location?: ExplorerLocation) => void;
	mode: DetailViewMode;
	onModeChange: (mode: DetailViewMode) => void;
	/** The plan folder, the tree's root in the Plan view. */
	treeRootPath?: string;
	gitPanel: ReactNode;
	/** The Work Item panel's chosen tab. Without `onWorkItemTabChange` and with `agents`, the panel is the agent list alone. */
	workItemTab?: RightPanelTab;
	onWorkItemTabChange?: (tab: RightPanelTab) => void;
	/** Adds the Agents tab to the Work Item panel, with how many agents work now. */
	agentsTab?: { live: number };
	ticketLabel?: string;
	info?: ReactNode;
	ticket?: ReactNode;
	quality?: ReactNode;
	/** Shown under every Work Item tab, such as an operation's error. */
	footer?: ReactNode;
	collapsed: boolean;
	onToggleCollapsed: () => void;
	/** The agents: the chosen agent in the middle, kept mounted while a file or another tab is open, and the agent list in the side panel. */
	agents?: AgentsFrame;
	/** A plan on another branch: the panels read its folder at its commit, read only, in place of the checkout. */
	planSource?: { source: ExplorerSource; branch: string };
}) {
	// The Work Item panel has tabs on an item page. Agent Space has the agent list alone.
	const tabbed = Boolean(onWorkItemTabChange) || !agents;
	const agentsShown = Boolean(agents) && (!tabbed || workItemTab === 'agents');
	// A headless agent's run: Plan, Explorer and Git read its own copy, read only.
	const run = agentsShown ? agents?.run : undefined;
	const changes = useRunChanges(run?.client, run?.runId, run?.version ?? '');
	// Once Headless has removed the run's worktree and branch, there is nothing of its own to read.
	const gone = changes.value?.availability === 'unavailable';
	const runSource = useMemo(() => (run && !gone ? runExplorerSource(run.client, run.runId, run.version) : undefined), [run?.client, run?.runId, run?.version, gone]);
	const source = runSource ?? planSource?.source;
	// A plan on another branch has its folder alone, so the panels stay on Plan while they read it.
	const planOnly = Boolean(planSource) && !runSource;
	const mode = planOnly ? 'plan' : chosenMode;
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
	const view = (value: DetailViewMode, label: string) => {
		const off = planOnly && value !== 'plan';
		return <button type="button" className={mode === value ? 'active' : ''} aria-selected={mode === value} disabled={off} title={off ? 'This plan is on another branch. Switch the checkout to it to browse the workspace.' : undefined} onClick={() => onModeChange(value)}>{label}</button>;
	};
	// The explorer opens its first file on its own, so only a person's click in it hands the middle to the editor. The
	// panel's own controls, its fold button and its resize handle, open no file and leave the agent in the middle.
	const onExplorerClick = (event: MouseEvent<HTMLDivElement>) => {
		const target = event.target as HTMLElement;
		if (!agents || !agentsShown || !target.closest('.explorer-tree-panel') || target.closest('[aria-label="Item detail view mode"], [data-panel-control]')) return;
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
	// Choosing Agents again brings the agent back to the middle after a file took it.
	const chooseTab = (tab: RightPanelTab) => {
		if (tab === 'agents') agents?.onShowAgent?.();
		onWorkItemTabChange?.(tab);
	};
	const shownTab = agentsShown ? 'agents' : workItemTab && workItemTab !== 'agents' ? workItemTab : 'info';
	const agentsPart = agents && agentsTab ? { live: agentsTab.live, content: agents.side } : undefined;
	return (
		<OpenFileContext.Provider value={openFile}>
		<div className="plan-workspace" onClickCapture={onExplorerClick}>
		<WorkstreamExplorer
			embedded
			showModeSelector={false}
			treeRootPath={mode === 'plan' ? treeRootPath : undefined}
			leftPanelContent={mode === 'git' ? (runSource ? <RunChanges changes={changes} active={location?.path} onOpen={openRunPath} /> : gitPanel) : noPlan ? <p className="explorer-empty plan-workspace-no-plan">{agentsShown ? 'This agent has no plan.' : 'This item has no plan folder.'} Open Explorer to browse the workspace.</p> : undefined}
			source={source}
			sourceNotice={run && runSource
				? <span title="The headless agent works in a copy of its own. Nothing here changes your checkout."><GitBranch size={13} aria-hidden="true" /> {run.branch} · read only</span>
				: planSource
					? <span title="This plan is on another branch. Switch the checkout to it to change the plan."><GitBranch size={13} aria-hidden="true" /> {planSource.branch} · read only</span>
					: run && gone && <span><GitBranch size={13} aria-hidden="true" /> {run.branch} is gone. This is your checkout.</span>}
			preferDiff={Boolean(runSource) && mode === 'git'}
			agentArea={agents && { content: agents.center, active: agentsShown && agents.centerActive }}
			rightPanel={agents && !tabbed ? {
				title: agents.sideTitle,
				content: agents.side,
				collapsed,
				onToggle: onToggleCollapsed,
				className: 'metadata-panel side-panel item-agents-side',
				collapsedLabel: 'Expand agents',
				expandedLabel: 'Collapse agents'
			} : {
				title: <><Info size={16} /> Work Item</>,
				content: <WorkItemContent tab={shownTab} onTabChange={chooseTab} ticketLabel={ticketLabel} info={info} ticket={ticket} quality={quality} agents={agentsPart} footer={footer} />,
				collapsedContent: <WorkItemRail tab={shownTab} ticketLabel={ticketLabel} agents={agentsPart?.live} onChoose={(tab) => { chooseTab(tab); onToggleCollapsed(); }} />,
				collapsed,
				onToggle: onToggleCollapsed,
				className: agentsShown ? 'metadata-panel side-panel item-agents-side' : 'metadata-panel side-panel',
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
	/** Gives the middle back to the agent. */
	onShowAgent?: () => void;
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

// The Work Item panel's tabs, in order. A panel leaves out a tab it has no content for.
const workItemTabs: { value: RightPanelTab; icon: typeof Info }[] = [{ value: 'info', icon: Info }, { value: 'jira', icon: Ticket }, { value: 'quality', icon: GitCompare }, { value: 'agents', icon: Bot }];

function workItemTabLabel(tab: RightPanelTab, ticketLabel: string): string {
	return tab === 'info' ? 'Info' : tab === 'jira' ? ticketLabel : tab === 'quality' ? 'Quality' : 'Agents';
}

// WorkItemContent is the Work Item panel's tabs and the chosen tab's content. `agents` adds the Agents tab: the agent
// list, with how many agents work now on the tab.
export function WorkItemContent({ tab, onTabChange, ticketLabel = 'Jira', info, ticket, quality, agents, footer }: { tab: RightPanelTab; onTabChange: (tab: RightPanelTab) => void; ticketLabel?: string; info: ReactNode; ticket?: ReactNode; quality?: ReactNode; agents?: { live: number; content: ReactNode }; footer?: ReactNode }) {
	const tabs = useSlidingMarker();
	const content: Record<RightPanelTab, ReactNode> = { info, jira: ticket, quality, agents: agents?.content };
	const shown = workItemTabs.filter((entry) => entry.value === 'info' || (entry.value === 'agents' ? Boolean(agents) : content[entry.value] !== undefined));
	return <>
		<div {...tabs.group} className="side-panel-tabs has-sliding-marker" role="tablist" aria-label="Item side panel">
			{tabs.marker}
			{shown.map(({ value, icon: Icon }) => {
				const label = workItemTabLabel(value, ticketLabel);
				return <button key={value} type="button" className={tab === value ? 'active' : ''} title={label} onClick={() => onTabChange(value)}>
					<Icon size={14} /> <span className="side-panel-tab-label">{label}</span>
					{value === 'agents' && Boolean(agents?.live) && ' '}
					{value === 'agents' && Boolean(agents?.live) && <span className="work-item-tab-count" aria-label={`${agents?.live} working`}>{agents?.live}</span>}
				</button>;
			})}
		</div>
		{content[tab]}
		{footer}
	</>;
}

// WorkItemRail is the Work Item panel while it is folded: one icon per tab, which opens the panel on that tab.
export function WorkItemRail({ tab, ticketLabel = 'Jira', agents, onChoose }: { tab: RightPanelTab; ticketLabel?: string; /** How many agents work now. Without it the rail has no Agents icon. */ agents?: number; onChoose: (tab: RightPanelTab) => void }) {
	return <div className="work-item-rail" role="group" aria-label="Work Item tabs">
		{workItemTabs.filter((entry) => entry.value !== 'agents' || agents !== undefined).map(({ value, icon: Icon }) => {
			const label = workItemTabLabel(value, ticketLabel);
			const working = value === 'agents' && agents ? `, ${agents} working` : '';
			return <button key={value} type="button" className={tab === value ? 'icon-button active' : 'icon-button'} aria-label={`Open ${label}${working}`} title={label} onClick={() => onChoose(value)}>
				<Icon size={16} />{working && <span className="work-item-rail-count" aria-hidden="true">{agents}</span>}
			</button>;
		})}
	</div>;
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
