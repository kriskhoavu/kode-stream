import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pathForRoute, type ItemView } from '../../app/router';
import { useCapability } from '../../app/runtimeCapabilities';
import type { Chat, ChatDecision, ChatLevel, HarnessTask, WorkspaceConfig } from '../../lib/types';
import { api, ApiError } from '../../shared/api';
import type { OpenFile } from '../ai-session/openFile';
import { showLiveTerminal } from '../ai-session/terminalSessions';
import { syntheticItemPrefix } from '../workstream/harnessJoin';
import { taskItemId } from '../workstream/runItem';
import { chatAnswers } from './chatDisplay';
import { levelRefusal, newChatLevel } from './chatLevels';
import { startChat } from './chatSessions';
import type { TaskPlaces } from './TaskCard';
import { useTimeline } from './timeline';
import type { Chats } from './useChats';
import { useChatTasks, type ChatCard } from './useChatTasks';
import { useConversation } from './useConversation';
import { useKeyLinks } from './useKeyLinks';

/** Why a terminal cannot take the conversation on now. */
function terminalRefusal(chat: Chat | undefined, answering: boolean): string | undefined {
	if (answering) return 'Claude is answering. Stop the reply or wait for it.';
	return chat?.onCheckout ? undefined : 'This conversation does not run on the checkout yet. Choose a level above Read only and send a message.';
}

/** The messages on their way to the server, by chat. They outlive the view that sent them, as the drafts do. */
const sends = new WeakMap<Chats['drafts'], Map<string, Promise<void>>>();
function sendsOf(drafts: Chats['drafts']): Map<string, Promise<void>> {
	const held = sends.get(drafts) ?? new Map<string, Promise<void>>();
	sends.set(drafts, held);
	return held;
}

export type ChatView = ReturnType<typeof useChatView>;

/** One chat and what a person can do with it, for the Chat page and the session window. Without an id it is a new chat, which the server learns about with its first message. */
export function useChatView({ chatId, chats, workspaces, onOpenItem, onCreated }: {
	chatId?: string;
	chats: Chats;
	workspaces: WorkspaceConfig[];
	onOpenItem: (itemId: string, view?: ItemView) => void;
	onCreated?: (chatId: string) => void;
}) {
	const conversation = useConversation(chatId, chats);
	const { drafts } = chats;
	const draftKey = chatId ?? '';
	const [draft, setDraft] = useState(() => drafts.get(draftKey) ?? '');
	const [busy, setBusy] = useState(() => sendsOf(drafts).has(draftKey));
	const [problem, setProblem] = useState<{ text: string; hint?: string }>();
	const [file, setFile] = useState<string>();
	const mounted = useRef(true);
	useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

	// The list hears of a change that this page did not make. A new chat has only what the person picked.
	const chat = chats.list?.find((candidate) => candidate.id === chatId) ?? conversation.chat;
	const picked = chatId ? undefined : workspaces.find((workspace) => workspace.id === chats.picked);
	const link = chatId ? chat?.workspace : picked;
	const timeline = useTimeline(chatId, chat);
	const tasksOn = useCapability('harness');
	const cardKey = chatId && tasksOn ? chat?.itemKey?.trim() : undefined;
	const cardWorkspace = chat?.workspace?.id;
	const card = useMemo<ChatCard | undefined>(() => (cardKey && cardWorkspace ? { key: cardKey, workspaceId: cardWorkspace } : undefined), [cardKey, cardWorkspace]);
	const chatTasks = useChatTasks(timeline, card);
	const workspace = workspaces.find((candidate) => candidate.id === link?.id);
	const root = workspace?.path;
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
	const keyLinks = useKeyLinks({ turns: conversation.turns, live: conversation.live, own, workspaceId: link?.id, tasksOn, onOpen: openItem });

	const answering = chatAnswers(conversation.chat);
	const place = { workspace: link && (workspace ?? {}), mayEdit: useCapability('ai'), answering };
	const level = chatId ? chat?.level ?? 'read' : newChatLevel(chats.pickedLevel, place);

	// What the terminal wrote is in the transcript, and no event tells of it.
	const terminal = chat?.terminal;
	const { readAgain } = conversation;
	const wasTerminal = useRef(terminal);
	useEffect(() => {
		if (wasTerminal.current && !terminal) readAgain();
		wasTerminal.current = terminal;
	}, [readAgain, terminal]);

	const write = (text: string) => {
		if (text) drafts.set(draftKey, text);
		else drafts.delete(draftKey);
		setDraft(text);
	};
	// The person may type on while the message is on its way.
	const sent = () => { if ((drafts.get(draftKey) ?? '') === draft) write(''); };
	const failed = (error: unknown) => setProblem({ text: error instanceof Error ? error.message : 'The request failed.', hint: error instanceof ApiError ? error.recoveryHint : undefined });
	const attempt = async (work: () => Promise<void>) => {
		setBusy(true);
		setProblem(undefined);
		try {
			await work();
		} catch (error) {
			failed(error);
		} finally {
			setBusy(false);
		}
	};
	const send = () => {
		const running = sendsOf(drafts);
		if (running.has(draftKey)) return;
		const work = Promise.resolve().then(deliver).finally(() => running.delete(draftKey));
		running.set(draftKey, work);
		void attempt(() => work);
	};
	const deliver = async () => {
		if (chatId) {
			chats.put(await api.sendChatMessage(chatId, draft));
			sent();
			return;
		}
		// The text stays in the composer when the server refuses it.
		const created = await startChat(picked && { workspaceId: picked.id, level }, draft);
		chats.put(created);
		sent();
		chats.pick(undefined);
		chats.pickLevel(undefined);
		// The person may have gone to another page while the first message was on its way. The pane takes the id there too.
		onCreated?.(created.id);
	};
	// The person left while a message was on its way and came back, so this view says what became of it.
	useEffect(() => {
		const work = sendsOf(drafts).get(draftKey);
		if (!work) return;
		let left = false;
		void work.catch((error) => { if (!left) failed(error); }).then(() => {
			if (left) return;
			setBusy(false);
			setDraft(drafts.get(draftKey) ?? '');
		});
		return () => { left = true; };
	}, [draftKey, drafts]);
	const stop = () => attempt(async () => { if (chatId) chats.put(await api.stopChat(chatId)); });
	const openTerminal = () => attempt(async () => {
		if (!chatId) return;
		const opened = await api.openChatTerminal(chatId);
		chats.put(opened);
		if (opened.terminal) await showLiveTerminal(opened.terminal);
	});
	/** Notes the task that the person started here, so the conversation and the Agent Stream hold it. */
	const noteTask = (taskId: string) => attempt(async () => { if (chatId) chats.put(await api.recordChatTask(chatId, taskId)); });
	const undoLink = () => attempt(async () => { if (chatId) await chats.link(chatId, null); });
	const setLevel = (next: ChatLevel) => {
		if (chatId) void attempt(async () => chats.put(await api.setChatLevel(chatId, next)));
		else chats.pickLevel(next);
	};
	// The card has its own buttons to hold, so an answer leaves the composer free. The stream tells what became of it.
	const { put } = chats;
	const answer = useCallback(async (questionId: string, decision: ChatDecision) => {
		if (!chatId) return false;
		setProblem(undefined);
		try {
			put(await api.answerQuestion(chatId, questionId, decision));
			return true;
		} catch (error) {
			failed(error);
			return false;
		}
	}, [chatId, put]);

	return {
		chatId, chat, link, card, conversation, timeline, chatTasks, own, places, openFile, keyLinks, answering, busy, problem, failed, draft, write, send, stop, noteTask, undoLink, answer,
		// Nothing to offer before the first message, or where the server runs no agent on a checkout.
		terminal: chatId && place.mayEdit && chat?.turns ? { refusal: terminalRefusal(chat, answering), open: () => void openTerminal() } : undefined,
		level: { value: level, refusal: (next: ChatLevel) => levelRefusal(next, place), set: setLevel },
		file, closeFile: () => setFile(undefined)
	};
}
