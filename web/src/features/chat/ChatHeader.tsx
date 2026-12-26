import { useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { ChevronDown, Pencil, Trash2 } from 'lucide-react';
import { chatRoute, claudeSessionKey, pathForRoute } from '../../app/router';
import type { Chat, WorkspaceConfig } from '../../lib/types';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ModalLayer } from '../../components/ModalLayer';
import { useModalDialog } from '../../components/overlay';
import { useDismiss } from '../../components/useDismiss';
import { useToast } from '../../components/Toasts';
import { isPlainClick } from '../ai-session/keyLinks';
import { useCapability } from '../../app/runtimeCapabilities';
import { ChatWorkspaceChip } from './ChatWorkspaceChip';
import { newChatLevel } from './chatLevels';
import { chatTitle, claudeSources } from './chatDisplay';
import { PaneHeader } from './PaneHeader';
import type { Chats } from './useChats';

const maxTitle = 80;

/** The header of a chat's pane: its title, what can be done to it, and its workspace. */
export function ChatHeader({ chatId, chat, chats, workspaces, onDeleted, onOpenSession, tools, onClose }: { /** Unset for a new chat. */ chatId?: string; /** Unset until the list is read. */ chat?: Chat; chats: Pick<Chats, 'rename' | 'link' | 'remove' | 'picked' | 'pick' | 'pickedLevel'>; workspaces: WorkspaceConfig[]; onDeleted: () => void; /** Opens the Claude session that the chat continues. */ onOpenSession: (sessionId: string) => void; tools?: ReactNode; onClose?: () => void }) {
	const [menu, setMenu] = useState(false);
	const [dialog, setDialog] = useState<'rename' | 'delete'>();
	const [busy, setBusy] = useState(false);
	const menuRef = useRef<HTMLDivElement>(null);
	const toast = useToast();
	const title = chatId && !chat ? 'Chat' : chatTitle(chat);
	const picked = workspaces.find((workspace) => workspace.id === chats.picked);
	const level = newChatLevel(chats.pickedLevel, { workspace: picked, mayEdit: useCapability('ai') });
	useDismiss(menuRef, menu, () => setMenu(false));

	const ask = (next: 'rename' | 'delete') => { setMenu(false); setDialog(next); };
	const run = async (work: () => Promise<void>, failed: string) => {
		setBusy(true);
		try {
			await work();
			setDialog(undefined);
		} catch (error) {
			toast({ title: failed, description: error instanceof Error ? error.message : undefined, tone: 'error' });
		} finally {
			setBusy(false);
		}
	};

	const link = (workspaceId: string | null) => {
		if (chatId) void run(() => chats.link(chatId, workspaceId), 'The link was not changed');
		else chats.pick(workspaceId ?? undefined);
	};

	return (
		<PaneHeader origin="ks" tools={tools} onClose={onClose}>
			<div className="chat-head-text">
				{/* The title of a chat is the button of its actions: one thing to read and to press. */}
				{chat
					? <div className="chat-menu-wrapper" ref={menuRef}>
						<h1 className="has-menu"><button type="button" className="chat-title" title={`${title}: rename or delete`} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((open) => !open)}><span>{title}</span><ChevronDown size={15} aria-hidden="true" /></button></h1>
						{menu && <div className="profile-menu chat-menu" role="menu" aria-label="Chat actions">
							<button type="button" role="menuitem" className="profile-menu-item" onClick={() => ask('rename')}><Pencil size={15} /><span>Rename</span></button>
							<button type="button" role="menuitem" className="profile-menu-item is-danger" onClick={() => ask('delete')}><Trash2 size={15} /><span>Delete</span></button>
						</div>}
					</div>
					: <h1 title={title}>{title}</h1>}
				{chat?.origin && <OriginLine origin={chat.origin} onOpen={onOpenSession} />}
			</div>
			<ChatWorkspaceChip workspace={chatId ? chat?.workspace : picked} level={chatId ? chat?.level ?? 'read' : level} workspaces={workspaces} disabled={busy || Boolean(chatId && !chat)} onChange={link} />
			{chat && dialog === 'rename' && <RenameDialog title={chat.title} busy={busy} onCancel={() => setDialog(undefined)} onRename={(title) => void run(() => chats.rename(chat.id, title), 'The chat was not renamed')} />}
			{chat && dialog === 'delete' && <ConfirmDialog danger title="Delete this chat?" message={`“${title}” and its text are removed. This cannot be undone.${chat.tasks?.length ? ' The requests it created stay on the board.' : ''}`} confirmLabel={busy ? 'Deleting…' : 'Delete'} busy={busy} onCancel={() => setDialog(undefined)} onConfirm={() => void run(async () => { await chats.remove(chat.id); onDeleted(); }, 'The chat was not deleted')} />}
		</PaneHeader>
	);
}

function OriginLine({ origin, onOpen }: { origin: NonNullable<Chat['origin']>; onOpen: (sessionId: string) => void }) {
	const open = (event: MouseEvent) => {
		if (!isPlainClick(event)) return;
		event.preventDefault();
		onOpen(origin.session);
	};
	return <p className="chat-origin"><a href={pathForRoute(chatRoute(claudeSessionKey(origin.session)))} onClick={open}>Continued from a Claude session</a><span className="claude-source">{claudeSources[origin.source]}</span></p>;
}

function RenameDialog({ title, busy, onCancel, onRename }: { title: string; busy: boolean; onCancel: () => void; onRename: (title: string) => void }) {
	const [value, setValue] = useState(title);
	const dialog = useModalDialog(onCancel, !busy);
	const next = value.trim();
	const submit = (event: FormEvent) => {
		event.preventDefault();
		if (next === title) onCancel();
		else if (next) onRename(next);
	};
	return (
		<ModalLayer><div className="confirm-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
			<section ref={dialog.ref} className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby={dialog.titleId}>
				<form className="chat-rename" onSubmit={submit}>
					<h2 id={dialog.titleId}>Rename this chat</h2>
					<input data-autofocus aria-label="Title" maxLength={maxTitle} value={value} onFocus={(event) => event.target.select()} onChange={(event) => setValue(event.target.value)} />
					<footer>
						<button className="ghost" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
						<button className="primary" type="submit" disabled={busy || !next}>Rename</button>
					</footer>
				</form>
			</section>
		</div></ModalLayer>
	);
}
