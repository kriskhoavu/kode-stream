import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, FolderGit2, MessageSquare, Unlink } from 'lucide-react';
import { useMenuPopover } from '../../components/overlay';
import { sourcePaths } from '../../lib/sources';
import type { ChatLevel, WorkspaceConfig } from '../../lib/types';
import { LevelIcon } from './ChatLevelPicker';
import { chatLevel } from './chatLevels';

/** The workspace of a chat, as a button that links, changes or removes it. */
export function ChatWorkspaceChip({ workspace, level, workspaces, disabled, onChange }: {
	/** Unset for a chat in No Workspace. */
	workspace?: { id: string; name: string };
	/** What the chat may do in that workspace. */
	level: ChatLevel;
	workspaces: WorkspaceConfig[];
	disabled: boolean;
	/** Null removes the link. */
	onChange: (workspaceId: string | null) => void;
}) {
	const [open, setOpen] = useState(false);
	const [changed, setChanged] = useState(false);
	const chip = useRef<HTMLButtonElement>(null);
	const shown = useRef(workspace?.id);
	const close = useCallback(() => {
		if (menu.current?.contains(document.activeElement)) chip.current?.focus();
		setOpen(false);
	}, []);
	const menu = useMenuPopover(open, close);

	// The agent can change the link while the person reads, so the chip shows that it changed.
	useEffect(() => {
		if (shown.current === workspace?.id) return;
		shown.current = workspace?.id;
		setChanged(true);
	}, [workspace?.id]);

	const choose = (workspaceId: string | null) => {
		close();
		if (workspaceId !== (workspace?.id ?? null)) onChange(workspaceId);
	};
	const { label, does } = chatLevel(level);
	const name = workspace?.name ?? 'No workspace';
	// The server owns a hosted workspace, and refuses a link to it.
	const linkable = workspaces.filter((candidate) => candidate.accessMode !== 'hosted');
	return (
		<div className="chat-workspace-wrapper" ref={menu}>
			<button ref={chip} type="button" className={['workspace-title chat-workspace', workspace ? 'is-linked' : '', changed ? 'is-changed' : ''].filter(Boolean).join(' ')} aria-label={`Workspace for this chat: ${name}`} aria-haspopup="menu" aria-expanded={open} disabled={disabled} title={workspace ? `This chat is linked to ${name}` : 'Link a workspace'} onClick={() => setOpen((shown) => !shown)} onAnimationEnd={() => setChanged(false)}>
				{workspace ? <FolderGit2 size={16} aria-hidden="true" /> : <MessageSquare size={16} aria-hidden="true" />}
				<span className="chat-workspace-name">{name}</span>
				{workspace && <span className="chat-workspace-mode"><LevelIcon level={level} /><span>{label}</span></span>}
				<ChevronDown className={open ? 'workspace-title-chevron open' : 'workspace-title-chevron'} size={14} aria-hidden="true" />
			</button>
			{open && <div className="workspace-menu" role="menu" aria-label="Workspace for this chat">
				<div className="workspace-menu-header"><strong>Workspace for this chat</strong><span>{linkable.length} workspace{linkable.length === 1 ? '' : 's'}</span></div>
				<div className="workspace-menu-list">
					{linkable.map((candidate) => {
						const current = candidate.id === workspace?.id;
						return <button key={candidate.id} type="button" role="menuitemradio" aria-checked={current} className={current ? 'workspace-menu-item chat-workspace-item active' : 'workspace-menu-item chat-workspace-item'} title={candidate.path} onClick={() => choose(candidate.id)}>
							<FolderGit2 size={16} aria-hidden="true" />
							<span><strong>{candidate.name}</strong><small>{candidate.baselineBranch} · {sourcePaths(candidate).join(', ') || 'plans'}</small></span>
							{current && <Check size={15} aria-hidden="true" />}
						</button>;
					})}
					{linkable.length === 0 && <span className="workspace-menu-empty">No workspace to link</span>}
				</div>
				{workspace && <button type="button" role="menuitem" className="workspace-menu-add" onClick={() => choose(null)}><Unlink size={15} aria-hidden="true" />Remove the link</button>}
				<p className="chat-workspace-note"><LevelIcon level={level} size={13} />{workspace ? `${label}: ${does}` : 'Without a workspace, a chat has no files.'}</p>
			</div>}
		</div>
	);
}
