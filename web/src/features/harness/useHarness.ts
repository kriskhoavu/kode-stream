import { useCallback, useEffect, useReducer, useRef } from 'react';
import { ApiError } from '../../shared/api';
import { newIdempotencyKey } from '../../shared/api/idempotency';
import type { HarnessApproval, HarnessCreateTaskInput, HarnessDecision, HarnessRoleId, HarnessStartChoices, HarnessTask, HarnessRun } from '../../lib/types';
import type { HarnessClient } from './harnessClient';
import { harnessReducer, initialHarnessState, startOfDay } from './harnessState';
import type { HarnessAction, HarnessState } from './harnessState';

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

/** `enabled` false reads nothing, for a page that may need no task. */
export function useHarness(client: HarnessClient, enabled = true): HarnessController {
	const [state, dispatch] = useReducer(harnessReducer, initialHarnessState);
	const controller = useRef<AbortController | undefined>(undefined);
	const keys = useRef(new Map<string, string>());

	const refresh = useCallback(async () => {
		controller.current?.abort();
		const active = new AbortController();
		controller.current = active;
		try {
			const [status, tasks, runs, approvals, cost] = await Promise.all([
				client.status(active.signal),
				client.tasks(active.signal),
				client.runs(active.signal),
				client.approvals(active.signal),
				client.cost('role', { from: new Date(startOfDay(Date.now())).toISOString() }, active.signal).catch(() => undefined)
			]);
			if (active.signal.aborted) return;
			dispatch({ type: 'snapshot', status, tasks, runs, approvals, cost });
		} catch (error) {
			if (active.signal.aborted) return;
			dispatch({ type: 'snapshot.failed', error: plainError(error, 'Headless could not be reached.') });
		}
	}, [client]);

	useEffect(() => {
		if (enabled) void refresh();
		return () => controller.current?.abort();
	}, [enabled, refresh]);

	const loadRun = useCallback(async (runId: string) => {
		try {
			dispatch({ type: 'detail', detail: await client.run(runId) });
		} catch (error) {
			dispatch({ type: 'snapshot.failed', error: plainError(error, 'This run could not be loaded.') });
		}
	}, [client]);

	const decide = useCallback(async (approval: HarnessApproval, decision: HarnessDecision, reason?: string) => {
		// One key per approval and decision, so a retry replays instead of deciding twice.
		const keyName = `${approval.id}:${decision}:${approval.revision}`;
		const key = keys.current.get(keyName) ?? newIdempotencyKey('harness');
		keys.current.set(keyName, key);
		dispatch({ type: 'decision.sent', approvalId: approval.id, decision, reason });
		try {
			const decided = decision === 'approve' ? await client.approve(approval, key, reason) : await client.reject(approval, key, reason ?? '', decision);
			dispatch({ type: 'decision.done', approvalId: approval.id, approval: decided });
			if (!decided) void refresh();
		} catch (error) {
			dispatch({ type: 'decision.failed', approvalId: approval.id, error: plainError(error, 'Could not send. Try again.') });
		}
	}, [client, refresh]);

	const approve = useCallback((approval: HarnessApproval, reason?: string) => decide(approval, 'approve', reason), [decide]);
	const reject = useCallback((approval: HarnessApproval, reason: string, decision: 'reject' | 'replan' = 'reject') => decide(approval, decision, reason), [decide]);

	const saveTask = useCallback(async (save: () => Promise<HarnessTask>) => {
		try {
			dispatch({ type: 'task.saved', task: await save() });
		} catch (error) {
			// The refresh comes first, because a snapshot clears the error.
			await refresh();
			dispatch({ type: 'snapshot.failed', error: plainError(error, 'The change was not saved.') });
		}
	}, [refresh]);

	const pin = useCallback((task: HarnessTask, pinned: boolean) => saveTask(() => client.pin(task, pinned)), [client, saveTask]);
	const setPriority = useCallback((task: HarnessTask, input: { priorityOverride?: number; before?: string }) => saveTask(() => client.setPriority(task, input)), [client, saveTask]);
	const start = useCallback((task: HarnessTask) => saveTask(() => client.start(task, newIdempotencyKey())), [client, saveTask]);
	const startWith = useCallback(async (task: HarnessTask, choices: HarnessStartChoices) => {
		// One key per task and revision, so a retry after a lost answer replays instead of meeting its own start.
		const keyName = `start:${task.id}:${task.revision}`;
		const key = keys.current.get(keyName) ?? newIdempotencyKey('harness');
		keys.current.set(keyName, key);
		try {
			dispatch({ type: 'task.saved', task: await client.start(task, key, choices) });
		} catch (error) {
			// The next try needs the task as it is now.
			await refresh();
			throw error;
		}
	}, [client, refresh]);
	const setQuestions = useCallback((task: HarnessTask, askQuestions: boolean | null) => saveTask(() => client.setQuestions(task, askQuestions)), [client, saveTask]);
	const createTask = useCallback(async (input: Omit<HarnessCreateTaskInput, 'idempotencyKey'>) => {
		if (!client.createTask) throw new Error('Headless cannot take a card here.');
		// One key per card, so a retry replays instead of creating a second task.
		const keyName = `create:${input.workspaceId}:${input.key}`;
		const key = keys.current.get(keyName) ?? newIdempotencyKey('harness');
		keys.current.set(keyName, key);
		const task = await client.createTask({ ...input, idempotencyKey: key });
		dispatch({ type: 'task.saved', task });
		return task;
	}, [client]);

	const removeTask = useCallback(async (task: HarnessTask) => {
		if (!client.removeTask) throw new Error('Headless cannot remove a task here.');
		await client.removeTask(task);
		await refresh();
	}, [client, refresh]);

	const resetTask = useCallback(async (task: HarnessTask) => {
		if (!client.resetTask) throw new Error('Headless cannot reset a task here.');
		await client.resetTask(task);
		await refresh();
	}, [client, refresh]);

	const cancelRun = useCallback(async (run: HarnessRun, reason?: string) => {
		let failure = '';
		try {
			await client.cancelRun(run, reason);
		} catch (error) {
			failure = plainError(error, 'The run could not be stopped.');
		}
		await refresh();
		await loadRun(run.id);
		if (failure) dispatch({ type: 'snapshot.failed', error: failure });
	}, [client, loadRun, refresh]);

	const roleChange = useCallback(async (change: () => Promise<unknown>) => {
		try {
			await change();
		} catch (error) {
			dispatch({ type: 'snapshot.failed', error: plainError(error, 'The change was not saved.') });
		}
		await refresh();
	}, [refresh]);
	const pauseRole = useCallback((role: HarnessRoleId) => roleChange(() => client.pauseRole(role)), [client, roleChange]);
	const resumeRole = useCallback((role: HarnessRoleId) => roleChange(() => client.resumeRole(role)), [client, roleChange]);

	return { state, client, dispatch, refresh, loadRun, approve, reject, pin, setPriority, start, startWith, createTask, removeTask, resetTask, setQuestions, cancelRun, pauseRole, resumeRole };
}

export function plainError(error: unknown, fallback: string): string {
	if (error instanceof ApiError) {
		if (error.status === 503) return error.recoveryHint ? `${error.message} ${error.recoveryHint}` : error.message;
		if (error.status === 409 && error.code !== 'plan_not_committed') return 'Someone changed this first. The page now shows the latest.';
		return error.message || fallback;
	}
	return fallback;
}
