import type { ReactNode } from 'react';
import { GitCompare, Info, RefreshCw, Ticket } from 'lucide-react';
import type { ItemStatus, WorkspaceConfig } from '../../lib/types';
import { labels } from '../../lib/vocabulary';
import { StatusBadge } from './ItemBadges';
import type { ExplorerLocation } from '../workstream-explorer/types';
import { WorkstreamExplorer } from '../../pages/WorkstreamExplorer';
import type { DetailViewMode, RightPanelTab } from './itemWorkspaceTypes';

// PlanWorkspace is an item page's Plan tab: the explorer with its Plan, Explorer and Git views, and the Work Item
// panel with Info, the ticket and Quality. A plan and a task without one both open it, so they look the same.
export function PlanWorkspace({ workspace, location, onLocationChange, mode, onModeChange, treeRootPath, gitPanel, workItemTab, onWorkItemTabChange, ticketLabel = 'Jira', info, ticket, quality, footer, collapsed, onToggleCollapsed }: {
	workspace: WorkspaceConfig;
	location?: ExplorerLocation;
	onLocationChange: (location?: ExplorerLocation) => void;
	mode: DetailViewMode;
	onModeChange: (mode: DetailViewMode) => void;
	/** The plan folder, the tree's root in the Plan view. */
	treeRootPath?: string;
	gitPanel: ReactNode;
	workItemTab: RightPanelTab;
	onWorkItemTabChange: (tab: RightPanelTab) => void;
	ticketLabel?: string;
	info: ReactNode;
	ticket: ReactNode;
	quality: ReactNode;
	/** Shown under every Work Item tab, such as an operation's error. */
	footer?: ReactNode;
	collapsed: boolean;
	onToggleCollapsed: () => void;
}) {
	const view = (value: DetailViewMode, label: string) => <button type="button" className={mode === value ? 'active' : ''} aria-selected={mode === value} onClick={() => onModeChange(value)}>{label}</button>;
	return (
		<WorkstreamExplorer
			embedded
			showModeSelector={false}
			treeRootPath={mode === 'plan' ? treeRootPath : undefined}
			leftPanelContent={mode === 'git' ? gitPanel : undefined}
			rightPanel={{
				title: <><Info size={16} /> Work Item</>,
				content: <WorkItemContent tab={workItemTab} onTabChange={onWorkItemTabChange} ticketLabel={ticketLabel} info={info} ticket={ticket} quality={quality} footer={footer} />,
				collapsed,
				onToggle: onToggleCollapsed,
				className: 'metadata-panel side-panel',
				collapsedLabel: 'Expand item info',
				expandedLabel: 'Collapse item info'
			}}
			embeddedHeaderContent={
				<div className="segmented-control segmented-control-compact" role="tablist" aria-label="Item detail view mode">
					{view('plan', 'Plan')}
					{view('workspace', 'Explorer')}
					{view('git', 'Git')}
				</div>
			}
			workspaces={[workspace]}
			location={location}
			onLocationChange={onLocationChange}
		/>
	);
}

// WorkItemContent is the Work Item panel's tabs and the chosen tab's content.
export function WorkItemContent({ tab, onTabChange, ticketLabel = 'Jira', info, ticket, quality, footer }: { tab: RightPanelTab; onTabChange: (tab: RightPanelTab) => void; ticketLabel?: string; info: ReactNode; ticket: ReactNode; quality: ReactNode; footer?: ReactNode }) {
	const button = (value: RightPanelTab, icon: ReactNode, label: string) => <button type="button" className={tab === value ? 'active' : ''} onClick={() => onTabChange(value)}>{icon} {label}</button>;
	return <>
		<div className="side-panel-tabs" role="tablist" aria-label="Item side panel">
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
