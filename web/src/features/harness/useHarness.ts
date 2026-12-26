import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { ApiError } from '../../shared/api';
import { newIdempotencyKey } from '../../shared/api/idempotency';
import type { HarnessApproval, HarnessCreateTaskInput, HarnessDecision, HarnessRoleId, HarnessStartChoices, HarnessTask, HarnessRun } from '../../lib/types';
import type { HarnessClient } from './harnessClient';
import { harnessReducer, initialHarnessState, startOfDay } from './harnessState';
import type { HarnessAction, HarnessState } from './harnessState';
import { harnessPosition, notifyHarnessMoved } from './moved';

export interface HarnessController {
	state: HarnessState;
	client: HarnessClient;
	dispatch: (action: HarnessAction) => void;
	refresh: () => Promise<void>;
	loadRun: (runId: string) => Promise<void>;
	approve: (approval: HarnessApproval, reason?: string) => Promise<void>;
	reject: (approval: HarnessApproval, reason: string, decision?: 'reject' | 'replan') => Promise<void>;
	pin: (task: HarnessTask, pinned: boolean) => Promise<void>;
	setPriority: (task: HarnessTask, input: { priorityOverride?: number; before?: string }) => Promise<void>;
	/** A failure shows on the page. */
	start: (task: HarnessTask) => Promise<void>;
	/** Starts a task with what the person chose for it. It rejects, so a dialog can stay open and say why. */
	startWith: (task: HarnessTask, choices: HarnessStartChoices) => Promise<void>;
	createTask: (input: Omit<HarnessCreateTaskInput, 'idempotencyKey'>) => Promise<HarnessTask>;
	removeTask: (task: HarnessTask) => Promise<void>;
	resetTask: (task: HarnessTask) => Promise<void>;
	setQuestions: (task: HarnessTask, askQuestions: boolean | null) => Promise<void>;
	cancelRun: (run: HarnessRun, reason?: string) => Promise<void>;
	pauseRole: (role: HarnessRoleId) => Promise<void>;
	resumeRole: (role: HarnessRoleId) => Promise<void>;
}

type HarnessActions = Omit<HarnessController, 'state' | 'client'>;
interface HarnessStore { state: () => HarnessState; read: (listener: () => void) => () => void; actions: HarnessActions }

const stores = new WeakMap<HarnessClient, HarnessStore>();
function storeOf(client: HarnessClient): HarnessStore {
	const store = stores.get(client) ?? createStore(client);
	stores.set(client, store);
	return store;
}

/**
 * The harness as every part of the app sees it: one snapshot and one set of reads for each client, however many parts
 * read it. No read takes a scope, so each reader picks its own tasks and runs out of the whole. The store forgets
 * everything when the last reader leaves.
 */
export function useHarness(client: HarnessClient, enabled = true): HarnessController {
	const store = storeOf(client);
	// `enabled` false reads nothing and holds nothing, for a page that may need no task.
	const read = useCallback((listener: () => void) => (enabled ? store.read(listener) : () => undefined), [enabled, store]);
	const state = useSyncExternalStore(read, () => (enabled ? store.state() : initialHarnessState));
	return useMemo(() => ({ ...store.actions, state, client }), [client, state, store]);
}

/** Calls that come together, as from three panes that hear of one change, are one call. */
function together(calls: Map<string, Promise<void>>, name: string, call: () => Promise<void>): Promise<void> {
	const held = calls.get(name);
	if (held) return held;
	const made = call();
	calls.set(name, made);
	void Promise.resolve().then(() => calls.delete(name));
	return made;
}

function createStore(client: HarnessClient): HarnessStore {
	const readers = new Set<() => void>();
	const calls = new Map<string, Promise<void>>();
	const keys = new Map<string, string>();
	let state = initialHarnessState;
	let position: string | undefined;
	let reading: { controller: AbortController; done: Promise<void> } | undefined;

	const dispatch = (action: HarnessAction) => {
		// An answer may come after the last reader left, and then nothing may be held.
		if (readers.size === 0) return;
		const next = harnessReducer(state, action);
		if (next === state) return;
		state = next;
		for (const listener of [...readers]) listener();
		// The left nav shows which chats wait or work, on every page.
		const before = position;
		position = harnessPosition(state);
		if (before !== undefined && before !== position) notifyHarnessMoved();
	};
	const keyFor = (name: string) => {
		const key = keys.get(name) ?? newIdempotencyKey('harness');
		keys.set(name, key);
		return key;
	};

	const readAll = async (signal: AbortSignal) => {
		try {
			const [status, tasks, runs, approvals, cost] = await Promise.all([
				client.status(signal),
				client.tasks(signal),
				client.runs(signal),
				client.approvals(signal),
				client.cost('role', { from: new Date(startOfDay(Date.now())).toISOString() }, signal).catch(() => undefined)
			]);
			if (!signal.aborted) dispatch({ type: 'snapshot', status, tasks, runs, approvals, cost });
		} catch (error) {
			if (!signal.aborted) dispatch({ type: 'snapshot.failed', error: plainError(error, 'Headless could not be reached.') });
		}
		// A later read took this one's place. Who waits for the snapshot waits for that one.
		if (signal.aborted) await reading?.done;
		else reading = undefined;
	};
	const refresh = () => together(calls, 'refresh', async () => {
		if (readers.size === 0) return;
		reading?.controller.abort();
		const controller = new AbortController();
		const mine = reading = { controller, done: Promise.resolve() };
		mine.done = readAll(controller.signal);
		await mine.done;
	});

	const loadRun = (runId: string) => together(calls, `run:${runId}`, async () => {
		try {
			dispatch({ type: 'detail', detail: await client.run(runId) });
		} catch (error) {
			dispatch({ type: 'snapshot.failed', error: plainError(error, 'This run could not be loaded.'), about: state.runs[runId]?.taskId ?? runId });
		}
	});

	const decide = async (approval: HarnessApproval, decision: HarnessDecision, reason?: string) => {
		// One key per approval and decision, so a retry replays instead of deciding twice.
		const key = keyFor(`${approval.id}:${decision}:${approval.revision}`);
		dispatch({ type: 'decision.sent', approvalId: approval.id, decision, reason });
		try {
			const decided = decision === 'approve' ? await client.approve(approval, key, reason) : await client.reject(approval, key, reason ?? '', decision);
			dispatch({ type: 'decision.done', approvalId: approval.id, approval: decided });
			if (!decided) void refresh();
		} catch (error) {
			dispatch({ type: 'decision.failed', approvalId: approval.id, error: plainError(error, 'Could not send. Try again.') });
		}
	};

	const saveTask = async (task: HarnessTask, save: () => Promise<HarnessTask>) => {
		try {
			dispatch({ type: 'task.saved', task: await save() });
		} catch (error) {
			// The refresh comes first, because a snapshot clears the error.
			await refresh();
			dispatch({ type: 'snapshot.failed', error: plainError(error, 'The change was not saved.'), about: task.id });
		}
	};

	const roleChange = async (role: HarnessRoleId, change: () => Promise<unknown>) => {
		try {
			await change();
		} catch (error) {
			dispatch({ type: 'snapshot.failed', error: plainError(error, 'The change was not saved.'), about: role });
		}
		await refresh();
	};

	const actions: HarnessActions = {
		dispatch, refresh, loadRun,
		approve: (approval, reason) => decide(approval, 'approve', reason),
		reject: (approval, reason, decision = 'reject') => decide(approval, decision, reason),
		pin: (task, pinned) => saveTask(task, () => client.pin(task, pinned)),
		setPriority: (task, input) => saveTask(task, () => client.setPriority(task, input)),
		start: (task) => saveTask(task, () => client.start(task, newIdempotencyKey())),
		startWith: async (task, choices) => {
			// One key per task and revision, so a retry after a lost answer replays instead of meeting its own start.
			const key = keyFor(`start:${task.id}:${task.revision}`);
			try {
				dispatch({ type: 'task.saved', task: await client.start(task, key, choices) });
			} catch (error) {
				// The next try needs the task as it is now.
				await refresh();
				throw error;
			}
		},
		setQuestions: (task, askQuestions) => saveTask(task, () => client.setQuestions(task, askQuestions)),
		createTask: async (input) => {
			if (!client.createTask) throw new Error('Headless cannot take a card here.');
			// One key per card, so a retry replays instead of creating a second task. The card may get another task once
			// this one is removed, so the key goes with the answer.
			const name = `create:${input.workspaceId}:${input.key}`;
			const task = await client.createTask({ ...input, idempotencyKey: keyFor(name) });
			keys.delete(name);
			dispatch({ type: 'task.saved', task });
			return task;
		},
		removeTask: async (task) => {
			if (!client.removeTask) throw new Error('Headless cannot remove a task here.');
			await client.removeTask(task);
			await refresh();
		},
		resetTask: async (task) => {
			if (!client.resetTask) throw new Error('Headless cannot reset a task here.');
			await client.resetTask(task);
			await refresh();
		},
		cancelRun: async (run, reason) => {
			let failure = '';
			try {
				await client.cancelRun(run, reason);
			} catch (error) {
				failure = plainError(error, 'The run could not be stopped.');
			}
			await refresh();
			await loadRun(run.id);
			if (failure) dispatch({ type: 'snapshot.failed', error: failure, about: run.taskId });
		},
		pauseRole: (role) => roleChange(role, () => client.pauseRole(role)),
		resumeRole: (role) => roleChange(role, () => client.resumeRole(role))
	};

	const release = () => {
		if (readers.size > 0) return;
		reading?.controller.abort();
		reading = undefined;
		position = undefined;
		keys.clear();
		state = initialHarnessState;
	};
	return {
		state: () => state,
		actions,
		read: (listener) => {
			readers.add(listener);
			// An open feed keeps the snapshot fresh. Without one, as where Headless is off, a part of the app that opens later
			// reads it again.
			if (!reading && state.connection !== 'live') void refresh();
			return () => {
				readers.delete(listener);
				// A page that takes the place of another reads on in the same moment, and keeps what is held.
				void Promise.resolve().then(release);
			};
		}
	};
}

export function plainError(error: unknown, fallback: string): string {
	if (error instanceof ApiError) {
		if (error.status === 503) return error.recoveryHint ? `${error.message} ${error.recoveryHint}` : error.message;
		if (error.status === 409 && error.code !== 'plan_not_committed') return 'Someone changed this first. The page now shows the latest.';
		return error.message || fallback;
	}
	return fallback;
}
