import type { ClaudeSession } from '../../lib/types';
import { byWorkspace } from './chatDisplay';

/** The id of the group for the sessions outside every workspace. */
export const otherFolders = '';

/** A group folds under its own key, so a workspace's id cannot meet a session's. */
export const groupKey = (id: string) => `group:${id}`;
export const isGroupKey = (key: string) => key.startsWith('group:');

interface ClaudeSessionTree {
	/** Each workspace that has a session, by name, then Other folders. A group holds the sessions that no listed session started. */
	groups: { id: string; name: string; sessions: ClaudeSession[]; /** With the sessions started from them. */ count: number }[];
	/** The sessions that a session started, the last active first. */
	children: Map<string, ClaudeSession[]>;
	/** What must be unfolded to see a session: its group's key and the sessions above it. */
	above: (id: string) => string[];
}

/**
 * Sessions as Claude Desktop shows them: one started from another stands under it, in that one's group. The sessions
 * come last active first, and a session with a newer one under it keeps that place.
 */
export function claudeSessionTree(sessions: ClaudeSession[]): ClaudeSessionTree {
	const byId = new Map(sessions.map((session) => [session.id, session]));
	const parentOf = (session: ClaudeSession) => (session.parentId && session.parentId !== session.id ? byId.get(session.parentId) : undefined);
	// The server sends no loop. A step count keeps a broken list from hanging the page.
	const path = (session: ClaudeSession) => {
		const up = [session];
		for (let parent = parentOf(session); parent && up.length <= sessions.length; parent = parentOf(parent)) up.push(parent);
		return up;
	};
	const children = new Map<string, ClaudeSession[]>();
	const roots: ClaudeSession[] = [];
	const count = new Map<string, number>();
	for (const session of sessions) {
		const up = path(session);
		const root = up[up.length - 1];
		if (!count.has(root.id)) roots.push(root);
		count.set(root.id, (count.get(root.id) ?? 0) + 1);
		const parent = up[1];
		if (!parent) continue;
		const started = children.get(parent.id);
		if (started) started.push(session);
		else children.set(parent.id, [session]);
	}
	const { linked, free } = byWorkspace(roots);
	const total = (items: ClaudeSession[]) => items.reduce((sum, root) => sum + (count.get(root.id) ?? 1), 0);
	const groups = linked.map(({ id, name, items }) => ({ id, name, sessions: items, count: total(items) }));
	if (free.length > 0) groups.push({ id: otherFolders, name: 'Other folders', sessions: free, count: total(free) });
	const above = (id: string) => {
		const session = byId.get(id);
		if (!session) return [];
		const up = path(session);
		return [groupKey(up[up.length - 1].workspace?.id ?? otherFolders), ...up.slice(1).map((parent) => parent.id)];
	};
	return { groups, children, above };
}
