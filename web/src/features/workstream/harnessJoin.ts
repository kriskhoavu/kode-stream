import type { HarnessApproval, HarnessRun, HarnessRunDetail, HarnessSourceKind, HarnessStageKind, HarnessTask, ItemStatus, ItemSummary } from '../../lib/types';
import type { HarnessState } from '../harness/harnessState';
import { compareTasks, queueTasks, waitsFor } from '../harness/harnessState';
import { defaultRunsAtOnce } from '../harness/settingsDraft';
import type { HxStatus } from '../harness/vocabulary';
import { agentRoleLabels, stageKindLabels, taskStatus } from '../harness/vocabulary';

export type WorkedBy = 'harness' | 'hand';

export const workedByLabels: Record<WorkedBy, string> = { harness: 'Headless', hand: 'By hand' };

export interface CardWork {
	task: HarnessTask;
	run?: HarnessRun;
	/** The run's stages and agent runs, when the page has loaded them. */
	detail?: HarnessRunDetail;
	waiting: HarnessApproval[];
	status: HxStatus;
	waitsFor: string[];
	/** The keys of the runs a started task waits behind, oldest first, and how many runs its workspace holds. */
	queuedBehind?: string[];
	runLimit?: number;
	/** The role that has no place for the run yet. The run is active, and nobody works on it. */
	waitsForRole?: string;
	progress?: number;
	stageLabel: string;
	synthetic: boolean;
}

export const syntheticItemPrefix = 'harness:';
export const syntheticMetadataSource = 'harness';

const stageOrder: readonly HarnessStageKind[] = ['plan', 'plan_approval', 'implement', 'qa', 'review', 'draft_pr'];

export function itemJoinKey(item: Pick<ItemSummary, 'identifier'>): string {
	return item.identifier.trim().toUpperCase();
}

export function taskJoinKey(task: Pick<HarnessTask, 'source'>): string {
	return task.source.key.trim().toUpperCase();
}

export function isSyntheticItem(item: Pick<ItemSummary, 'id'>): boolean {
	return item.id.startsWith(syntheticItemPrefix);
}

export function workedBy(work: CardWork | undefined): WorkedBy {
	return work ? 'harness' : 'hand';
}

export function cardWork(task: HarnessTask, state: HarnessState, synthetic: boolean): CardWork {
	const run = task.runId ? state.runs[task.runId] : undefined;
	const waiting = Object.values(state.approvals)
		.filter((approval) => approval.taskId === task.id && approval.state === 'requested')
		.sort((a, b) => Date.parse(b.requestedAt) - Date.parse(a.requestedAt));
	const waits = waitsFor(task, state.tasks);
	const ahead = queuedBehind(task, state);
	const status = ahead.length ? 'queued' : taskStatus(task, waits);
	return { task, run, detail: run ? state.details[run.id] : undefined, waiting, status, waitsFor: waits, queuedBehind: ahead.length ? ahead : undefined, runLimit: ahead.length ? runLimit(task.workspaceId, state) : undefined, waitsForRole: status === 'working' ? waitsForRole(run) : undefined, progress: runProgress(run), stageLabel: stageLabel(status, run), synthetic };
}

function runLimit(workspaceId: string, state: HarnessState): number {
	return Math.max(1, state.status?.runLimits?.[workspaceId] ?? defaultRunsAtOnce);
}

// A workspace holds a set number of runs at once, and a run holds its place until it passes, fails or stops, also
// while it waits on a person: at a gate, or blocked until a person resumes it. The server counts the same runs.
// queuedBehind names the runs a started task waits behind, or nothing when it has a place.
export function queuedBehind(task: HarnessTask, state: HarnessState): string[] {
	if (task.state !== 'ranked' || !task.startRequested) return [];
	const ahead = Object.values(state.runs)
		.filter((run) => (run.state === 'running' || run.state === 'blocked') && run.workspaceId === task.workspaceId && run.taskId !== task.id)
		.sort((a, b) => Date.parse(a.startedAt ?? '') - Date.parse(b.startedAt ?? ''));
	return ahead.length >= runLimit(task.workspaceId, state) ? ahead.map((run) => run.sourceKey || state.tasks[run.taskId]?.source.key || run.id) : [];
}

/** What a started task without a run waits for. */
export function startingText(task: HarnessTask, state: HarnessState): string {
	const ahead = queuedBehind(task, state);
	return ahead.length ? queueText(ahead, runLimit(task.workspaceId, state)) : 'The run is starting.';
}

/** Which runs must end before a started task has a place. After a person lowers the limit, one end is not enough. */
export function queueText(ahead: string[], limit = defaultRunsAtOnce): string {
	const mustEnd = Math.max(1, ahead.length - limit + 1);
	const all = `${ahead.slice(0, -1).join(', ')} and ${ahead.at(-1)}`;
	const when = mustEnd === 1 ? `${ahead.join(' or ')} ends` : mustEnd === ahead.length ? `${all} end` : `${mustEnd} of ${all} end`;
	return `Starts when ${when}. This workspace runs ${limit === 1 ? 'one task' : `${limit} tasks`} at a time.`;
}

// A role works for a set number of runs at once, on every workspace together. waitsForRole names the role that has no
// place for this run yet: its agent is queued, or its Test step is not taken.
export function waitsForRole(run?: HarnessRun): string | undefined {
	const agent = run?.activeAgentRun;
	if (agent) return agent.state === 'queued' ? agentRoleLabels[agent.role] : undefined;
	const stage = run?.currentStage;
	return stage?.kind === 'qa' && stage.state === 'pending' ? 'Tester' : undefined;
}

export function runProgress(run?: HarnessRun): number | undefined {
	if (!run) return undefined;
	if (run.state === 'passed') return 1;
	const stage = run.currentStage;
	if (!stage) return 0;
	const index = stageOrder.indexOf(stage.kind);
	if (index < 0) return 0;
	const done = stage.state === 'passed' || stage.state === 'skipped' ? 1 : 0.5;
	return Math.min(1, (index + done) / stageOrder.length);
}

function stageLabel(status: HxStatus, run?: HarnessRun): string {
	const stage = run?.currentStage;
	if (!stage || status === 'done' || status === 'manual' || status === 'skipped') return '';
	const roundWord = stage.kind === 'qa' ? 'run' : 'round';
	const round = stage.maxRounds > 1 && (status === 'working' || status === 'needs_fix') ? ` · ${roundWord} ${stage.round} of ${stage.maxRounds}` : '';
	return `${stageKindLabels[stage.kind]}${round}`;
}

export function syntheticItem(task: HarnessTask): ItemSummary {
	return {
		id: `${syntheticItemPrefix}${task.id}`,
		workspaceId: task.workspaceId,
		workspaceName: '',
		branch: '',
		editable: false,
		scope: 'Unsorted',
		identifier: task.source.key,
		title: task.title,
		status: 'unsorted',
		owner: task.source.assignee,
		tags: [],
		updatedAt: task.updatedAt ?? task.source.updatedAt,
		metadataSource: syntheticMetadataSource,
		itemPath: ''
	};
}

export function workForItem(item: Pick<ItemSummary, 'identifier' | 'workspaceId'> | null | undefined, state: HarnessState): CardWork | undefined {
	if (!item || !state.loaded) return undefined;
	const key = itemJoinKey(item);
	if (!key) return undefined;
	const task = queueTasks(state.tasks).find((candidate) => candidate.workspaceId === item.workspaceId && taskJoinKey(candidate) === key);
	return task ? cardWork(task, state, false) : undefined;
}

export function isFinishedTask(task: HarnessTask): boolean {
	// A cancelled task is not finished, because a person may start it again.
	return task.state === 'done' || task.state === 'dismissed' || task.state === 'stale' || Boolean(task.finishedOutside);
}

export function tasksForWorkspace(state: HarnessState, workspaceId?: string, options: { finished?: boolean } = {}): HarnessTask[] {
	if (!state.loaded) return [];
	const mine = (task: HarnessTask) => !workspaceId || task.workspaceId === workspaceId;
	if (!options.finished) return queueTasks(state.tasks).filter(mine);
	return queueTasks(state.tasks, { includeFinished: true })
		.filter((task) => mine(task) && isFinishedTask(task))
		.sort((a, b) => Date.parse(b.updatedAt ?? '') - Date.parse(a.updatedAt ?? '') || a.source.key.localeCompare(b.source.key));
}

export function queueOrder(state: HarnessState, workspaceId?: string): HarnessTask[] {
	return tasksForWorkspace(state, workspaceId).filter((task) => !isFinishedTask(task)).sort(compareTasks);
}

export function retryApproval(task: HarnessTask, state: HarnessState): HarnessApproval | undefined {
	if (task.state !== 'blocked') return undefined;
	return Object.values(state.approvals).find((approval) => approval.taskId === task.id && approval.state === 'requested' && approval.gate === 'resume');
}

export interface BoardCard {
	item: ItemSummary;
	work?: CardWork;
}

export function taskColumn(task: HarnessTask, run?: HarnessRun): ItemStatus {
	if (task.finishedOutside || task.state === 'done' || run?.state === 'passed') return 'done';
	if (!run) return task.state === 'running' || (task.state === 'ranked' && task.startRequested) ? 'draft' : 'unsorted';
	switch (run.currentStage?.kind) {
		case 'implement':
		case 'qa': return 'in_progress';
		case 'review':
		case 'draft_pr': return 'review';
		default: return 'draft';
	}
}

// A run is active from the moment its task starts until it passes, fails or stops. While it is, Headless owns the
// card's column.
export function hasActiveRun(task: HarnessTask, run?: HarnessRun): boolean {
	if (isFinishedTask(task) || task.state === 'cancelled') return false;
	if (task.state === 'running' || (task.state === 'ranked' && task.startRequested)) return true;
	return run?.state === 'running' || run?.state === 'blocked';
}

// A card keeps one identity for as long as a task holds its key: before the task has a plan, once it has one, and
// when the plan moves from the run's branch to the checkout. A card without a task is its plan.
export function cardKey(card: BoardCard): string {
	return card.work ? `task:${card.work.task.id}` : card.item.id;
}

// Headless places a card while a run is active. It also keeps a finished task's card in Done while the plan is on
// another branch: nobody can move that card by hand, and the plan there still holds the status its planner wrote.
// A plan on the checkout is the person's to move, so its own status places it.
function headlessPlaces(task: HarnessTask, run: HarnessRun | undefined, plan: ItemSummary): boolean {
	return hasActiveRun(task, run) || (plan.sourceMode === 'snapshot' && taskColumn(task, run) === 'done');
}

// boardCards gives each key one card: the plan, the ticket and the run that share it. The column is the run's stage
// while Headless places the card, else the plan's status, else the ticket's place in the queue.
export function boardCards(items: ItemSummary[], state: HarnessState, workspaceId?: string): BoardCard[] {
	const itemsByKey = new Map<string, ItemSummary>();
	for (const item of items) {
		const key = itemJoinKey(item);
		if (key && !itemsByKey.has(key)) itemsByKey.set(key, item);
	}
	const taken = new Set<string>();
	const cards: BoardCard[] = [];
	if (state.loaded) {
		for (const task of queueTasks(state.tasks, { includeFinished: true })) {
			if (workspaceId && task.workspaceId !== workspaceId) continue;
			if (task.state === 'dismissed' || task.state === 'stale') continue;
			const holder = itemsByKey.get(taskJoinKey(task));
			const plan = holder && !taken.has(holder.id) ? holder : undefined;
			if (plan) taken.add(plan.id);
			const work = cardWork(task, state, !plan);
			if (plan) {
				cards.push({ item: headlessPlaces(task, work.run, plan) ? { ...plan, status: taskColumn(task, work.run) } : plan, work });
				continue;
			}
			cards.push({ item: { ...syntheticItem(task), status: taskColumn(task, work.run) }, work });
		}
	}
	for (const item of items) {
		if (!taken.has(item.id)) cards.push({ item });
	}
	return cards;
}

// A card moves by hand only when no run is active and its plan is on the checkout.
export function movableByHand(card: BoardCard): boolean {
	if (isSyntheticItem(card.item) || card.item.sourceMode === 'snapshot') return false;
	return !card.work || !hasActiveRun(card.work.task, card.work.run);
}

export const ticketLabels: Record<HarnessSourceKind, string> = { jira: 'Jira ticket', local: 'Local folder ticket', github: 'GitHub issue', bitbucket: 'Bitbucket issue', request: 'Request' };
// A card names the work, not where it came from: a task may come from any tracker and may become a plan. A task from
// the workspace's own folder is a local task. The tooltip and the item page name the tracker.
export const taskCardLabels: Record<HarnessSourceKind, string> = { jira: 'Task', local: 'Local task', github: 'Task', bitbucket: 'Task', request: 'Request' };
