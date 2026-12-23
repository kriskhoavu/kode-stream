import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChatTimelineEvent, HarnessTask, HarnessTaskDetail } from '../../lib/types';
import { api, ApiError } from '../../shared/api';
import type { HarnessController } from '../harness/useHarness';
import { useBoardHarness } from '../workstream/useBoardHarness';

/** A task that this chat created. Nothing of it is stored with the chat, so all of it comes from the harness. */
export interface CreatedTask {
	id: string;
	/** Unset while it loads, and for a task that was removed. */
	task?: HarnessTask;
	/** What the request says. */
	text?: string;
	removed: boolean;
}

export interface ChatTasksView {
	harness: HarnessController;
	tasks: CreatedTask[];
	/** What a screen reader hears of these tasks. */
	announcement: string;
}

/** Follows the tasks that a chat created. A chat without one reads nothing of the harness. */
export function useChatTasks(events: ChatTimelineEvent[]): ChatTasksView {
	const ids = useMemo(() => events.flatMap((event) => (event.kind === 'task_created' && event.taskId ? [event.taskId] : [])), [events]);
	const harness = useBoardHarness(ids.length > 0);
	const { state, refresh, loadRun } = harness;
	const [read, setRead] = useState<Record<string, HarnessTaskDetail | 'removed'>>({});

	// A list of tasks has no text, and it may leave out an old task. The task itself says whether it is still there.
	const unread = ids.filter((id) => !read[id] || (state.loaded && !state.tasks[id] && read[id] !== 'removed')).join(' ');
	useEffect(() => {
		if (!unread) return;
		const controller = new AbortController();
		for (const id of unread.split(' ')) {
			void api.harnessTask(id, controller.signal)
				.then((task) => { if (!controller.signal.aborted) setRead((held) => ({ ...held, [id]: task })); })
				.catch((error) => { if (!controller.signal.aborted && error instanceof ApiError && error.status === 404) setRead((held) => ({ ...held, [id]: 'removed' })); });
		}
		return () => controller.abort();
	}, [unread]);

	// The harness lists the gates that wait. A decided gate stays in the conversation, and the detail of its run holds it.
	const asked = useRef(new Set<string>());
	const runs = Object.values(state.runs).filter((run) => ids.includes(run.taskId) && !state.details[run.id]).map((run) => run.id).sort().join(' ');
	useEffect(() => {
		for (const id of runs.split(' ')) if (id && !asked.current.has(id)) {
			asked.current.add(id);
			void loadRun(id);
		}
	}, [loadRun, runs]);

	// A reset takes the task's runs and gates away, and no event names each of them.
	const resets = ids.map((id) => state.tasks[id]?.resetAt ?? '').join(' ');
	const reset = useRef('');
	useEffect(() => {
		if (resets.trim() && reset.current !== resets) void refresh();
		reset.current = resets;
	}, [refresh, resets]);

	const tasks = useMemo(() => ids.map((id): CreatedTask => {
		const held = read[id];
		const detail = held === 'removed' ? undefined : held;
		return { id, task: state.tasks[id] ?? detail, text: detail?.body, removed: held === 'removed' && !state.tasks[id] };
	}), [ids, read, state.tasks]);
	const heard = state.announcement?.text ?? '';
	const announcement = tasks.some(({ task }) => task && heard.split(/[: ]/)[0] === task.source.key) ? heard : '';
	return { harness, tasks, announcement };
}
