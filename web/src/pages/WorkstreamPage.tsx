import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { BookmarkPlus, RotateCw, Search, SlidersHorizontal, Trash2 } from 'lucide-react';
import { FacetMenu, SelectedFilters } from '../components/FacetMenu';
import { api, statusLabels, statusOrder } from '../shared/api';
import type { Chat, ItemStatus, ItemSummary, WorkspaceConfig } from '../lib/types';
import { sourcesShownIn } from '../lib/sources';
import { emptyFilters, filterPlans, sourceFacetOptions, sourceLabel } from '../features/workstream/filtering';
import type { FacetOption, FilterKey, Filters } from '../features/workstream/filtering';
import { applyItemStatus, isDropStatus, isItemDraggable } from '../features/workstream/dragAndDrop';
import { BranchCheckoutPicker } from '../features/workstream/BranchCheckoutPicker';
import { notifyReliabilityChanged } from '../features/reliability/hooks';
import { type AgentFocus } from '../features/workstream/AgentsPanel';
import { plainError } from '../features/harness/useHarness';
import { useItemSessions } from '../features/workstream/useItemSessions';
import { useBoardHarness } from '../features/workstream/useBoardHarness';
import { boardCards, cardKey, isSyntheticItem, movableByHand, queueOrder, tasksForWorkspace, workedBy, workedByLabels } from '../features/workstream/harnessJoin';
import { PlanListView } from '../features/workstream/PlanListView';
import { ViewSwitcher } from '../components/ViewSwitcher';
import { NeedsYouStrip } from '../features/workstream/NeedsYouStrip';
import { RunWithHarnessDialog } from '../features/workstream/RunWithHarnessDialog';
import { QueueView } from '../features/workstream/QueueView';
import { useTaskActions } from '../features/workstream/useTaskActions';
import { RunDrawer } from '../features/harness/RunDrawer';
import { canStartTask, startPending } from '../features/harness/harnessState';
import type { HarnessRunTab as HarnessRunTabId } from '../app/router';
import type { HarnessSourceKind, HarnessTask } from '../lib/types';
import { sourceLabels } from '../features/harness/vocabulary';
import { NewWorkItemDialog } from '../features/workstream/NewWorkItemDialog';
import { ConfigureWorkspaceDialog, type ConfigureSection } from '../features/workstream/ConfigureWorkspaceDialog';
import { useSavedFilters } from '../features/workstream/useSavedFilters';
import { useBoardDrag } from '../features/workstream/useBoardDrag';
import '../features/harness/harness.css';
import '../features/workstream/harnessCards.css';
import { type NewWorkItemDraft } from '../features/workstream/newWorkItem';
import { useBoardView } from '../features/workstream/useBoardView';
import { useWorkstreamCheckout } from '../features/workstream/useWorkstreamCheckout';
import { useWorkspaceGitInfo } from '../features/workstream/useWorkspaceGitInfo';
import { boardLayouts, columnLabels, taskStartColumn } from '../features/workstream/boardPreferences';
import { unique } from '../features/workstream/workstreamUtils';
import { BoardMotion } from '../features/workstream/BoardMotion';
import { WorkstreamColumn } from '../features/workstream/WorkstreamColumn';
import { PlanCard } from '../features/workstream/PlanCard';
import { chatTitle } from '../features/chat/chatDisplay';
import { PlanPreviewDrawer } from '../features/workstream/plan-drawer/PlanPreviewDrawer';

export function WorkstreamPage({ workspace, refreshKey, visibleStatuses = statusOrder, focusedItemId, focusedSessionId, onOpenPlan, onOpenHarnessRun, onWorkspacesChanged, onOpenWorkspaces, onOpenReview, chats, onOpenChat }: {
  workspace?: WorkspaceConfig;
  refreshKey: number;
  visibleStatuses?: ItemStatus[];
  focusedItemId?: string;
  focusedSessionId?: string;
  onOpenPlan: (itemId: string, view?: 'agents') => void;
  onOpenHarnessRun?: (runId: string) => void;
  onWorkspacesChanged: () => void | Promise<void>;
  onOpenWorkspaces?: () => void;
  onOpenReview?: () => void;
  /** The person's chats, which mark the cards of the tasks they created. */
  chats?: Chat[];
  onOpenChat?: (chatId: string) => void;
}) {
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [query, setQuery] = useState('');
  const checkout = useWorkstreamCheckout(workspace, refreshKey);
  const { items, setItems, loading, error, setError, selectedBranch, branchContext, track } = checkout;
  const [scanState, setScanState] = useState('');
  // A Refresh runs one forced checkout; the drawer counts Refreshes to reload in place.
  const [refreshing, setRefreshing] = useState(false);
  const [boardRefreshes, setBoardRefreshes] = useState(0);
  const [openFacet, setOpenFacet] = useState<FilterKey | ''>('');
  const { savedFilters, saveFilterOpen, setSaveFilterOpen, saveFilterName, setSaveFilterName, saveCurrentFilter, applySavedFilter, deleteSavedFilter } = useSavedFilters({ workspaceId: workspace?.id, filters, query, setFilters, setQuery });
  const [drawerPlanId, setDrawerPlanId] = useState('');
  const [drawerAgent, setDrawerAgent] = useState<AgentFocus>();
  const [newItemSeed, setNewItemSeed] = useState<Partial<NewWorkItemDraft>>();
  const [pendingItemIds, setPendingItemIds] = useState<Set<string>>(() => new Set());
  const [createdItemId, setCreatedItemId] = useState('');
  const { gitStatus: workspaceGitStatus, currentBranch: workspaceBranchCurrent, branches: workspaceBranchList } = useWorkspaceGitInfo(workspace?.id);
  const { byItem: itemAgents, reload: reloadItemAgents } = useItemSessions(workspace?.id, selectedBranch);
  const harness = useBoardHarness();
  const chatOfTask = useMemo(() => new Map((chats ?? []).flatMap((chat) => (chat.tasks ?? []).map((task) => [task.id, chat] as const))), [chats]);
  const harnessOn = Boolean(harness.state.loaded && harness.state.status?.enabled);
  const { layout: shownLayout, setLayout, planScope, setPlanScope } = useBoardView();
  // With Headless off, the board holds plans only.
  const cards = useMemo(() => boardCards(items, harnessOn ? harness.state : { ...harness.state, loaded: false }, workspace?.id), [items, harnessOn, harness.state, workspace?.id]);
  const cardById = useMemo(() => new Map(cards.map((card) => [card.item.id, card])), [cards]);
  // A run commits its plan on its own branch when a person approves it, and pushes the branch when it hands off. The
  // board reads the plans again when a run of this workspace changes its stage, so its card turns into a plan at once.
  const runTide = useMemo(() => harnessOn && workspace ? Object.values(harness.state.runs)
    .filter((run) => run.workspaceId === workspace.id)
    .map((run) => `${run.id}:${run.state}:${run.currentStage?.kind ?? ''}`)
    .sort().join('|') : '', [harnessOn, harness.state.runs, workspace]);
  const seenTide = useRef({ workspaceId: workspace?.id, tide: runTide });
  useEffect(() => {
    const seen = seenTide.current;
    seenTide.current = { workspaceId: workspace?.id, tide: runTide };
    // The first tide of a workspace comes with its first read of the plans.
    if (seen.workspaceId !== workspace?.id || !seen.tide || seen.tide === runTide) return;
    void checkout.loadCheckout(false, { silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runTide, workspace?.id]);
  const boardItems = useMemo(() => cards.map((card) => card.item), [cards]);
  const workOf = useCallback((id: string) => cardById.get(id)?.work, [cardById]);
  const keyOf = useCallback((id: string) => { const card = cardById.get(id); return card ? cardKey(card) : id; }, [cardById]);
  const chatMark = (taskId?: string) => {
    const chat = taskId ? chatOfTask.get(taskId) : undefined;
    return chat && onOpenChat ? { chatTitle: chatTitle(chat), onOpenChat: () => onOpenChat(chat.id) } : undefined;
  };
  const movable = useCallback((id: string) => { const card = cardById.get(id); return Boolean(card && movableByHand(card)); }, [cardById]);
  const workedByOf = useCallback((item: ItemSummary) => workedBy(cardById.get(item.id)?.work), [cardById]);
  const boardTasks = useMemo(() => tasksForWorkspace(harness.state, workspace?.id), [harness.state, workspace?.id]);
  const finishedTasks = useMemo(() => tasksForWorkspace(harness.state, workspace?.id, { finished: true }), [harness.state, workspace?.id]);
  const taskActions = useTaskActions(harness);
  const startableTask = useCallback((id: string) => {
    const card = cardById.get(id);
    const work = card?.work;
    return work && card.item.status === 'unsorted' && canStartTask(work.task) && !startPending(work.task) && !taskActions.pendingIds.has(work.task.id) ? work.task : undefined;
  }, [cardById, taskActions.pendingIds]);
  const [taskDrawer, setTaskDrawer] = useState<{ taskId: string; tab: HarnessRunTabId } | undefined>();
  const [runDialogItemId, setRunDialogItemId] = useState('');
  const runDialogItem = runDialogItemId ? boardItems.find((item) => item.id === runDialogItemId) : undefined;
  const openTask = useCallback((task: HarnessTask) => {
    const itemId = cards.find((card) => card.work?.task.id === task.id)?.item.id;
    if (itemId && !isSyntheticItem({ id: itemId })) {
      setDrawerPlanId(itemId);
      setDrawerAgent(undefined);
      return;
    }
    setTaskDrawer({ taskId: task.id, tab: task.runId ? 'plan' : 'ticket' });
  }, [cards]);
  const [configureSection, setConfigureSection] = useState<ConfigureSection | undefined>();
  const appliedFocusRef = useRef('');
  const text = query;

  useEffect(() => {
    if (!focusedItemId || loading) return;
    const focusKey = `${workspace?.id ?? ''}:${focusedItemId}:${focusedSessionId ?? ''}:${selectedBranch}`;
    if (appliedFocusRef.current === focusKey) return;
    const item = items.find((candidate) => candidate.id === focusedItemId);
    if (!item) {
      // A task without a plan has a card of its own, once the harness is read.
      const card = cardById.get(focusedItemId);
      if (!card?.work) return;
      appliedFocusRef.current = focusKey;
      setQuery(card.item.identifier);
      openTask(card.work.task);
      return;
    }
    appliedFocusRef.current = focusKey;
    if (item.sourceMode === 'snapshot') setPlanScope('all');
    setQuery(item.identifier || item.title);
    setDrawerPlanId(item.id);
    setDrawerAgent(focusedSessionId ? { kind: 'session', id: focusedSessionId } : undefined);
  }, [cardById, focusedItemId, focusedSessionId, items, loading, openTask, selectedBranch, workspace?.id]);

  useEffect(() => {
    if (!createdItemId) return;
    const card = Array.from(document.querySelectorAll<HTMLElement>('[data-item-id]'))
      .find((candidate) => candidate.dataset.itemId === createdItemId);
    card?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    const timer = window.setTimeout(() => setCreatedItemId(''), 2600);
    return () => window.clearTimeout(timer);
  }, [createdItemId]);

  const sourceOptions = useMemo(() => sourceFacetOptions(items, workspace), [items, workspace]);
  // Plans on other branches show only when the board is set to all branches. A task is on no branch, so the card of
  // a key with a task always shows, and a run that wrote the key's plan on its own branch keeps its card.
  const checkoutItems = useMemo(() => boardItems.filter((item) => item.sourceMode !== 'snapshot' || Boolean(workOf(item.id))), [boardItems, workOf]);
  const scopedItems = planScope === 'all' ? boardItems : checkoutItems;
  const filteredPlans = useMemo(() => filterPlans(scopedItems, filters, text, workspace, workedByOf), [scopedItems, filters, text, workspace, workedByOf]);
  const shownTaskIds = useMemo(() => new Set(filteredPlans.map((item) => workOf(item.id)?.task.id).filter(Boolean)), [filteredPlans, workOf]);
  const shownPlansWithoutTask = useMemo(() => filteredPlans.filter((item) => !workOf(item.id)), [filteredPlans, workOf]);
  const services = useMemo(() => unique(items.map((plan) => plan.scope || 'Unknown')), [items]);
  const currentBranch = branchContext?.currentCheckoutBranch || workspaceGitStatus?.branch || workspaceBranchCurrent || workspace?.baselineBranch || 'No branch';
  const branchOptions = useMemo(() => unique([
    ...workspaceBranchList,
    currentBranch,
    workspace?.baselineBranch ?? '',
    selectedBranch
  ].filter((branch) => branch && branch !== 'No branch')), [currentBranch, selectedBranch, workspace?.baselineBranch, workspaceBranchList]);
  const authors = useMemo(() => unique(items.map((plan) => plan.author || plan.owner || 'Unknown')), [items]);
  const facetConfig: { key: FilterKey; title: string; options: FacetOption[] }[] = [
    { key: 'sources', title: 'Source', options: sourceOptions },
    { key: 'scopes', title: 'Service', options: services.map((scope) => ({ value: scope, label: scope })) },
    { key: 'statuses', title: 'Status', options: statusOrder.map((item) => ({ value: item, label: statusLabels[item] })) },
    { key: 'authors', title: 'Authors', options: authors.map((author) => ({ value: author, label: author })) },
    ...(harnessOn ? [{ key: 'workedBy' as const, title: 'Worked by', options: (['harness', 'hand'] as const).map((value) => ({ value, label: workedByLabels[value] })) }] : [])
  ];
  const activeFilterCount = filters.sources.length
    + filters.scopes.length
    + filters.statuses.length
    + filters.authors.length
    + filters.workedBy.length
    + (text ? 1 : 0);
  const displayedStatuses = useMemo(() => {
    const visible = new Set(visibleStatuses);
    const statuses = statusOrder.filter((status) => visible.has(status));
    return statuses.length > 0 ? statuses : statusOrder;
  }, [visibleStatuses]);
  const boardStyle = useMemo(() => ({
    gridTemplateColumns: displayedStatuses
      // A narrow configure column follows To do.
      .flatMap((status) => status === 'unsorted' ? ['minmax(200px, 1fr)', '44px'] : ['minmax(200px, 1fr)'])
      .join(' ')
  }) as CSSProperties, [displayedStatuses]);
  const grouped = useMemo(() => {
    const map = new Map<ItemStatus, ItemSummary[]>();
    displayedStatuses.forEach((item) => map.set(item, []));
    filteredPlans.forEach((plan) => map.get(plan.status)?.push(plan));
    return map;
  }, [displayedStatuses, filteredPlans]);
  // Which card is where and in which state: the board moves its cards only when this changes.
  const boardSignature = useMemo(() => filteredPlans.map((plan) => {
    const work = workOf(plan.id);
    return [keyOf(plan.id), plan.status, isSyntheticItem(plan) ? 'task' : 'plan', work?.status ?? '', work?.run?.currentStage?.kind ?? ''].join(':');
  }).join('|'), [filteredPlans, keyOf, workOf]);
  const preferredSourceForConfiguration = useMemo(() => {
    if (!workspace) return '';
    const unsortedSources = new Set(
      items
        .filter((item) => item.status === 'unsorted')
        .map((item) => sourceLabel(item, workspace))
        .filter(Boolean)
    );
    const firstWorkspaceUnsortedSource = sourcesShownIn(workspace, 'workstream').find((source) => unsortedSources.has(source));
    if (firstWorkspaceUnsortedSource) return firstWorkspaceUnsortedSource;
    return Array.from(unsortedSources)[0] ?? sourcesShownIn(workspace, 'workstream')[0] ?? '';
  }, [items, workspace]);
  const drag = useBoardDrag({
    canDragPlan: (itemId) => { const item = items.find((candidate) => candidate.id === itemId); return Boolean(item && movable(itemId) && isItemDraggable(item) && !pendingItemIds.has(itemId)); },
    startableTask,
    onStartTask: (task) => taskActions.start(task),
    onMovePlan: (itemId, status) => void moveItem(itemId, status)
  });
  const activeItemId = drag.activeItemId;
  const activeItem = activeItemId ? boardItems.find((item) => item.id === activeItemId) : undefined;

  const scan = async () => {
    if (!workspace || refreshing) return;
		const { controller, active, finish } = checkout.begin(true);
    setRefreshing(true);
		const workspaceID = workspace.id;
    const pollScouts = harnessOn ? harness.client.pollScouts : undefined;
    setScanState(pollScouts ? 'Checking sources' : 'Refreshing');
    try {
      const [result, polled] = await Promise.all([
        api.loadWorkstreamCheckout(workspace.id, { force: true }, controller.signal),
        pollScouts ? pollScouts(workspaceID).then(async (answer) => { await harness.refresh(); return sourceCheckSummary(answer.sources ?? []); }, (caught: unknown) => { const message = plainError(caught, 'the check failed'); return message.includes('has no headless sources') ? '' : `Sources: ${message}`; }) : Promise.resolve('')
      ]);
			if (controller.signal.aborted || !active()) return;
      notifyReliabilityChanged();
      setScanState(polled || `${result.itemCount} items indexed`);
      checkout.apply(result);
      setBoardRefreshes((count) => count + 1);
      void onWorkspacesChanged();
    } catch (err) {
		if (!controller.signal.aborted && active()) setScanState(err instanceof Error ? err.message : 'Refresh failed');
	} finally {
		finish();
		setRefreshing(false);
    }
  };

  const reloadPlans = async (options?: { silent?: boolean }) => {
    if (!workspace) return;
    await checkout.loadCheckout(false, options);
  };

  // A silent refresh keeps the columns from blanking out.
  const showCreatedItem = (item: ItemSummary) => {
    checkout.rememberCreated(item);
    setCreatedItemId(item.id);
    setNewItemSeed(undefined);
    void Promise.resolve(onWorkspacesChanged()).then(() => reloadPlans({ silent: true }));
  };

  const moveItem = async (itemId: string, status: ItemStatus) => {
    const item = items.find((candidate) => candidate.id === itemId);
    if (!item || !movable(itemId) || !isItemDraggable(item) || !isDropStatus(status) || item.status === status || pendingItemIds.has(itemId)) return;

    const previousStatus = item.status;
		const workspaceID = workspace?.id;
		const active = track(workspaceID);
    setError('');
    setItems((current) => applyItemStatus(current, itemId, status));
    setPendingItemIds((current) => new Set(current).add(itemId));
    try {
		const result = await api.updateStatus(itemId, { status, expectedRevision: item.metadataRevision });
			if (!active()) return;
      setItems((current) => current.map((candidate) => candidate.id === itemId ? { ...candidate, ...result.item } : candidate));
      notifyReliabilityChanged();
      await onWorkspacesChanged();
    } catch (err) {
			if (!active()) return;
      setItems((current) => current.map((candidate) => (
        candidate.id === itemId && candidate.status === status ? { ...candidate, status: previousStatus } : candidate
      )));
      setError(err instanceof Error ? err.message : 'Status update failed');
    } finally {
			if (!active()) return;
      setPendingItemIds((current) => {
        const next = new Set(current);
        next.delete(itemId);
        return next;
      });
    }
  };

  const openSourcesConfiguration = () => {
    if (!workspace || sourcesShownIn(workspace, 'workstream').length === 0) {
      onOpenWorkspaces?.();
      return;
    }
    setConfigureSection('sources');
  };

  const toggleFilter = (key: FilterKey, value: string) => {
    setFilters((current) => {
      const values = current[key];
      return {
        ...current,
        [key]: values.includes(value) ? values.filter((item) => item !== value) : [...values, value]
      };
    });
  };

  if (!workspace && !loading) {
    return (
      <section className="empty-state">
        <h1>Workstream</h1>
        <p>Register a local Git workspace to create a workstream view.</p>
      </section>
    );
  }

  return (
    <section className="workstream-page">
      <div className="page-title workstream-title with-views">
        <h1 className="sr-only">Workstream</h1>
        <span />
        {workspace && (
          <div className="workspace-context" aria-label="Workspace context">
            <BranchCheckoutPicker workspaceId={workspace.id} currentCheckoutBranch={currentBranch} branches={branchOptions} gitStatus={workspaceGitStatus} ariaLabel="Select checkout branch" listboxLabel="Checkout branches" onSwitched={async () => { await checkout.loadCheckout(true); await onWorkspacesChanged(); }} planScope={{ value: planScope, counts: { checkout: checkoutItems.length, all: boardItems.length }, onChange: setPlanScope }} />
            {onOpenReview && <button className="secondary" type="button" onClick={onOpenReview}>Review branch</button>}
          </div>
        )}
        </div>
      <div className="board-toolbar">
        <label className="filter-input plan-search">
          <Search size={15} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search items..." />
        </label>
        <div className="board-toolbar-actions">
          <button className="secondary board-refresh" onClick={scan} disabled={refreshing} aria-busy={refreshing}>
            <RotateCw size={16} aria-hidden="true" /> {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          <button className="primary" onClick={() => setNewItemSeed({})}>
            + New Work Item
          </button>
        </div>
        <span className="scan-state" role="status">{scanState}</span>
        {(refreshing || loading) && <span className="board-progress" role="progressbar" aria-label={refreshing ? 'Refreshing the board' : 'Loading the board'} />}
      </div>
      <div className="workstream-filter-row">
      <div className="facet-bar">
        {facetConfig.map((facet) => (
          <FacetMenu
            key={facet.key}
            title={facet.title}
            options={facet.options}
            selected={filters[facet.key]}
            open={openFacet === facet.key}
            onOpen={() => setOpenFacet(openFacet === facet.key ? '' : facet.key)}
            onClose={() => setOpenFacet('')}
            onToggle={(value) => toggleFilter(facet.key, value)}
            onClear={() => setFilters((current) => ({ ...current, [facet.key]: [] }))}
          />
        ))}
      </div>
      <div className="saved-filter-bar">
        <ViewSwitcher label="Board view" options={boardLayouts} value={shownLayout} onChange={setLayout} iconOnly />
        <button className="secondary" type="button" onClick={() => setSaveFilterOpen((open) => !open)}><BookmarkPlus size={15} /> Save view</button>
        {saveFilterOpen && (
          <div className="save-filter-form">
            <input value={saveFilterName} onChange={(event) => setSaveFilterName(event.target.value)} placeholder="View name" />
            <button className="primary" type="button" disabled={!saveFilterName.trim()} onClick={() => void saveCurrentFilter()}>Save</button>
          </div>
        )}
        {savedFilters.map((saved) => (
          <span className="saved-filter" key={saved.id}>
            <button type="button" onClick={() => applySavedFilter(saved)}>{saved.name}</button>
            <button type="button" onClick={() => void deleteSavedFilter(saved.id)} aria-label={`Delete ${saved.name}`} title={`Delete ${saved.name}`}><Trash2 size={12} /></button>
          </span>
        ))}
      </div>
      </div>
      <SelectedFilters facets={facetConfig} filters={filters} onRemove={toggleFilter} />
      <div className="filter-summary">
        <span>{filteredPlans.length} of {scopedItems.length} items</span>
        {activeFilterCount > 0 && <span>{activeFilterCount} active filters</span>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {harnessOn && <NeedsYouStrip state={harness.state} onApprove={harness.approve} onReject={harness.reject} onOpenTask={openTask} />}
      {harnessOn && shownLayout === 'list' && <QueueView tasks={boardTasks.filter((task) => shownTaskIds.has(task.id))} finished={finishedTasks.filter((task) => shownTaskIds.has(task.id))} harness={harness} onOpenTask={openTask} />}
      {shownLayout === 'list' && (!harnessOn || shownPlansWithoutTask.length > 0) && (
        <PlanListView
          items={harnessOn ? shownPlansWithoutTask : filteredPlans}
          workspace={workspace}
          loading={loading}
          pendingIds={pendingItemIds}
          workOf={workOf}
          agentsOf={(id) => itemAgents.get(id)}
          harnessOn={harnessOn}
          onPreview={(item) => { setDrawerPlanId(item.id); setDrawerAgent(undefined); }}
          onOpen={(item) => onOpenPlan(item.id)}
          onMove={(item, status) => void moveItem(item.id, status)}
          onOpenAgent={(item, focus) => { setDrawerPlanId(item.id); setDrawerAgent(focus); }}
          isMovable={movable}
          onRunWithHarness={harnessOn ? (item) => { if (!workOf(item.id)) setRunDialogItemId(item.id); } : undefined}
        />
      )}
      {runDialogItem && <RunWithHarnessDialog item={runDialogItem} workspace={workspace} harness={harness} onClose={() => setRunDialogItemId('')} onStarted={() => { setRunDialogItemId(''); void harness.refresh(); }} />}
      {taskDrawer && (
        <RunDrawer state={harness.state} client={harness.client} taskId={taskDrawer.taskId} tab={taskDrawer.tab} queue={queueOrder(harness.state, workspace?.id)} onTabChange={(tab) => setTaskDrawer({ ...taskDrawer, tab })} onClose={() => setTaskDrawer(undefined)} onOpenDetails={onOpenHarnessRun} onCancel={harness.cancelRun} loadRun={harness.loadRun} onApprove={harness.approve} onReject={harness.reject} onPin={taskActions.pin} onMove={taskActions.move} onStart={taskActions.start} onReset={harness.resetTask} onRemove={(task) => harness.removeTask(task).then(() => setTaskDrawer(undefined))} onSetQuestions={harness.setQuestions} askDefault={harness.state.status?.askQuestions ?? true} />
      )}
      {shownLayout === 'board' && <BoardMotion className="workstream-board" style={boardStyle} busy={loading} signature={boardSignature} still={activeItemId ? keyOf(activeItemId) : undefined}>
        {displayedStatuses.map((column) => (
          <Fragment key={column}>
            <WorkstreamColumn
              status={column}
              itemCount={grouped.get(column)?.length ?? 0}
              loading={loading}
              label={columnLabels[column]}
              dragActive={activeItem !== undefined && (!startableTask(activeItem.id) || column === taskStartColumn)}
              dragTargetStatus={drag.dragTargetStatus}
              onDragOver={drag.onColumnDragOver}
              onDragLeave={drag.onColumnDragLeave}
              onDrop={drag.onColumnDrop}
              onCreate={column === 'unsorted' ? undefined : () => {
                setNewItemSeed({ status: column, source: sourcesShownIn(workspace, 'workstream')[0] ?? '' });
              }}
            >
              {!loading && grouped.get(column)?.map((plan) => (
                <PlanCard
                  key={keyOf(plan.id)}
                  item={plan}
                  cardKey={keyOf(plan.id)}
                  workspace={workspace}
                  pending={pendingItemIds.has(plan.id)}
                  active={activeItemId === plan.id}
                  created={createdItemId === plan.id}
                  onDragStart={(event) => drag.onCardDragStart(event, plan.id)}
                  onDragEnd={() => drag.onCardDragEnd(plan.id)}
                  onPreview={() => {
                    if (!drag.previewAllowed(plan.id)) return;
                    setDrawerPlanId(plan.id);
                    setDrawerAgent(undefined);
                  }}
                  agents={itemAgents.get(plan.id)}
                  work={workOf(plan.id)}
                  harnessOn={harnessOn}
                  movable={movable(plan.id)}
                  startable={Boolean(startableTask(plan.id))}
                  onRunWithHarness={harnessOn && !workOf(plan.id) ? () => setRunDialogItemId(plan.id) : undefined}
                  onOpenTask={isSyntheticItem(plan) && workOf(plan.id) ? () => openTask(workOf(plan.id)!.task) : undefined}
                  onOpenAgent={(focus) => {
                    setDrawerPlanId(plan.id);
                    setDrawerAgent(focus);
                  }}
                  onOpen={() => onOpenPlan(plan.id)}
                  onMove={(status) => moveItem(plan.id, status)}
                  {...chatMark(workOf(plan.id)?.task.id)}
                />
              ))}
            </WorkstreamColumn>
            {column === 'unsorted' && (
              <button className="workstream-separator" type="button" onClick={openSourcesConfiguration} title="Configure source items">
                <span className="separator-arrow">▶</span>
                <span className="separator-count">{grouped.get('unsorted')?.length ?? 0}</span>
                <span className="separator-label">Configure source items</span>
                <SlidersHorizontal size={15} />
              </button>
            )}
          </Fragment>
        ))}
      </BoardMotion>}
      {drawerPlanId && (
        <PlanPreviewDrawer
          itemId={drawerPlanId}
          refreshKey={refreshKey + boardRefreshes}
          workspaceId={workspace?.id}
          agents={itemAgents.get(drawerPlanId)}
          agentFocus={drawerAgent}
          onAgentFocus={setDrawerAgent}
          onAgentsChanged={reloadItemAgents}
          work={workOf(drawerPlanId)}
          harness={harness}
          onRunWithHarness={harnessOn ? () => setRunDialogItemId(drawerPlanId) : undefined}
          onClose={() => { setDrawerPlanId(''); setDrawerAgent(undefined); }}
          onOpenFull={() => onOpenPlan(drawerPlanId)}
          onOpenRun={() => onOpenPlan(drawerPlanId, 'agents')}
          onChanged={async () => {
            await onWorkspacesChanged();
            await reloadPlans();
          }}
        />
      )}
      {configureSection && workspace && (
        <ConfigureWorkspaceDialog workspace={workspace} section={configureSection} initialDirectory={preferredSourceForConfiguration} onClose={() => { setConfigureSection(undefined); void harness.refresh(); }} onSaved={async (message, done) => {
          setScanState(message);
          if (done) setConfigureSection(undefined);
          await onWorkspacesChanged();
          await reloadPlans();
        }} />
      )}
      {newItemSeed && workspace && (
        <NewWorkItemDialog workspace={workspace} seed={newItemSeed} onClose={() => setNewItemSeed(undefined)} onCreated={showCreatedItem} />
      )}
    </section>
  );
}

export function sourceCheckSummary(sources: { kind?: HarnessSourceKind; found: number; added: number; lastError?: string }[]): string {
  const name = (source: { kind?: HarnessSourceKind }) => (source.kind ? sourceLabels[source.kind] : 'Sources');
  const failed = sources.find((source) => source.lastError);
  if (failed) return `${name(failed)}: ${failed.lastError}`;
  const names = [...new Set(sources.map(name))].join(', ') || 'Sources';
  const found = sources.reduce((sum, source) => sum + source.found, 0);
  const added = sources.reduce((sum, source) => sum + source.added, 0);
  return `${names} checked: ${found} found, ${added} new`;
}
