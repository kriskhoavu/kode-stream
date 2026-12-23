import { useEffect, useMemo, useState } from 'react';
import { pathForRoute } from '../../app/router';
import type { ClaudeTurn, HarnessTask, ItemSummary } from '../../lib/types';
import { api } from '../../shared/api';
import { keysIn, type KeyLinks } from '../ai-session/keyLinks';
import { itemJoinKey, syntheticItemPrefix, taskJoinKey } from '../workstream/harnessJoin';

/** The item pages of the keys that the answers name: the chat's own tasks, and the plans and tasks of its workspace. */
export function useKeyLinks({ turns = [], live = [], own, workspaceId, tasksOn, onOpen }: { turns?: ClaudeTurn[]; live?: ClaudeTurn[]; own: HarnessTask[]; /** The linked workspace. */ workspaceId?: string; /** The server serves the harness. */ tasksOn: boolean; onOpen: (itemId: string) => void }): KeyLinks {
	const [held, setHeld] = useState<{ workspaceId: string; plans: ItemSummary[]; tasks: HarnessTask[] }>();
	const settled = useMemo(() => turns.flatMap(answerKeys), [turns]);
	const named = [...new Set([...settled, ...live.flatMap(answerKeys)])].sort().join(' ');
	const created = own.map((task) => task.id).join(' ');
	// A key that is new in the conversation may be new in the workspace too, and a task that was removed has no page.
	useEffect(() => {
		if (!workspaceId || !named) return;
		const controller = new AbortController();
		const { signal } = controller;
		void Promise.all([
			api.items(new URLSearchParams({ workspaceId }), signal).catch(() => []),
			tasksOn ? api.harnessTasks(signal).catch(() => []) : []
		]).then(([plans, tasks]) => { if (!signal.aborted) setHeld({ workspaceId, plans, tasks: tasks.filter((task) => task.workspaceId === workspaceId) }); });
		return () => controller.abort();
	}, [created, named, tasksOn, workspaceId]);

	return useMemo(() => {
		const pages = new Map<string, string>();
		const here = held && held.workspaceId === workspaceId ? held : undefined;
		for (const task of here?.tasks ?? []) pages.set(taskJoinKey(task), `${syntheticItemPrefix}${task.id}`);
		// A plan's page shows its task too. The checkout's plan wins over the same plan on another branch.
		for (const plan of [...(here?.plans ?? [])].sort((a, b) => Number(a.sourceMode !== 'snapshot') - Number(b.sourceMode !== 'snapshot'))) pages.set(itemJoinKey(plan), plan.id);
		// A key of the chat's own task means that task, also when the chat has moved to another workspace.
		for (const task of own) if (task.workspaceId !== workspaceId || !pages.has(taskJoinKey(task))) pages.set(taskJoinKey(task), `${syntheticItemPrefix}${task.id}`);
		return { find: (key) => pages.get(key.toUpperCase()), href: (itemId) => pathForRoute({ name: 'item', itemId }), open: onOpen };
	}, [held, onOpen, own, workspaceId]);
}

function answerKeys(turn: ClaudeTurn): string[] {
	return turn.role === 'assistant' ? keysIn(turn.text) : [];
}
