import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { pathForRoute, type ItemView } from '../../app/router';
import { useCapability } from '../../app/runtimeCapabilities';
import type { ChatDecision, ChatLevel, HarnessTask, WorkspaceConfig } from '../../lib/types';
import { api, ApiError } from '../../shared/api';
import type { OpenFile } from '../ai-session/openFile';
import { syntheticItemPrefix } from '../workstream/harnessJoin';
import { taskItemId } from '../workstream/runItem';
import { chatAnswers } from './chatDisplay';
import { levelRefusal, newChatLevel } from './chatLevels';
import type { TaskPlaces } from './TaskCard';
import { useTimeline } from './timeline';
import type { Chats } from './useChats';
import { useChatTasks } from './useChatTasks';
import { useConversation } from './useConversation';
import { useKeyLinks } from './useKeyLinks';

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
	const keyLinks = useKeyLinks({ turns: conversation.turns, live: conversation.live, own, workspaceId: link?.id, tasksOn: useCapability('harness'), onOpen: openItem });

	const answering = chatAnswers(conversation.chat);
	const place = { workspace: link && (workspace ?? {}), mayEdit: useCapability('ai'), answering };
	const level = chatId ? chat?.level ?? 'read' : newChatLevel(chats.pickedLevel, place);

	const write = (text: string) => { chats.drafts.set(chatId ?? '', text); setDraft(text); };
	// The person may type on while the message is on its way.
	const sent = () => { if ((chats.drafts.get(chatId ?? '') ?? '') === draft) write(''); };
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
	const send = () => attempt(async () => {
		if (chatId) {
			chats.put(await api.sendChatMessage(chatId, draft));
			sent();
			return;
		}
		const created = await api.createChat(picked && { workspaceId: picked.id, level });
		try {
			chats.put(await api.sendChatMessage(created.id, draft));
		} catch (error) {
			// A chat without a message has nothing to show in the history. The text stays in the composer.
			await api.deleteChat(created.id).catch(() => undefined);
			throw error;
		}
		sent();
		chats.pick(undefined);
		chats.pickLevel(undefined);
		// The person may have gone to another page while the first message was on its way.
		if (mounted.current) onCreated?.(created.id);
	});
	const stop = () => attempt(async () => { if (chatId) chats.put(await api.stopChat(chatId)); });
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
		chatId, chat, link, conversation, timeline, chatTasks, own, places, openFile, keyLinks, answering, busy, problem, draft, write, send, stop, undoLink, answer,
		level: { value: level, refusal: (next: ChatLevel) => levelRefusal(next, place), set: setLevel },
		file, closeFile: () => setFile(undefined)
	};
}
