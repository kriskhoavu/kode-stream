import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CanvasLocation, WorkbenchView } from '../app/router';
import { useCanvasState } from '../features/canvas/useCanvasState';
import { CanvasBoard } from '../features/canvas/CanvasBoard';
import { CanvasSessionsView } from '../features/canvas/CanvasSessionsView';
import { CrewView } from '../features/canvas/CrewView';
import { CanvasWorkbench } from '../features/canvas/CanvasWorkbench';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { BranchCheckoutPicker } from '../features/workstream/BranchCheckoutPicker';
import { useWorkspaceBranches } from '../features/workstream-explorer/useWorkspaceBranches';
import type { CanvasNode, CanvasSection, WorkspaceConfig } from '../lib/types';
import '../features/canvas/canvas.css';
import { ListChecks, Users, Workflow } from 'lucide-react';
import { ViewSwitcher } from '../components/ViewSwitcher';
import { readPreference, readStringPreference, writePreference } from '../shared/preferences/store';

export function CanvasPage({ workspace, location, onLocationChange, onOpenItem, onOpenOnCard, onOpenHarnessRun, onOpenWorkspaces }: { workspace?: WorkspaceConfig; location?: CanvasLocation; onLocationChange: (location: CanvasLocation) => void; onOpenItem?: (itemId: string) => void; onOpenOnCard?: (itemId: string, sessionId: string) => void; onOpenHarnessRun?: (runId: string) => void; onOpenWorkspaces?: () => void }) {
	const workspaceId = location?.workspaceId ?? workspace?.id;
	const canvas = useCanvasState(workspaceId);
	const branchState = useWorkspaceBranches(workspace ? [workspace] : []);
	const branches = workspace ? branchState.states[workspace.id] : undefined;
	const [selectedId, setSelectedId] = useState<string>();
	// The agent Crew opened, selected in Sessions once it is listed.
	const [focusSessionId, setFocusSessionId] = useState<string>();
	const [confirmation, setConfirmation] = useState<'reset' | 'remove'>();
	const [resetBusy, setResetBusy] = useState(false);
	const [aiSessionDialogOpen, setAISessionDialogOpen] = useState(false);
	const [sections, setSections] = useState<CanvasSection[]>([]);
	const [sectionsLoadedFor, setSectionsLoadedFor] = useState('');
	const [serviceGridColumns, setServiceGridColumns] = useState(1);
	const sectionLayoutID = canvas.projection?.layout.id;
	const defaultServiceGroups = useMemo(() => defaultServiceSections(canvas.projection?.nodes ?? []), [canvas.projection?.nodes]);

	useEffect(() => {
		if (!sectionLayoutID) { setSections([]); setSectionsLoadedFor(''); return; }
		if (sectionsLoadedFor === sectionLayoutID) return;
		try {
			const existing = readPreference<CanvasSection[]>(`canvas-sections:${sectionLayoutID}`, (value) => Array.isArray(value) ? value.filter((entry): entry is CanvasSection => Boolean(entry) && typeof entry === 'object') : undefined, []);
			const initializedKey = `canvas-service-sections-version:${sectionLayoutID}`;
			const defaultSectionVersion = '3';
			if (readStringPreference(initializedKey) !== defaultSectionVersion) {
				setSections([...defaultServiceGroups.sections, ...existing.filter((section) => !isDefaultSection(section))]);
			} else {
				setSections(existing);
			}
			writePreference(initializedKey, defaultSectionVersion);
		} catch { setSections([]); }
		setSectionsLoadedFor(sectionLayoutID);
	}, [canvas.moveNode, defaultServiceGroups, sectionLayoutID, sectionsLoadedFor]);
	useEffect(() => {
		if (!sectionLayoutID || sectionsLoadedFor !== sectionLayoutID) return;
		writePreference(`canvas-sections:${sectionLayoutID}`, sections);
	}, [sectionLayoutID, sections, sectionsLoadedFor]);

	useEffect(() => {
		if (workspaceId && location?.workspaceId !== workspaceId) {
			onLocationChange({ workspaceId, selectedNodeId: location?.selectedNodeId, view: location?.view });
		}
	}, [location?.selectedNodeId, location?.view, location?.workspaceId, onLocationChange, workspaceId]);

	// Consume a route node id once, so a later refresh or back navigation never reselects it.
	const consumedSelectionRef = useRef<string | undefined>(undefined);
	useEffect(() => {
		const target = location?.selectedNodeId;
		if (!target || !canvas.projection || consumedSelectionRef.current === target) return;
		consumedSelectionRef.current = target;
		if (canvas.projection.nodes.some((node) => node.id === target)) setSelectedId(target);
		onLocationChange({ ...location, view: location?.view ?? 'canvas', selectedNodeId: undefined });
	}, [canvas.projection, location, onLocationChange]);

	const title = useMemo(() => canvas.projection?.nodes.find((node) => node.kind === 'workspace')?.workspace?.name ?? workspace?.name ?? 'Canvas', [canvas.projection, workspace?.name]);
	const selectedNode = canvas.projection?.nodes.find((node) => node.id === selectedId);
	const workspaceNode = canvas.projection?.nodes.find((node) => node.kind === 'workspace');
	const view = location?.view ?? (location?.selectedNodeId ? 'canvas' : 'crew');
	const terminalLaunch = selectedNode?.plan?.actions['terminal.launch'] ?? workspaceNode?.workspace?.actions['terminal.launch'];
	const canOpenAISession = terminalLaunch?.state === 'available';
	const workbenchNode = selectedNode;
	const stalePlanCount = canvas.projection?.nodes.filter((node) => node.kind === 'plan' && node.state === 'stale').length ?? 0;
	const changeView = useCallback((nextView: WorkbenchView) => {
		setAISessionDialogOpen(false);
		setSelectedId(undefined);
		onLocationChange({ workspaceId, view: nextView === 'crew' ? undefined : nextView });
	}, [onLocationChange, workspaceId]);
	const openFromCrew = useCallback((sessionId: string) => {
		setFocusSessionId(sessionId);
		changeView('sessions');
	}, [changeView]);
	const openSession = (sessionId: string) => {
		canvas.setNodeCollapsed(`session:${sessionId}`, false);
		setSelectedId(`session:${sessionId}`);
		onLocationChange({ workspaceId, view: 'canvas' });
	};
	const arrangeGroupedSections = useCallback((grouping: 'status' | 'service' | 'service_status' | 'service_grid') => {
		if (!canvas.projection) return;
		const columns = grouping === 'service_grid' ? serviceGridColumns === 4 ? 1 : serviceGridColumns + 1 : 1;
		if (grouping === 'service_grid') setServiceGridColumns(columns);
		const arranged = defaultServiceSections(canvas.projection.nodes, grouping !== 'service', columns);
		setSections((current) => [...arranged.sections, ...current.filter((section) => !isDefaultSection(section))]);
		arranged.positions.forEach(({ id, position }) => canvas.moveNode(id, position));
	}, [canvas.moveNode, canvas.projection, serviceGridColumns]);
	const closeWorkbench = () => {
		const focusID = selectedId;
		setAISessionDialogOpen(false);
		setSelectedId(undefined);
		if (focusID) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-canvas-node-id="${focusID.replaceAll('"', '\\"')}"]`)?.focus());
	};
	// Escape belongs first to an open dialog, a text field or the terminal.
	useEffect(() => {
		if (!workbenchNode) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== 'Escape' || event.defaultPrevented || aiSessionDialogOpen) return;
			if (document.querySelector('[role="dialog"]')) return;
			const target = event.target instanceof Element ? event.target : null;
			if (target?.closest('input, textarea, select, [contenteditable="true"], .xterm')) return;
			event.preventDefault();
			closeWorkbench();
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	});
	const createSection = useCallback((nodeIds: string[]) => {
		const nodes = canvas.projection?.nodes.filter((node) => nodeIds.includes(node.id)) ?? [];
		if (nodes.length < 2) return;
		const title = window.prompt('Section name', 'New section')?.trim();
		if (!title) return;
		const left = Math.min(...nodes.map((node) => node.position.x)) - 28;
		const top = Math.min(...nodes.map((node) => node.position.y)) - 64;
		const right = Math.max(...nodes.map((node) => node.position.x + (node.session && !node.collapsed ? 660 : 245))) + 28;
		const bottom = Math.max(...nodes.map((node) => node.position.y + (node.session && !node.collapsed ? 500 : 116))) + 28;
		setSections((current) => [...current, { id: globalThis.crypto?.randomUUID?.() ?? `section-${Date.now()}`, title, position: { x: left, y: top }, width: right - left, height: bottom - top, nodeIds }]);
	}, [canvas.projection]);
	const onResetLayout = useCallback(() => setConfirmation('reset'), []);
	const confirmResetLayout = useCallback(async () => {
		setResetBusy(true);
		try {
			const next = await canvas.removeStalePlans();
			if (!next) { setConfirmation(undefined); return; }
			const groups = defaultServiceSections(next.nodes);
			canvas.resetPositions();
			setServiceGridColumns(1);
			setSections(groups.sections);
			groups.positions.forEach(({ id, position }) => canvas.moveNode(id, position));
			setSelectedId(undefined);
			setConfirmation(undefined);
		} finally {
			setResetBusy(false);
		}
	}, [canvas.removeStalePlans, canvas.resetPositions, canvas.moveNode]);
	const onRemoveNode = useCallback((node: CanvasNode) => { setSelectedId(node.id); setConfirmation('remove'); }, []);
	const onReloadPosition = useCallback((id: string) => void canvas.reloadPosition(id), [canvas.reloadPosition]);
	const onReapplyPosition = useCallback((id: string) => void canvas.reapplyPosition(id), [canvas.reapplyPosition]);
	const onMoveSection = useCallback((id: string, position: { x: number; y: number }, delta: { x: number; y: number }) => {
		const section = sections.find((candidate) => candidate.id === id);
		if (section) canvas.projection?.nodes.filter((node) => section.nodeIds.includes(node.id)).forEach((node) => canvas.moveNode(node.id, { x: node.position.x + delta.x, y: node.position.y + delta.y }));
		setSections((current) => current.map((candidate) => candidate.id === id ? { ...candidate, position } : id === 'workspace-group' && candidate.id.startsWith('service-') ? { ...candidate, position: { x: candidate.position.x + delta.x, y: candidate.position.y + delta.y } } : candidate));
	}, [canvas.moveNode, canvas.projection, sections]);
	const onRemoveSection = useCallback((id: string) => setSections((current) => current.filter((section) => section.id !== id)), []);
	const onOpenAISession = useCallback(() => setAISessionDialogOpen(true), []);
	const sessionBranch = workspaceNode?.workspace?.branch ?? canvas.projection?.layout.branchKey ?? branches?.current;
	const liveSessionCount = canvas.projection?.nodes.filter((node) => node.session?.record.live && (node.session.record.state === 'starting' || node.session.record.state === 'running')).length ?? 0;
	if (!workspaceId) return <section className="empty-state"><h1>Agent Space</h1><p>Select a workspace to arrange plans and terminal sessions.</p></section>;

	return (
		<section className="canvas-page" aria-label="Workspace Canvas">
			<header className="page-title workstream-title with-views canvas-page-header">
				<h1 className="sr-only">Agent Space</h1>
				<ViewSwitcher label="Agent Space view" options={[{ id: 'crew', label: 'Crew', icon: Users }, { id: 'sessions', label: 'Sessions', icon: ListChecks, suffix: liveSessionCount ? `(${liveSessionCount})` : undefined }, { id: 'canvas', label: 'Canvas', icon: Workflow }]} value={view} onChange={changeView} />
				{workspace && <BranchCheckoutPicker workspaceId={workspace.id} currentCheckoutBranch={branches?.current ?? canvas.projection?.layout.branchKey ?? workspace.baselineBranch} branches={branches?.branches ?? []} gitStatus={workspaceNode?.workspace?.git} ariaLabel="Select checkout branch" listboxLabel="Checkout branches" disabled={canvas.loading} onSwitched={async () => { setSelectedId(undefined); await canvas.reload(); }} />}
			</header>
			{canvas.loading && view === 'canvas' && <div className="canvas-state" role="status">Loading Canvas…</div>}
			{canvas.error && view === 'canvas' && <div className="canvas-state error" role="alert">{canvas.error}<button type="button" onClick={() => void canvas.reload()}>Retry</button></div>}
			{canvas.projection && <span className="sr-only" role="status" aria-live="polite">{canvas.saveStatus === 'saving' ? `Saving ${canvas.dirtyCount} Canvas change${canvas.dirtyCount === 1 ? '' : 's'}…` : canvas.saveStatus === 'saved' ? 'Saved' : ''}</span>}
			{canvas.projection && view === 'canvas' && <div className={`canvas-work-area${workbenchNode ? ' workbench-open' : ''}`}><CanvasBoard projection={canvas.projection} sections={sections} conflicts={canvas.conflicts} selectedId={selectedId} onSelect={setSelectedId} onMoveNode={canvas.moveNode} onResizeNode={canvas.resizeNode} onSetCollapsed={canvas.setNodeCollapsed} onArrange={arrangeGroupedSections} serviceGridColumns={serviceGridColumns} onSaveViewport={canvas.saveViewport} onReload={canvas.refresh} onReloadPosition={onReloadPosition} onReapplyPosition={onReapplyPosition} onReset={onResetLayout} onRemove={onRemoveNode} onCreateSection={createSection} onMoveSection={onMoveSection} onRemoveSection={onRemoveSection} onPinSession={(sessionId) => void canvas.placeSession(sessionId)} onOpenAISession={onOpenAISession} aiSessionDisabled={!canOpenAISession} /><CanvasWorkbench projection={canvas.projection} selectedNode={workbenchNode} aiSessionDialogOpen={aiSessionDialogOpen} onAISessionDialogOpenChange={setAISessionDialogOpen} onReload={canvas.refresh} onSelectNode={setSelectedId} onPlaceSession={canvas.placeSession} onOpenFullView={(node) => node.plan ? onOpenItem?.(node.plan.itemId) : node.workspace ? onOpenWorkspaces?.() : undefined} onOpenHarnessRun={onOpenHarnessRun} /></div>}
			{view === 'sessions' && sessionBranch && <CanvasSessionsView workspace={workspace} workspaceId={workspaceId} workspaceName={workspaceNode?.workspace?.name ?? title} checkoutBranch={sessionBranch} projection={canvas.projection ?? undefined} focusId={focusSessionId} onOpenOnBoard={openSession} onOpenOnCard={onOpenOnCard} onOpenHarnessRun={onOpenHarnessRun} onReload={canvas.refresh} />}
			{view === 'crew' && <div className="canvas-work-area canvas-crew-view"><CrewView workspaceId={workspaceId} checkoutBranch={sessionBranch} onOpenSession={openFromCrew} onOpenHarnessRun={onOpenHarnessRun} /></div>}
			{confirmation === 'reset' && <ConfirmDialog title="Reset Canvas layout?" message={`Restore the default groups and arrange current plans and terminal sessions. ${stalePlanCount ? `Remove ${stalePlanCount} stale plan placement${stalePlanCount === 1 ? '' : 's'} from this Canvas after checking the current checkout. ` : ''}Repository files and terminal processes are untouched.`} confirmLabel="Reset layout" busy={resetBusy} onCancel={() => setConfirmation(undefined)} onConfirm={() => { void confirmResetLayout(); }} />}
			{confirmation === 'remove' && selectedNode && <ConfirmDialog title="Remove node from Canvas?" message={`Remove ${selectedNode.kind} from this layout? The underlying ${selectedNode.kind} and any live terminal process continue unchanged.`} confirmLabel="Remove from Canvas" danger onCancel={() => setConfirmation(undefined)} onConfirm={() => { void canvas.removeNode(selectedNode.id); setSelectedId(undefined); setConfirmation(undefined); }} />}
		</section>
	);
}

function defaultServiceSections(nodes: CanvasNode[], orderByStatus = false, columns = 1) {
	const plans = nodes.filter((node) => node.plan);
	const groups = new Map<string, typeof plans>();
	for (const node of plans) {
		const service = node.plan?.service?.trim() || 'Other';
		groups.set(service, [...(groups.get(service) ?? []), node]);
	}
	const positions: Array<{ id: string; position: { x: number; y: number } }> = [];
	let nextServiceX = 140;
	const serviceSections = Array.from(groups.entries()).sort(([left], [right]) => left.localeCompare(right)).map(([service, group]) => {
		const ordered = [...group].sort((left, right) => orderByStatus ? statusRank(left.plan?.status) - statusRank(right.plan?.status) || (left.plan?.identifier ?? left.id).localeCompare(right.plan?.identifier ?? right.id) : (left.plan?.identifier ?? left.id).localeCompare(right.plan?.identifier ?? right.id));
		const groupColumns = Math.min(columns, Math.max(1, ordered.length));
		const serviceWidth = Math.max(301, groupColumns * 245 + (groupColumns - 1) * 28 + 56);
		const x = nextServiceX;
		nextServiceX += serviceWidth + 160;
		ordered.forEach((node, index) => positions.push({ id: node.id, position: { x: x + (index % groupColumns) * 273, y: 32 + Math.floor(index / groupColumns) * 190 } }));
		return { id: `service-${service.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')}`, title: formatServiceTitle(service), position: { x: x - 28, y: 0 }, width: serviceWidth, height: Math.max(200, Math.ceil(ordered.length / groupColumns) * 190 + 62), nodeIds: ordered.map((node) => node.id) };
	});
	const workspaceName = nodes.find((node) => node.kind === 'workspace')?.workspace?.name ?? 'Workspace';
	const maxServiceHeight = Math.max(200, ...serviceSections.map((section) => section.height));
	const sessionStartY = maxServiceHeight + 92;
	const sessions = nodes.filter((node) => node.kind === 'session');
	sessions.forEach((node, index) => positions.push({ id: node.id, position: { x: 140 + index * 700, y: sessionStartY } }));
	const sessionRight = sessions.reduce((right, node, index) => Math.max(right, 140 + index * 700 + (node.collapsed ? 245 : 660)), 0);
	const sessionBottom = sessions.reduce((bottom, node) => Math.max(bottom, sessionStartY + (node.collapsed ? 116 : 500)), 0);
	const serviceRight = serviceSections.reduce((right, section) => Math.max(right, section.position.x + section.width), 0);
	const workspaceSection: CanvasSection = { id: 'workspace-group', title: workspaceName, position: { x: 60, y: -82 }, width: Math.max(380, serviceRight - 12, sessionRight - 8), height: Math.max(maxServiceHeight + 126, sessionBottom + 122), nodeIds: nodes.filter((node) => node.kind !== 'workspace').map((node) => node.id) };
	return { sections: [workspaceSection, ...serviceSections], positions };
}

function formatServiceTitle(service: string) { return service.replaceAll(/[-_]+/g, ' ').replace(/\b\w/g, (character) => character.toUpperCase()); }
function isDefaultSection(section: CanvasSection) { return section.id === 'workspace-group' || section.id.startsWith('service-'); }
function statusRank(status?: string) { return ['unsorted', 'draft', 'in_progress', 'review', 'done'].indexOf(status ?? 'unsorted'); }
