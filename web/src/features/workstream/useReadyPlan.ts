import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../shared/api';
import type { GitChange, HarnessTaskPlan, ItemSummary } from '../../lib/types';

/** The key's plan as the checkout holds it: the branch and commit it is on, and the files of it that no commit holds. */
export interface ReadyPlan {
	path: string;
	branch: string;
	commit: string;
	changes: GitChange[];
}

// The folder of the key's plan on the checkout. A plan on another branch stays with the server, which finds it there.
export function planOnCheckout(item: ItemSummary | undefined, key: string): string | undefined {
	return item && item.sourceMode !== 'snapshot' && item.identifier?.trim().toLowerCase() === key.toLowerCase() && item.itemPath || undefined;
}

async function readPlan(workspaceId: string, path: string, signal?: AbortSignal): Promise<ReadyPlan> {
	const [status, [head]] = await Promise.all([api.gitStatus(workspaceId, signal), api.gitActivity(workspaceId, { limit: 1, signal })]);
	if (!head) throw new Error('The checkout has no commit yet.');
	const inPlan = (file?: string) => file === path || file?.startsWith(`${path}/`) === true;
	return { path, branch: status.branch, commit: head.commit, changes: status.changes.filter((change) => inPlan(change.path) || inPlan(change.oldPath)) };
}

const signature = (plan: ReadyPlan) => JSON.stringify([plan.branch, plan.commit, plan.changes.map((change) => [change.path, change.status])]);
const reason = (caught: unknown, fallback: string) => (caught instanceof ApiError || caught instanceof PlanProblem) && caught.message ? caught.message : fallback;

/** Why the plan is not ready to start from, in words for the person. */
export class PlanProblem extends Error {}

/** Reads the plan at `path` from the checkout. Without a path there is no plan, and nothing is read. */
export function useReadyPlan(workspaceId: string, path: string | undefined) {
	const [plan, setPlan] = useState<ReadyPlan | undefined>();
	const [problem, setProblem] = useState('');
	// This dialog committed the plan, but could not read the checkout after it.
	const committed = useRef(false);
	useEffect(() => {
		setPlan(undefined);
		setProblem('');
		committed.current = false;
		if (!path) return undefined;
		const controller = new AbortController();
		readPlan(workspaceId, path, controller.signal)
			.then((read) => { if (!controller.signal.aborted) setPlan(read); })
			.catch((caught) => { if (!controller.signal.aborted) setProblem(reason(caught, 'The plan could not be read from Git.')); });
		return () => controller.abort();
	}, [workspaceId, path]);

	/** Commits the plan's folder alone when a file of it is not committed, and answers with what the run starts from. */
	const commitPlan = useCallback(async (message: string): Promise<HarnessTaskPlan> => {
		if (!plan) throw new PlanProblem('The plan could not be read from Git.');
		try {
			let now = await readPlan(workspaceId, plan.path);
			if (committed.current && now.branch === plan.branch && now.changes.length === 0) {
				// The checkout moved by this dialog's own commit, so a second try goes on from it.
				committed.current = false;
				setPlan(now);
			} else if (signature(now) !== signature(plan)) {
				setPlan(now);
				throw new PlanProblem('The checkout changed since this opened. Look at the plan again, then start.');
			}
			if (now.changes.length > 0) {
				const result = await api.gitCommit(workspaceId, { message, paths: [plan.path] });
				if (!result.ok) throw new PlanProblem(result.message || 'The plan was not committed.');
				committed.current = true;
				now = await readPlan(workspaceId, plan.path);
				committed.current = false;
				setPlan(now);
				if (now.changes.length > 0) throw new PlanProblem('A file of the plan is still not committed. Look at the plan again, then start.');
			}
			return { path: now.path, commit: now.commit };
		} catch (caught) {
			throw new PlanProblem(reason(caught, 'The plan was not committed.'));
		}
	}, [plan, workspaceId]);

	return { plan, problem, commitPlan };
}
