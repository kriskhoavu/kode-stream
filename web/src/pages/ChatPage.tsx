import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PanelRight, StickyNote, TriangleAlert } from 'lucide-react';
import { api, ApiError } from '../shared/api';
import { pathForRoute, type ItemView } from '../app/router';
import { useCapability } from '../app/runtimeCapabilities';
import { AgentFace, providerTone } from '../components/AgentFace';
import { KeyLinksContext } from '../features/ai-session/keyLinks';
import { OpenFileContext, type OpenFile } from '../features/ai-session/openFile';
import { TranscriptTurns, type TranscriptInsert } from '../features/ai-session/TranscriptTurns';
import { ChatComposer } from '../features/chat/ChatComposer';
import { ChatFileSheet } from '../features/chat/ChatFileSheet';
import { ChatStreamPanel } from '../features/chat/ChatStreamPanel';
import { useChatNotes } from '../features/chat/useChatNotes';
import { useChatStreamWidth } from '../features/chat/useChatStreamWidth';
import { chatNotice, shownTurns, stoppedText } from '../features/chat/conversation';
import { linkLines, taskCards, useTimeline } from '../features/chat/timeline';
import type { TaskPlaces, TaskStream } from '../features/chat/TaskCard';
import type { Chats } from '../features/chat/useChats';
import { useChatTasks } from '../features/chat/useChatTasks';
import { useKeyLinks } from '../features/chat/useKeyLinks';
import { useConversation } from '../features/chat/useConversation';
import { hxStatuses, taskStatus } from '../features/harness/vocabulary';
import { syntheticItemPrefix } from '../features/workstream/harnessJoin';
import { taskItemId } from '../features/workstream/runItem';
import type { HarnessTask, WorkspaceConfig } from '../lib/types';
import { readPreference, writePreference } from '../shared/preferences/store';
import '../features/chat/chat.css';

const streamOpenKey = 'chat-stream-open';
// Below this width the panel covers the conversation, so it opens only when the person asks.
const besideQuery = '(min-width: 901px)';

const historyMissingNotice: ReturnType<typeof chatNotice> = { tone: 'warning', text: 'Kode Stream no longer lists the Claude session that this chat continues, so its history cannot be shown. A message goes on from it as long as Claude Code still has it.' };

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
	const conversation = useConversation(chatId, chats);
	const [draft, setDraft] = useState(() => chats.drafts.get(chatId ?? '') ?? '');
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<{ text: string; hint?: string }>();
	const [file, setFile] = useState<string>();
	const mounted = useRef(true);
	useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

	// The list hears of a change that this page did not make. A new chat has only what the person picked.
	const chat = chats.list?.find((candidate) => candidate.id === chatId) ?? conversation.chat;
	const picked = chatId ? undefined : workspaces.find((workspace) => workspace.id === chats.picked);
	const link = chatId ? chat?.workspace : picked;
	const timeline = useTimeline(chatId, chat);
	const chatTasks = useChatTasks(timeline);
	const root = workspaces.find((workspace) => workspace.id === link?.id)?.path;
	const openFile = useMemo<OpenFile | undefined>(() => (root ? { root, open: setFile, place: 'to read it' } : undefined), [root]);

	// The app gives new functions with each render, and the cards must not be drawn again for that.
	const open = useRef({ onOpenItem });
	open.current = { onOpenItem };
	const openItem = useCallback((itemId: string) => open.current.onOpenItem(itemId), []);
	const places = useMemo<TaskPlaces>(() => ({
		href: (task) => pathForRoute({ name: 'item', itemId: `${syntheticItemPrefix}${task.id}` }),
		open: (task, view) => void taskItemId(task).then((itemId) => { if (mounted.current) open.current.onOpenItem(itemId, view); })
	}), []);
	const own = useMemo(() => chatTasks.tasks.flatMap(({ task }): HarnessTask[] => (task ? [task] : [])), [chatTasks.tasks]);
	// The Agent Stream panel shows the run of one request. It opens beside the conversation and the choice is kept.
	const ran = useMemo(() => own.filter((task) => task.runId), [own]);
	const [stream, setStream] = useState<{ open: boolean; taskId?: string }>(() => ({
		open: readPreference<boolean>(streamOpenKey, (value) => (typeof value === 'boolean' ? value : undefined), true) && (typeof window.matchMedia !== 'function' || window.matchMedia(besideQuery).matches)
	}));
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
	const taskStream = useMemo<TaskStream>(() => ({ shownId, toggle: (taskId) => showStream(taskId !== shownId, taskId) }), [shownId, showStream]);
	const keyLinks = useKeyLinks({ turns: conversation.turns, live: conversation.live, own, workspaceId: link?.id, tasksOn: useCapability('harness'), onOpen: openItem });

	const write = (text: string) => { chats.drafts.set(chatId ?? '', text); setDraft(text); };
	// The person may type on while the message is on its way.
	const sent = () => { if ((chats.drafts.get(chatId ?? '') ?? '') === draft) write(''); };
	const attempt = async (work: () => Promise<void>) => {
		setBusy(true);
		setProblem(undefined);
		try {
			await work();
		} catch (error) {
			setProblem({ text: error instanceof Error ? error.message : 'The request failed.', hint: error instanceof ApiError ? error.recoveryHint : undefined });
		} finally {
			setBusy(false);
		}
	};
	const send = () => attempt(async () => {
		if (chatId) {
			chats.put(await api.sendChatMessage(chatId, draft));
			sent();
			return;
		}
		const created = await api.createChat();
		try {
			if (picked) await api.linkChat(created.id, picked.id);
			chats.put(await api.sendChatMessage(created.id, draft));
		} catch (error) {
			// A chat without a message has nothing to show in the history. The text stays in the composer.
			await api.deleteChat(created.id).catch(() => undefined);
			throw error;
		}
		sent();
		chats.pick(undefined);
		// The person may have gone to another page while the first message was on its way.
		if (mounted.current) onCreated(created.id);
	});
	const stop = () => attempt(async () => { if (chatId) chats.put(await api.stopChat(chatId)); });

	const undo = () => attempt(async () => { if (chatId) await chats.link(chatId, null); });

	const turns = shownTurns(conversation);
	const notice = chatNotice(conversation) ?? (conversation.historyMissing && !conversation.live ? historyMissingNotice : undefined);
	const live = Boolean(conversation.live);
	const answering = conversation.chat?.state === 'answering';
	const empty = !chatId || (turns?.length === 0 && !notice && !answering);
	const first = -conversation.older;
	const inserts = useMemo<TranscriptInsert[]>(() => {
		const end = (conversation.turns?.length ?? 0) - conversation.older;
		// The sort keeps the order of what stands at one position: a stopped answer says so before a later link.
		return [
			...conversation.stops.map((at) => ({ id: `stop-${at}`, at, node: <li className="chat-line is-stop">{stoppedText}</li> })),
			...(notice ? [{ id: 'notice', at: notice.tone === 'plain' ? end : Number.MAX_SAFE_INTEGER, node: notice.tone === 'plain'
				? <li className="chat-line is-stop">{notice.text}</li>
				: <li className="chat-line is-warning" role="status"><TriangleAlert size={15} aria-hidden="true" /><span>{notice.text}{notice.detail && <code>{notice.detail}</code>}</span></li> }] : []),
			...[...linkLines(timeline, conversation, chat?.workspace, busy, () => void undo()), ...taskCards(timeline, conversation, chatTasks, workspaces, places, taskStream)].sort((a, b) => a.time - b.time)
		].sort((a, b) => a.at - b.at);
	}, [conversation.stops, conversation.turns, conversation.live, conversation.older, notice?.text, notice?.tone, notice?.detail, timeline, chat?.workspace?.id, chat?.workspace?.linkedBy, busy, chatTasks.harness.state, chatTasks.tasks, workspaces, places, taskStream]);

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
			{empty
				? <section className="chat-empty"><AgentFace status="done" tone={providerTone('claude')} size="lg" /><h2>What do you want to work on?</h2>{link
					? <p>This chat is linked to <strong>{link.name}</strong>. It can read the plans, the wiki and the code, and it changes nothing.</p>
					: <p>Start with a thought. You need no workspace yet. When the agent recognises one, it links this chat, and you can undo that. You can also pick one at the top.</p>}</section>
				: <OpenFileContext.Provider value={openFile}><KeyLinksContext.Provider value={keyLinks}><TranscriptTurns className="chat-transcript" label="Conversation" turns={turns} placeholder={conversation.status === 'offline' ? undefined : 'Reading the conversation…'} live={live} assistantTone={providerTone('claude')} first={first} inserts={inserts} onReachStart={conversation.loadOlder} endButton /></KeyLinksContext.Provider></OpenFileContext.Provider>}
			<div className="chat-dock">
				{conversation.status === 'offline' && <p className="chat-problem" role="status">The connection to the server is lost. The page tries again.</p>}
				{problem && <p className="chat-problem is-error" role="alert"><strong>{problem.text}</strong>{problem.hint && ` ${problem.hint}`}</p>}
				<ChatComposer value={draft} onChange={write} onSend={() => void send()} onStop={() => void stop()} answering={answering} busy={busy} started={!empty} linked={Boolean(link)} focus={focusComposer} />
			</div>
			</div>
			{panelOpen && <ChatStreamPanel task={shown} tasks={ran} harness={chatTasks.harness} places={places} notes={notes} resize={streamWidth.resize} onPick={(taskId) => showStream(true, taskId)} onClose={() => showStream(false)} />}
			{file && link && <ChatFileSheet workspace={link} path={file} onClose={() => setFile(undefined)} />}
			<Announcer live={live} stopped={conversation.stops.length} />
			<div className="sr-only" role="status">{chatTasks.announcement}</div>
		</div>
	);
}

// A screen reader hears that the answer is there, not each piece of it.
function Announcer({ live, stopped }: { live: boolean; stopped: number }) {
	const [text, setText] = useState('');
	const was = useRef({ live, stopped });
	useEffect(() => {
		if (live && !was.current.live) setText('Claude is answering.');
		if (!live && was.current.live) setText(stopped > was.current.stopped ? 'The reply was stopped.' : 'Claude answered.');
		was.current = { live, stopped };
	}, [live, stopped]);
	return <div className="sr-only" role="status">{text}</div>;
}
