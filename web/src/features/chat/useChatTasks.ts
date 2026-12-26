import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChatTimelineEvent, HarnessTask, HarnessTaskDetail } from '../../lib/types';
import { api, ApiError } from '../../shared/api';
import type { HarnessController } from '../harness/useHarness';
import { cardWork, isFinishedTask, taskJoinKey, workForItem, type CardWork } from '../workstream/harnessJoin';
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
	/** The task of the chat's card, also one that this chat did not create. */
	work?: CardWork;
	/** What a screen reader hears of these tasks. */
	announcement: string;
}

/** The card that a chat was started from. */
export interface ChatCard { key: string; workspaceId: string }

/** Follows the tasks that a chat created, and the task of its card. A chat with neither reads nothing of the harness. */
export function useChatTasks(events: ChatTimelineEvent[], card?: ChatCard): ChatTasksView {
	const ids = useMemo(() => events.flatMap((event) => (event.kind === 'task_created' && event.taskId ? [event.taskId] : [])), [events]);
	const follows = ids.length > 0 || Boolean(card);
	const harness = useBoardHarness(follows);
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

	// The list leaves out an old task that has finished, and then the card's task is one that this chat created.
	const cardKey = card?.key;
	const cardWorkspace = card?.workspaceId;
	const work = useMemo(() => {
		if (!cardKey || !cardWorkspace) return undefined;
		const listed = workForItem({ identifier: cardKey, workspaceId: cardWorkspace }, state);
		if (listed || !state.loaded) return listed;
		const own = ids.map((id) => read[id]).find((held): held is HarnessTaskDetail => held !== undefined && held !== 'removed' && isFinishedTask(held) && held.workspaceId === cardWorkspace && taskJoinKey(held) === cardKey.trim().toUpperCase());
		return own && own.state !== 'dismissed' && own.state !== 'stale' ? cardWork(own, state, false) : undefined;
	}, [cardKey, cardWorkspace, ids, read, state]);
	const followed = useMemo(() => (work && !ids.includes(work.task.id) ? [...ids, work.task.id] : ids), [ids, work]);

	// The detail of a run holds its steps and its gates: a decided gate stays in the conversation. It is read again each
	// time the run moves, here and nowhere else, so a card and the panel beside it never read it twice.
	const versionsRead = useRef(new Map<string, string>());
	const wanted = new Map<string, string>();
	for (const run of Object.values(state.runs)) if (followed.includes(run.taskId)) wanted.set(run.id, `${run.revision}:${run.state}:${run.currentStageId}:${run.totals.costUsd}`);
	for (const id of followed) {
		const held = read[id];
		const runId = (state.tasks[id] ?? (held === 'removed' ? undefined : held))?.runId;
		if (runId && !wanted.has(runId)) wanted.set(runId, '');
	}
	const versions = [...wanted].map(([id, version]) => `${id} ${version}`).sort().join('|');
	useEffect(() => {
		if (!state.loaded) return;
		for (const entry of versions.split('|')) {
			const [id, version = ''] = entry.split(' ');
			if (!id || versionsRead.current.get(id) === version) continue;
			versionsRead.current.set(id, version);
			void loadRun(id);
		}
	}, [loadRun, state.loaded, versions]);

	// A reset takes the task's runs and gates away, and no event names each of them.
	const resets = followed.map((id) => state.tasks[id]?.resetAt ?? '').join(' ');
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
	// Another part of the app may have read the harness before, and what was said then is not news here.
	const old = useRef<{ follows: boolean; id?: number }>({ follows: false });
	if (old.current.follows !== follows) old.current = { follows, id: state.announcement?.id };
	const heard = state.announcement && state.announcement.id !== old.current.id ? state.announcement.text : '';
	const about = heard.split(/[: ]/)[0];
	const announcement = work?.task.source.key === about || tasks.some(({ task }) => task?.source.key === about) ? heard : '';
	return { harness, tasks, work, announcement };
}
