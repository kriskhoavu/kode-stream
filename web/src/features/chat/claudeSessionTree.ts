import { byWorkspace } from './chatDisplay';
import type { Conversation } from './conversations';

interface ConversationTree {
	/** Each workspace that has a conversation, by name, then No workspace. A group holds what no listed session started. */
	groups: { id: string; name: string; conversations: Conversation[]; /** With the sessions started from them. */ count: number }[];
	/** The sessions that a session started, the last active first, by the key of that session. */
	children: Map<string, Conversation[]>;
}

/**
 * Conversations by workspace. A Claude session that another one started stands under it, in that one's group, as
 * Claude Desktop shows it. The list comes last active first, and a session with a newer one under it takes that one's place.
 */
export function conversationTree(list: Conversation[]): ConversationTree {
	const byKey = new Map(list.map((conversation) => [conversation.key, conversation]));
	const parentOf = ({ parentKey }: Conversation) => (parentKey ? byKey.get(parentKey) : undefined);
	const children = new Map<string, Conversation[]>();
	const roots: Conversation[] = [];
	const count = new Map<string, number>();
	for (const conversation of list) {
		const parent = parentOf(conversation);
		let root = conversation;
		// The server sends no loop. A step count keeps a broken list from hanging the page.
		for (let up = parent, steps = 0; up && steps < list.length; up = parentOf(up), steps++) root = up;
		if (!count.has(root.key)) roots.push(root);
		count.set(root.key, (count.get(root.key) ?? 0) + 1);
		if (!parent) continue;
		const started = children.get(parent.key);
		if (started) started.push(conversation);
		else children.set(parent.key, [conversation]);
	}
	const { linked, free } = byWorkspace(roots);
	const total = (items: Conversation[]) => items.reduce((sum, root) => sum + (count.get(root.key) ?? 1), 0);
	const groups = linked.map(({ id, name, items }) => ({ id, name, conversations: items, count: total(items) }));
	if (free.length > 0) groups.push({ id: '', name: 'No workspace', conversations: free, count: total(free) });
	return { groups, children };
}
