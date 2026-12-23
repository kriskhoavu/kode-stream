import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { ChevronRight, Folder, FolderGit2 } from 'lucide-react';
import type { Route } from '../../app/router';
import type { ClaudeSession } from '../../lib/types';
import { byWorkspace, chatAge, claudeSessionTitle, claudeSources, claudeStates } from './chatDisplay';
import { HistoryGroup, Match, useMinute } from './HistoryGroup';
import type { ClaudeSessions } from './useClaudeSessions';

const otherFolders = '';

/** The left nav's Claude sessions, under Chats: the person's Claude Code conversations that Kode Stream did not start. */
export function ClaudeSessionsSection({ sessions: { list, open, setOpen }, query, openId, navigate }: { sessions: ClaudeSessions; /** What the search of the history asks for, in lower case. */ query: string; openId?: string; navigate: (route: Route) => void }) {
	const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
	const found = useMemo(() => (query ? list?.filter((session) => claudeSessionTitle(session).toLowerCase().includes(query)) : list), [list, query]);
	const tree = useMemo(() => claudeSessionTree(found ?? []), [found]);
	const fold = (ids: string[], fold: boolean) => setFolded((held) => { const next = new Set(held); for (const id of ids) { if (fold) next.add(id); else next.delete(id); } return next; });
	// The open session stays in sight: its group and the sessions above it unfold.
	const above = openId ? tree.above(openId).join(' ') : '';
	useEffect(() => { if (above) fold(above.split(' '), false); }, [above]);
	useMinute();

	if (query && !found?.length) return null;
	// A search shows what it found, also while the section is collapsed.
	const shown = open || query !== '';
	const isOpen = (id: string) => !folded.has(id) || query !== '';
	const rows = (sessions: ClaudeSession[], depth: number) => (
		<ul>{sessions.map((session) => {
			const started = tree.children.get(session.id);
			const title = claudeSessionTitle(session);
			return (
				<li key={session.id} className="claude-session-row" style={{ '--claude-depth': depth } as CSSProperties}>
					{started && <button type="button" className="claude-children-toggle" aria-expanded={isOpen(session.id)} aria-label={`Sessions started from ${title}`} title={`${started.length} started from this session`} onClick={() => fold([session.id], isOpen(session.id))}><ChevronRight className="chat-group-chevron" size={12} strokeWidth={2.4} aria-hidden="true" /></button>}
					<button type="button" className={session.id === openId ? 'chat-item active' : 'chat-item'} aria-current={session.id === openId ? 'page' : undefined} title={[title, session.directory].filter(Boolean).join('\n')} onClick={() => navigate({ name: 'claude-session', sessionId: session.id })}>
						<span className="chat-item-title"><Match title={title} query={query} /></span>
						<span className="chat-item-age">{chatAge(session.updatedAt)}</span>
						<span className="chat-item-task"><span className="claude-source">{claudeSources[session.source]}</span>{session.state && <span className={`claude-state is-${session.state}`}>{claudeStates[session.state]}</span>}</span>
					</button>
					{started && isOpen(session.id) && rows(started, depth + 1)}
				</li>
			);
		})}</ul>
	);
	return (
		<section className={shown ? 'claude-sessions is-open' : 'claude-sessions'} aria-label="Claude sessions">
			<button type="button" className="chat-group-head claude-sessions-head" aria-expanded={shown} onClick={() => setOpen(!shown)}>
				<ChevronRight className="chat-group-chevron" size={12} strokeWidth={2.4} aria-hidden="true" />
				<span className="nav-section-label">Claude sessions</span>
				{found && <span className="chat-group-count">{found.length}</span>}
			</button>
			{shown && found && <div className="chat-history-list">
				{found.length === 0 && <p className="chat-history-empty">No Claude session in the last 14 days</p>}
				{tree.groups.map((group) => (
					<HistoryGroup key={group.id} name={group.name} icon={group.id === otherFolders ? <Folder size={13} aria-hidden="true" /> : <FolderGit2 size={13} aria-hidden="true" />} count={group.count} open={isOpen(groupKey(group.id))} onFold={(next) => fold([groupKey(group.id)], next)}>
						{rows(group.sessions, 0)}
					</HistoryGroup>
				))}
			</div>}
		</section>
	);
}

// A group folds under its own key, so a workspace's id cannot meet a session's.
const groupKey = (id: string) => `group:${id}`;

export interface ClaudeSessionTree {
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
		if (parent) children.set(parent.id, [...(children.get(parent.id) ?? []), session]);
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
