import type { HarnessTask } from '../../lib/types';
import { canStartTask, startPending } from '../harness/harnessState';
import type { HarnessController } from '../harness/useHarness';
import { hasActiveRun, type CardWork } from './harnessJoin';

// HeadlessStart is what Run headless does for a key, or why it cannot. The item page's tile and a chat's bar read it.
export type HeadlessStart = { onStart: () => void; label?: string } | { disabledReason: string };

// headlessStart says what Headless does for this key: open the run dialog, which starts its queued task or hands its
// plan to Headless, or why neither can happen now. `startableTask` is the task that dialog starts.
export function headlessStart(harness: HarnessController, work: CardWork | undefined, options: { offCheckout?: boolean; onRunWithHarness?: () => void } = {}): HeadlessStart {
	if (!harness.state.status?.enabled) return { disabledReason: 'Headless is off for this workspace. Turn it on in Settings, Headless.' };
	const task = work?.task;
	if (task) {
		if (hasActiveRun(task, work?.run)) return { disabledReason: 'Headless is already working on this.' };
		if (canStartTask(task)) {
			if (startPending(task)) return { disabledReason: 'The headless run is starting.' };
			return options.onRunWithHarness ? { onStart: options.onRunWithHarness } : { disabledReason: 'Headless cannot run this item.' };
		}
		return { disabledReason: task.state === 'done' ? 'Headless has finished this task.' : 'Headless is not taking this task now.' };
	}
	if (options.offCheckout) return { disabledReason: 'This plan is on another branch. Switch the checkout to it to start an agent.' };
	return options.onRunWithHarness ? { onStart: options.onRunWithHarness } : { disabledReason: 'Headless cannot run this item.' };
}

// The key's task while Headless can start it: queued, and not asked to start yet.
export function startableTask(work: CardWork | undefined): HarnessTask | undefined {
	const task = work?.task;
	return task && !hasActiveRun(task, work?.run) && canStartTask(task) && !startPending(task) ? task : undefined;
}
