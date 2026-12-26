import { useCallback, useEffect, useMemo, useState } from 'react';
import { PanelRight, StickyNote } from 'lucide-react';
import type { ItemView } from '../app/router';
import { ChatConversation } from '../features/chat/ChatConversation';
import { ChatStreamPanel } from '../features/chat/ChatStreamPanel';
import type { TaskStream } from '../features/chat/TaskCard';
import { streamOpenKey } from '../features/chat/ChatHeadlessBar';
import { useChatNotes } from '../features/chat/useChatNotes';
import type { Chats } from '../features/chat/useChats';
import { useChatStreamWidth } from '../features/chat/useChatStreamWidth';
import { useChatView } from '../features/chat/useChatView';
import { startPending } from '../features/harness/harnessState';
import { hxStatuses, taskStatus } from '../features/harness/vocabulary';
import type { WorkspaceConfig } from '../lib/types';
import { readPreference, writePreference } from '../shared/preferences/store';
import '../features/chat/chat.css';

// Below this width the panel covers the conversation, so it opens only when the person asks.
const besideQuery = '(min-width: 901px)';

/** One chat, or a new one that the server learns about with its first message. */
export function ChatPage({ chatId, chats, workspaces, focusComposer, onCreated, onNew, onOpenItem }: {
	chatId?: string;
	chats: Chats;
	workspaces: WorkspaceConfig[];
	focusComposer: boolean;
	onCreated: (chatId: string) => void;
	onNew: () => void;
	onOpenItem: (itemId: string, view?: ItemView) => void;
}) {
	const view = useChatView({ chatId, chats, workspaces, onOpenItem, onCreated });
	const { chat, conversation, chatTasks, own, places } = view;
	// The Agent Stream panel shows the run of one request, or of the chat's card. It opens beside the conversation and the choice is kept.
	const [stream, setStream] = useState<{ open: boolean; taskId?: string }>(() => ({
		open: readPreference<boolean>(streamOpenKey, (value) => (typeof value === 'boolean' ? value : undefined), true) && (typeof window.matchMedia !== 'function' || window.matchMedia(besideQuery).matches)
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
	const [asked, setAsked] = useState(false);
	useEffect(() => setAsked(false), [chatId]);
	const panelOpen = stream.open && Boolean(chatId) && (Boolean(shown) || notes.notes.length > 0 || asked);
	const shownId = panelOpen ? shown?.id : undefined;
	const showStream = useCallback((open: boolean, taskId?: string) => {
		writePreference(streamOpenKey, open);
		setStream((held) => ({ open, taskId: taskId ?? held.taskId }));
		if (open) setAsked(true);
	}, []);
	const streamWidth = useChatStreamWidth(showStream);
	const taskStream = useMemo<TaskStream>(() => ({ shownId, toggle: (taskId) => showStream(taskId !== shownId, taskId), show: (taskId) => showStream(true, taskId) }), [shownId, showStream]);

	if (conversation.status === 'missing') return (
		<div className="chat-page"><section className="chat-empty" role="alert"><h2>This chat does not exist</h2><p>It was deleted, or the link is wrong.</p><button type="button" className="primary" onClick={onNew}>New chat</button></section></div>
	);
	return (
		<div className={`chat-page${chat?.origin ? ' has-claude-history' : ''}${panelOpen ? ' has-stream' : ''}`} ref={streamWidth.pageRef} style={streamWidth.style}>
			<div className="chat-main">
			{chatId && !panelOpen && <div className="chat-stream-bar hx">
				<button type="button" className="secondary hx-small-button" aria-expanded="false" onClick={() => showStream(true)}>
					{shown ? <i className={`hx-swatch hx-tone-${hxStatuses[taskStatus(shown)].tone}`} aria-hidden="true" /> : <StickyNote size={14} aria-hidden="true" />}{shown ? 'Agent Stream' : 'Notes'}{notes.notes.length > 0 && <>{' '}<b className="chat-stream-count" aria-label={notes.notes.length === 1 ? '1 note' : `${notes.notes.length} notes`}>{notes.notes.length}</b></>}<PanelRight size={14} aria-hidden="true" />
				</button>
			</div>}
			<ChatConversation view={view} workspaces={workspaces} stream={taskStream} focus={focusComposer} />
			</div>
			{panelOpen && <ChatStreamPanel task={shown} tasks={ran} harness={chatTasks.harness} places={places} notes={notes} resize={streamWidth.resize} onPick={(taskId) => showStream(true, taskId)} onClose={() => showStream(false)} />}
		</div>
	);
}
