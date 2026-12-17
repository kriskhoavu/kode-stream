import { api } from '../../shared/api';
import { itemJoinKey, syntheticItemPrefix, taskJoinKey } from './harnessJoin';

// runItemId names the item page of the key a run belongs to: its plan's item, else the ticket's own page. A run the
// server does not know has none. A server with sign-in may refuse the checkout; the ticket's page then shows the run.
export async function runItemId(runId: string, signal?: AbortSignal): Promise<string | undefined> {
	let task;
	try {
		task = (await api.harnessRun(runId, signal)).task;
	} catch {
		return undefined;
	}
	const plan = await api.loadWorkstreamCheckout(task.workspaceId, {}, signal)
		.then((checkout) => checkout.items.find((candidate) => itemJoinKey(candidate) === taskJoinKey(task)))
		.catch(() => undefined);
	return plan?.id ?? `${syntheticItemPrefix}${task.id}`;
}
