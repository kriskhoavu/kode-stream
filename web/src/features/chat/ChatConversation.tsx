import { useEffect, useMemo, useRef, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { AgentFace, providerTone } from '../../components/AgentFace';
import type { WorkspaceConfig } from '../../lib/types';
import { KeyLinksContext } from '../ai-session/keyLinks';
import { OpenFileContext } from '../ai-session/openFile';
import { TranscriptTurns, type TranscriptInsert } from '../ai-session/TranscriptTurns';
import { ChatComposer } from './ChatComposer';
import { ChatFileSheet } from './ChatFileSheet';
import { ChatHeadlessBar } from './ChatHeadlessBar';
import { chatLevel } from './chatLevels';
import { ChatTerminalNote } from './ChatTerminalNote';
import { chatNotice, shownTurns, stoppedText } from './conversation';
import type { TaskStream } from './TaskCard';
import { linkLines, questionCards, taskCards } from './timeline';
import type { ChatView } from './useChatView';
import './chat.css';

const historyMissingNotice: ReturnType<typeof chatNotice> = { tone: 'warning', text: 'Kode Stream no longer lists the Claude session that this chat continues, so its history cannot be shown. A message goes on from it as long as Claude Code still has it.' };

/** A chat's text, its cards and its composer. The Chat page and the session window draw the same. */
export function ChatConversation({ view, workspaces, stream, onOpenRun, focus }: { view: ChatView; workspaces: WorkspaceConfig[]; /** The panel that shows a task's run beside the conversation. */ stream?: TaskStream; /** Opens the place that has that panel, where this one has none. */ onOpenRun?: () => void; /** Take the focus when the chat opens. */ focus: boolean }) {
	const { chatId, chat, link, conversation, timeline, chatTasks, places, answering, busy, problem, answer } = view;
	const undoLink = useRef(view.undoLink);
	undoLink.current = view.undoLink;
	const turns = shownTurns(conversation);
	const notice = chatNotice(conversation) ?? (conversation.historyMissing && !conversation.live ? historyMissingNotice : undefined);
	const live = Boolean(conversation.live);
	const empty = !chatId || (turns?.length === 0 && !notice && !answering);
	const inserts = useMemo<TranscriptInsert[]>(() => {
		const end = (conversation.turns?.length ?? 0) - conversation.older;
		// The sort keeps the order of what stands at one position: a stopped answer says so before a later link.
		return [
			...conversation.stops.map((at) => ({ id: `stop-${at}`, at, node: <li className="chat-line is-stop">{stoppedText}</li> })),
			...(notice ? [{ id: 'notice', at: notice.tone === 'plain' ? end : Number.MAX_SAFE_INTEGER, node: notice.tone === 'plain'
				? <li className="chat-line is-stop">{notice.text}</li>
				: <li className="chat-line is-warning" role="status"><TriangleAlert size={15} aria-hidden="true" /><span>{notice.text}{notice.detail && <code>{notice.detail}</code>}</span></li> }] : []),
			...[...linkLines(timeline, conversation, chat?.workspace, busy, () => void undoLink.current()), ...questionCards(conversation, answer), ...taskCards(timeline, conversation, chatTasks, workspaces, places, stream)].sort((a, b) => a.time - b.time)
		].sort((a, b) => a.at - b.at);
	}, [conversation.stops, conversation.turns, conversation.live, conversation.older, conversation.questions, notice?.text, notice?.tone, notice?.detail, timeline, chat?.workspace?.id, chat?.workspace?.linkedBy, busy, answer, chatTasks.harness.state, chatTasks.tasks, workspaces, places, stream]);

	return <>
		{empty
			? <section className="chat-empty"><AgentFace status="done" tone={providerTone('claude')} size="lg" /><h2>What do you want to work on?</h2>{link
				? <p>This chat is linked to <strong>{link.name}</strong>. {chatLevel(view.level.value).does}</p>
				: <p>Start with a thought. You need no workspace yet. When the agent recognises one, it links this chat, and you can undo that. You can also pick one at the top.</p>}</section>
			: <OpenFileContext.Provider value={view.openFile}><KeyLinksContext.Provider value={view.keyLinks}><TranscriptTurns className="chat-transcript" label="Conversation" turns={turns} placeholder={conversation.status === 'offline' ? undefined : 'Reading the conversation…'} live={live} assistantTone={providerTone('claude')} first={-conversation.older} inserts={inserts} onReachStart={conversation.loadOlder} endButton /></KeyLinksContext.Provider></OpenFileContext.Provider>}
		<div className="chat-dock">
			{conversation.status === 'offline' && <p className="chat-problem" role="status">The connection to the server is lost. The page tries again.</p>}
			{problem && <p className="chat-problem is-error" role="alert"><strong>{problem.text}</strong>{problem.hint && ` ${problem.hint}`}</p>}
			{view.card && <ChatHeadlessBar key={view.card.key} view={view} card={view.card} workspaces={workspaces} stream={stream} onOpenRun={onOpenRun} />}
			{chat?.terminal ? <ChatTerminalNote chat={chat} terminal={chat.terminal} onError={view.failed} /> : <ChatComposer value={view.draft} onChange={view.write} onSend={() => void view.send()} onStop={() => void view.stop()} state={conversation.chat?.state} busy={busy} started={!empty} linked={Boolean(link)} level={view.level} terminal={view.terminal} focus={focus} />}
		</div>
		{view.file && link && <ChatFileSheet workspace={link} path={view.file} onClose={view.closeFile} />}
		<Announcer live={live} asking={conversation.chat?.state === 'asking'} stopped={conversation.stops.length} />
		<div className="sr-only" role="status">{chatTasks.announcement}</div>
	</>;
}

// A screen reader hears that the answer is there or that the agent asks, not each piece of the answer.
function Announcer({ live, asking, stopped }: { live: boolean; asking: boolean; stopped: number }) {
	const [text, setText] = useState('');
	const was = useRef({ live, asking, stopped });
	useEffect(() => {
		if (live && !was.current.live) setText('Claude is answering.');
		if (asking && !was.current.asking) setText('Claude asks for your permission.');
		if (live && !asking && was.current.asking) setText('Claude goes on.');
		if (!live && was.current.live) setText(stopped > was.current.stopped ? 'The reply was stopped.' : 'Claude answered.');
		was.current = { live, asking, stopped };
	}, [live, asking, stopped]);
	return <div className="sr-only" role="status">{text}</div>;
}
