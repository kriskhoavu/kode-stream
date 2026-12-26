import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PanelRight, PanelRightClose, StickyNote } from 'lucide-react';
import type { ItemView } from '../../app/router';
import type { WorkspaceConfig } from '../../lib/types';
import { readPreference, writePreference } from '../../shared/preferences/store';
import { startPending } from '../harness/harnessState';
import { ChatConversation } from './ChatConversation';
import { ChatHeader } from './ChatHeader';
import { streamOpenKey } from './ChatHeadlessBar';
import { ChatStreamPanel } from './ChatStreamPanel';
import type { TaskStream } from './TaskCard';
import { useChatNotes } from './useChatNotes';
import type { Chats } from './useChats';
import { useChatStreamWidth } from './useChatStreamWidth';
import { useChatView } from './useChatView';

// Below this width the panel covers the conversation, so it opens only when the person asks.
const besideQuery = '(min-width: 901px)';

/** A pane with one chat, or with a new one that the server learns about with its first message. */
export function ChatPane({ chatId, chats, workspaces, alone, inFocus, showsRun = false, onCreated, onNew, onOpenItem, onOpenSession, onDeleted, onClose }: {
	chatId?: string;
	chats: Chats;
	workspaces: WorkspaceConfig[];
	/** The page has no other pane, so the Agent Stream panel has room beside the conversation. */
	alone: boolean;
	inFocus: boolean;
	/** The person asked for the run of the chat's request when they opened it. */
	showsRun?: boolean;
	onCreated: (chatId: string) => void;
	onNew: () => void;
	onOpenItem: (itemId: string, view?: ItemView) => void;
	onOpenSession: (sessionId: string) => void;
	onDeleted: () => void;
	onClose?: () => void;
}) {
	const view = useChatView({ chatId, chats, workspaces, onOpenItem, onCreated });
	const { chat, conversation, chatTasks, own, places } = view;
	// The Agent Stream panel shows the run of one request, or of the chat's card. It opens beside the conversation and the choice is kept.
	const [stream, setStream] = useState<{ open: boolean; taskId?: string }>(() => ({
		open: showsRun || readPreference<boolean>(streamOpenKey, (value) => (typeof value === 'boolean' ? value : undefined), true) && (typeof window.matchMedia !== 'function' || window.matchMedia(besideQuery).matches)
	}));
	// The card's task has its run here too. While that run only starts, the panel shows it when the person asked for it.
	const cardTask = chatTasks.work?.task;
	const ran = useMemo(() => {
		const tasks = own.some((task) => task.id === cardTask?.id) || !cardTask ? own : [...own, cardTask];
		return tasks.filter((task) => task.runId || (task.id === cardTask?.id && task.id === stream.taskId && startPending(task)));
	}, [cardTask, own, stream.taskId]);
	// Without a choice, the panel shows the run that waits for the person, then one at work, then the newest.
	const shown = ran.find((task) => task.id === stream.taskId) ?? ran.find((task) => task.needsYou) ?? ran.find((task) => task.state === 'running') ?? ran.at(-1);
	// The panel is a board: the run stands on it, and the chat's notes go around it. A chat with neither opens it when
	// the person asks.
	const notes = useChatNotes(chatId);
	const [asked, setAsked] = useState(showsRun);
	// Beside another pane the panel covers this one, so it takes a new request, and it closes when the focus leaves.
	const covers = !alone;
	const held = useRef({ covers, inFocus });
	useEffect(() => {
		const { covers: covered, inFocus: had } = held.current;
		held.current = { covers, inFocus };
		if ((covers && !covered) || (covers && had && !inFocus)) setAsked(false);
	}, [covers, inFocus]);
	const panelOpen = Boolean(chatId) && (covers ? asked && inFocus : stream.open && (Boolean(shown) || notes.notes.length > 0 || asked));
	const shownId = panelOpen ? shown?.id : undefined;
	const showStream = useCallback((open: boolean, taskId?: string) => {
		// The kept choice is the one for a chat that has the page alone.
		if (!covers) writePreference(streamOpenKey, open);
		setStream((current) => ({ open: covers ? current.open : open, taskId: taskId ?? current.taskId }));
		if (open || covers) setAsked(open);
	}, [covers]);
	const streamWidth = useChatStreamWidth(showStream);
	const taskStream = useMemo<TaskStream>(() => ({ shownId, toggle: (taskId) => showStream(taskId !== shownId, taskId), show: (taskId) => showStream(true, taskId) }), [shownId, showStream]);

	const missing = conversation.status === 'missing';
	const panelName = shown ? 'Agent Stream' : 'Notes';
	// One switch shows and hides the panel. Its light is green while a click shows the panel, and red while a click hides it.
	const light = `hx-tone-${panelOpen ? 'stopped' : 'done'}`;
	const Side = panelOpen ? PanelRightClose : PanelRight;
	// A narrow pane draws no label, so the switch names itself.
	const noteCount = notes.notes.length === 0 ? '' : notes.notes.length === 1 ? '1 note' : `${notes.notes.length} notes`;
	return <>
		<ChatHeader chatId={chatId} chat={chat} chats={chats} workspaces={workspaces} onDeleted={onDeleted} onOpenSession={onOpenSession} onClose={onClose} tools={chatId && !missing && <span className="chat-stream-bar hx">
			<button type="button" className="secondary hx-small-button" aria-expanded={panelOpen} aria-label={noteCount ? `${panelName} ${noteCount}` : panelName} title={`${panelOpen ? 'Hide' : 'Show'} the ${shown ? 'Agent Stream' : 'notes'}`} onClick={() => showStream(!panelOpen)}>
				{shown ? <i className={`hx-swatch ${light}`} aria-hidden="true" /> : <StickyNote className={`chat-stream-light ${light}`} size={14} aria-hidden="true" />}<span>{panelName}</span>{notes.notes.length > 0 && <>{' '}<b className="chat-stream-count" aria-hidden="true">{notes.notes.length}</b></>}<Side size={14} aria-hidden="true" />
			</button>
		</span>} />
		{missing
			? <section className="chat-empty" role="alert"><h2>This chat does not exist</h2><p>It was deleted, or the link is wrong.</p><button type="button" className="primary" onClick={onNew}>New chat</button></section>
			: <div className={['chat-pane-body', chat?.origin ? 'has-claude-history' : '', panelOpen ? 'has-stream' : '', covers ? 'is-covered' : ''].filter(Boolean).join(' ')} ref={streamWidth.pageRef} style={streamWidth.style}>
				<div className="chat-main"><ChatConversation view={view} workspaces={workspaces} stream={taskStream} /></div>
				{panelOpen && <ChatStreamPanel task={shown} tasks={ran} harness={chatTasks.harness} places={places} notes={notes} resize={covers ? undefined : streamWidth.resize} onPick={(taskId) => showStream(true, taskId)} />}
			</div>}
	</>;
}
