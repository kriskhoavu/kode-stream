import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Bot, GitCompare, Hand, Maximize2, MessageSquare, TerminalSquare } from 'lucide-react';
import type { ItemView } from '../../app/router';
import type { EmbeddedAISessionState, WorkspaceConfig } from '../../lib/types';
import { api } from '../../shared/api';
import { chatStateLabels, chatWindowTitle } from '../chat/chatDisplay';
import type { Chats } from '../chat/useChats';
import { SessionChangesPanel } from '../sessions/SessionChangesPanel';
import { EmbeddedTerminal, TerminalHeader } from './EmbeddedTerminal';
import { providerLabel, sessionName } from './providerDisplay';
import { drawnMode, fitPlace, fitSideWidth, resizePlace, type ResizeCorner, type WindowMode, type WindowShape } from './sessionWindowShape';
import { chatRecordId, closeWindowChat, closeWindowSession, connectSession, endWindowPulse, fitSessionWindow, frontTab, restoreSessionWindow, saveWindowShape, selectWindowSession, setChatPlace, setSessionActivity, setSessionState, setWindowMode, setWindowShape, useSessionWindow, type WindowSession } from './terminalSessions';
import './sessionWindow.css';

const ChatWindow = lazy(() => import('../chat/ChatWindow').then((module) => ({ default: module.ChatWindow })));

const pulseMs = 900;
const corners: { corner: ResizeCorner; label: string }[] = [
	{ corner: 'nw', label: 'top left' },
	{ corner: 'ne', label: 'top right' },
	{ corner: 'sw', label: 'bottom left' },
	{ corner: 'se', label: 'bottom right' }
];

/** What the window needs of the application to show chats. */
export interface WindowChats {
	chats: Chats;
	/** The chats that the panes of the Chat page show. */
	pageChats: string[];
	/** Opens a chat on the Chat page, with the run of its request when the person asked for that. */
	onOpenPage: (chatId: string, run?: boolean) => void;
	onOpenItem: (itemId: string, view?: ItemView) => void;
}

// SessionWindow draws a session live: a terminal and what it changed, or a chat. It leaves out the chats that
// the Chat page shows and the terminal that a Canvas node shows, so each is in one place. Every other place shows a SessionRow,
// which points here. It is mounted once, beside the pages, so it stays while a person moves between them.
export function SessionWindow({ workspaces, chat }: { workspaces: WorkspaceConfig[]; /** Unset on a server without chats. */ chat?: WindowChats }) {
	const held = useSessionWindow();
	const { sessions, chats, pageChats, pulse, shape } = held;
	const [changesOpen, setChangesOpen] = useState<Record<string, boolean>>({});
	const checkpointed = useRef(new Set<string>());
	const stopDragRef = useRef<(() => void) | null>(null);
	const workspaceNames = useMemo(() => new Map(workspaces.map((workspace) => [workspace.id, workspace.name])), [workspaces]);

	// The page and the window change together, so a chat is never drawn twice.
	useLayoutEffect(() => setChatPlace(chat?.pageChats ?? [], chat?.onOpenPage));
	useEffect(() => {
		restoreSessionWindow();
		window.addEventListener('resize', fitSessionWindow);
		return () => {
			window.removeEventListener('resize', fitSessionWindow);
			stopDragRef.current?.();
		};
	}, []);

	useEffect(() => {
		if (!pulse) return;
		const timer = window.setTimeout(endWindowPulse, pulseMs);
		return () => window.clearTimeout(timer);
	}, [pulse]);

	const front = frontTab(held);
	if (!front) return null;
	const windowChats = chats.filter((chatId) => !pageChats.includes(chatId)).map((chatId) => ({ chatId, tab: chatRecordId(chatId), known: chat?.chats.list?.find((candidate) => candidate.id === chatId) }));
	const activeChat = windowChats.find(({ tab }) => tab === front);
	const active = sessions.find(({ record }) => record.id === front);
	const open = sessions.length + windowChats.length;
	const minimized = shape.mode === 'minimized';
	const drawn = drawnMode(shape);
	const terminalMode = drawn === 'minimized' ? 'floating' : drawn;
	const showsChanges = Boolean(changesOpen[front]);

	const drag = (startX: number, startY: number, change: (deltaX: number, deltaY: number) => Partial<WindowShape>) => {
		stopDragRef.current?.();
		stopDragRef.current = followPointer((event) => setWindowShape(change(event.clientX - startX, event.clientY - startY), false), () => {
			stopDragRef.current = null;
			saveWindowShape();
		});
	};
	const beginMove = (x: number, y: number) => drag(x, y, (deltaX, deltaY) => ({ place: fitPlace({ ...shape.place, x: shape.place.x + deltaX, y: shape.place.y + deltaY }) }));
	const beginResize = (corner: ResizeCorner, x: number, y: number) => drag(x, y, (deltaX, deltaY) => ({ place: fitPlace(resizePlace(shape.place, corner, deltaX, deltaY)) }));
	const beginSideResize = (x: number) => drag(x, 0, (deltaX) => ({ sideWidth: fitSideWidth(shape.sideWidth - deltaX) }));
	const controls = {
		mode: terminalMode,
		onStartMove: beginMove,
		onToggleDockMode: () => setWindowMode(shape.mode === 'side_panel' ? 'floating' : 'side_panel'),
		onToggleMinimize: () => setWindowMode('minimized'),
		onToggleMaximize: () => setWindowMode(shape.mode === 'maximized' ? shape.expandedMode : 'maximized')
	};
	const stateChanged = ({ record }: WindowSession, state: EmbeddedAISessionState, exitCode?: number) => {
		setSessionState(record.id, state, exitCode);
		if (state === 'starting' || state === 'running' || checkpointed.current.has(record.id)) return;
		if (!workspaces.find((workspace) => workspace.id === record.workspaceId)?.runtime) return;
		checkpointed.current.add(record.id);
		void api.ingestVerificationCheckpoint(record.workspaceId, {
			eventType: 'session_completed',
			profile: 'smoke',
			provider: record.provider,
			sessionId: record.id,
			terminalMode: 'embedded'
		});
	};

	return <>
		{minimized && <button className="embedded-terminal-minimized" type="button" aria-label={`Restore the window, ${open} open session${open === 1 ? '' : 's'}${activeChat?.known?.state === 'asking' ? ', it needs you' : ''}`} onClick={() => setWindowMode(shape.expandedMode)}><span className="embedded-terminal-minimized-icon"><Bot size={17} /><i aria-hidden="true" /></span><span><strong>{active ? sessionLabel(active) : chatWindowTitle(activeChat?.known)}</strong><small>{active ? workspaceContext(active, workspaceNames) : activeChat?.known && chatStateLabels[activeChat.known.state]} · {open} open</small></span><Maximize2 size={17} /></button>}
		<div className={`embedded-terminal-backdrop terminal-mode-${shape.mode}`} hidden={minimized}>
			<section className={`embedded-terminal-shell embedded-terminal-shell-${drawn}${pulse ? ' session-window-pulse' : ''}`} aria-label="Session window" style={shellStyle(drawn, shape)}>
				<div className="session-window-bar">
					<nav className="embedded-terminal-tabs" aria-label="Open sessions">{sessions.map((session) => <button key={session.record.id} type="button" className={session === active ? 'active' : ''} aria-current={session === active ? 'true' : undefined} onClick={() => selectWindowSession(session.record.id)}><Bot size={14} /> {sessionLabel(session)}<small>{workspaceName(session, workspaceNames)}</small></button>)}{windowChats.map(({ tab, known }) => <button key={tab} type="button" className={tab === front ? 'active' : ''} aria-current={tab === front ? 'true' : undefined} onClick={() => selectWindowSession(tab)}>{known?.state === 'asking' ? <Hand size={14} className="session-window-waits" role="img" aria-label="Needs you" /> : <MessageSquare size={14} />} {chatWindowTitle(known)}<small>{known?.workspace?.name}</small></button>)}</nav>
					{active && <div className="session-window-views" role="tablist" aria-label="Session view">
						{([[false, 'Terminal', TerminalSquare], [true, 'Changes', GitCompare]] as const).map(([changes, label, Icon]) => <button key={label} type="button" role="tab" aria-selected={showsChanges === changes} className={showsChanges === changes ? 'active' : ''} onClick={() => setChangesOpen((current) => ({ ...current, [front]: changes }))}><Icon size={14} /> {label}</button>)}
					</div>}
				</div>
				{sessions.map((session) => {
					const { record, result, error } = session;
					const visible = session === active;
					const title = `${providerLabel(record.provider)} terminal`;
					const subtitle = workspaceContext(session, workspaceNames);
					const cover = visible && !minimized && showsChanges ? <SessionChangesPanel session={record} /> : undefined;
					if (result) return <EmbeddedTerminal key={record.id} initial={result} visible={visible} title={title} subtitle={subtitle} {...controls} cover={cover} onClose={() => closeWindowSession(record.id)} onTitle={(next) => setSessionActivity(record.id, next)} onStateChange={(state, exitCode) => stateChanged(session, state, exitCode)} />;
					return <section key={record.id} className={`embedded-terminal-panel${visible ? ' active' : ''}`} aria-label={title} aria-hidden={!visible}>
						<TerminalHeader title={title} subtitle={subtitle} status={error ? 'Not connected' : 'Connecting to terminal…'} {...controls} onClose={error ? () => closeWindowSession(record.id) : undefined} />
						{cover ? <div className="embedded-terminal-cover">{cover}</div> : <div className="session-window-connecting">{error && <><p className="error" role="alert">{error}</p><button type="button" className="secondary" onClick={() => void connectSession(record.id)}>Retry connection</button></>}</div>}
					</section>;
				})}
				{activeChat && chat && <Suspense fallback={<section className="embedded-terminal-panel active" aria-busy="true" />}><ChatWindow key={front} chatId={activeChat.chatId} chats={chat.chats} workspaces={workspaces} controls={controls} onOpenPage={() => chat.onOpenPage(activeChat.chatId)} onOpenRun={() => chat.onOpenPage(activeChat.chatId, true)} onOpenItem={chat.onOpenItem} onClose={() => closeWindowChat(activeChat.chatId)} /></Suspense>}
				{drawn === 'side_panel' && <button className="embedded-terminal-side-resize" type="button" aria-label="Resize the docked window" onPointerDown={(event) => { event.preventDefault(); beginSideResize(event.clientX); }} />}
				{drawn === 'floating' && corners.map(({ corner, label }) => <button key={corner} className={`embedded-terminal-resize embedded-terminal-resize-${corner}`} type="button" aria-label={`Resize the window from the ${label} corner`} onPointerDown={(event) => { event.preventDefault(); beginResize(corner, event.clientX, event.clientY); }} />)}
			</section>
		</div>
	</>;
}

function shellStyle(mode: WindowMode, { place, sideWidth }: WindowShape) {
	if (mode === 'side_panel') return { width: `${sideWidth}px` };
	if (mode === 'maximized') return { inset: '0', width: '100vw', height: '100dvh' };
	return { left: `${place.x}px`, top: `${place.y}px`, width: `${place.width}px`, height: `${place.height}px` };
}

function followPointer(onMove: (event: PointerEvent) => void, onEnd: () => void): () => void {
	const stop = () => {
		window.removeEventListener('pointermove', onMove);
		window.removeEventListener('pointerup', stop);
		window.removeEventListener('pointercancel', stop);
		onEnd();
	};
	window.addEventListener('pointermove', onMove);
	window.addEventListener('pointerup', stop);
	window.addEventListener('pointercancel', stop);
	return stop;
}

function sessionLabel({ record, result }: WindowSession) {
	return sessionName(record, result?.session.itemIdentifier);
}

function workspaceContext(session: WindowSession, workspaceNames: Map<string, string>) {
	const item = session.result?.session.itemIdentifier ?? session.result?.session.itemTitle;
	return [workspaceName(session, workspaceNames), item].filter(Boolean).join(' · ');
}

function workspaceName({ record }: WindowSession, workspaceNames: Map<string, string>) {
	return workspaceNames.get(record.workspaceId) ?? record.workspaceId;
}
