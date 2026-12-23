import type { HarnessTask } from '../../lib/types';
import { api } from '../../shared/api';
import { itemJoinKey, syntheticItemPrefix, taskJoinKey } from './harnessJoin';

// runItemId names the item page of the key a run belongs to. A run the server does not know has none.
export async function runItemId(runId: string, signal?: AbortSignal): Promise<string | undefined> {
	let task;
	try {
		task = (await api.harnessRun(runId, signal)).task;
	} catch {
		return undefined;
	}
	return taskItemId(task, signal);
}

/** The item page of a task's key: its plan's item, else the task's own page. */
export async function taskItemId(task: Pick<HarnessTask, 'id' | 'workspaceId' | 'source'>, signal?: AbortSignal): Promise<string> {
	// A server with sign-in may refuse the checkout; the task's page then shows the run.
	const plan = await api.loadWorkstreamCheckout(task.workspaceId, {}, signal)
		.then((checkout) => checkout.items.find((candidate) => itemJoinKey(candidate) === taskJoinKey(task)))
		.catch(() => undefined);
	return plan?.id ?? `${syntheticItemPrefix}${task.id}`;
}
