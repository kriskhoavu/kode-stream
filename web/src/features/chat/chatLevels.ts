import type { ChatLevel, WorkspaceConfig } from '../../lib/types';

/** The levels in the order a person picks them, each with what a chat at that level does. */
export const chatLevels: { level: ChatLevel; label: string; does: string }[] = [
	{ level: 'read', label: 'Read only', does: 'It reads the plans, the wiki and the code, and changes nothing.' },
	{ level: 'ask', label: 'Ask before edits', does: 'It asks you before each edit, and before each command that may change something.' },
	{ level: 'edit', label: 'Edit', does: 'It edits the files of the checkout, and asks you before other commands.' },
	{ level: 'plan', label: 'Plan', does: 'It reads, writes its plan in the answer, and changes nothing.' }
];

export function chatLevel(level: ChatLevel) {
	return chatLevels.find((known) => known.level === level) ?? chatLevels[0];
}

/** What decides which levels a chat may have. */
export interface LevelPlace {
	/** Unset for a chat in No Workspace. */
	workspace?: Pick<WorkspaceConfig, 'accessMode'>;
	/** The server lets a person start an agent on a checkout. */
	mayEdit: boolean;
	/** The chat's turn runs. */
	answering?: boolean;
}

/** Why a chat may not change to a level, or nothing when it may. The server decides, and refuses the same. */
export function levelRefusal(level: ChatLevel, { workspace, mayEdit, answering }: LevelPlace): string | undefined {
	if (answering) return 'Wait for the answer, or stop it.';
	if (level === 'read') return undefined;
	if (!mayEdit) return 'A chat only reads on this server.';
	if (!workspace) return 'Link a workspace first.';
	return workspace.accessMode === 'hosted' ? 'The server owns this workspace, so a chat only reads it.' : undefined;
}

/** The level of a chat that does not exist yet: what the person picked, or the usual one, as far as its place allows. */
export function newChatLevel(picked: ChatLevel | undefined, place: LevelPlace): ChatLevel {
	const level = picked ?? 'ask';
	return levelRefusal(level, place) ? 'read' : level;
}
