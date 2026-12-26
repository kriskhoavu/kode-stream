import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatEvent, ChatPage } from '../../lib/types';
import { api, ApiError } from '../../shared/api';
import { chatAnswers } from './chatDisplay';
import type { Chats } from './useChats';
import { conversationReducer, emptyConversation, historyOf, type Conversation, type ConversationAction } from './conversation';

const retryMs = 3000;

export interface ConversationView extends Conversation {
	/** `missing` is a chat that does not exist, or belongs to someone else. */
	status: 'loading' | 'ready' | 'missing' | 'offline';
	/** The chat continues a Claude session whose text cannot be read, because the session is not in the list. */
	historyMissing: boolean;
	loadOlder: () => void;
	/** Reads the text again, after something else than the chat wrote it. */
	readAgain: () => void;
}

/** Follows one chat: its text from the transcript, and its running turn from the stream. */
export function useConversation(chatId: string | undefined, { put, refresh }: Pick<Chats, 'put' | 'refresh'>): ConversationView {
	const held = useRef<Conversation>(emptyConversation);
	const [view, setView] = useState<Conversation>(emptyConversation);
	const [status, setStatus] = useState<ConversationView['status']>('loading');
	const [historyMissing, setHistoryMissing] = useState(false);
	const reading = useRef(false);
	const readLast = useRef<() => void>(undefined);
	// The Claude session that the held turns came from. A cursor counts the entries of one transcript, so an older page
	// comes from where the first page came from.
	const readFrom = useRef<string>(undefined);

	const apply = useCallback((action: ConversationAction) => {
		held.current = conversationReducer(held.current, action);
		setView(held.current);
	}, []);

	useEffect(() => {
		held.current = emptyConversation;
		setView(emptyConversation);
		setStatus('loading');
		setHistoryMissing(false);
		reading.current = false;
		readFrom.current = undefined;
		if (!chatId) return;
		const controller = new AbortController();
		const { signal } = controller;
		let source: EventSource | undefined;
		let retry: number | undefined;
		let turnsEnded = 0;

		const read = async (type: 'loaded' | 'recorded'): Promise<void> => {
			const history = historyOf(held.current.chat);
			const ended = turnsEnded;
			try {
				const page = history ? await historyPage(history, signal) : await api.chatTurns(chatId, undefined, signal);
				if (signal.aborted) return;
				// This page takes the place of every held turn, and it may be older than a turn that ended on its way. Before
				// the first page, the turn waits for it.
				if (type === 'loaded' && held.current.turns && ended !== turnsEnded) return await read('loaded');
				apply({ type, page: page ?? { turns: [], before: 0 } });
				if (type !== 'loaded') return;
				readFrom.current = history;
				setHistoryMissing(!page);
				setStatus('ready');
			} catch {
				// The streamed text of a finished turn stays. A first page that cannot be read is asked for again.
				if (!signal.aborted && type === 'loaded') again();
			}
		};
		readLast.current = () => void read('loaded');
		const receive = (event: ChatEvent) => {
			const before = held.current;
			apply(event);
			if (event.type === 'chat') {
				put(event.chat);
				const missedTheEnd = before.live && !chatAnswers(event.chat);
				const missedTurns = !before.live && before.chat && before.chat.turns !== event.chat.turns;
				if (!before.turns || missedTheEnd || missedTurns) void read('loaded');
				else setStatus('ready');
			} else if (event.type === 'link' || event.type === 'task' || event.type === 'question' || event.type === 'answered') {
				if (event.chat) put(event.chat);
			} else if (event.type === 'started') {
				refresh();
			} else if (event.type === 'ended') {
				turnsEnded++;
				if (event.chat) put(event.chat);
				// The transcript does not have a stopped answer, so reading it would take the text off the screen.
				// A first turn that failed left no transcript, so the history stays.
				if (event.stopped || !before.turns || historyOf(held.current.chat)) return;
				// The first turn of a chat that continues a Claude session gave it a transcript of its own, history included.
				void read(readFrom.current && held.current.stops.length === 0 ? 'loaded' : 'recorded');
			}
		};
		const open = () => {
			source?.close();
			source = new EventSource(api.chatEventsURL(chatId), { withCredentials: true });
			source.onmessage = (message) => {
				let event: ChatEvent;
				try { event = JSON.parse(message.data) as ChatEvent; } catch { return; }
				receive(event);
			};
			// The browser opens a dropped stream again by itself. It gives up when the server refuses the request.
			source.onerror = () => { if (source?.readyState === EventSource.CLOSED) void refused(); };
		};
		const again = () => {
			source?.close();
			window.clearTimeout(retry);
			setStatus('offline');
			retry = window.setTimeout(open, retryMs);
		};
		const refused = async () => {
			try {
				await api.chat(chatId);
			} catch (error) {
				if (signal.aborted) return;
				if (error instanceof ApiError && error.status === 404) { setStatus('missing'); return; }
			}
			if (!signal.aborted) again();
		};
		open();
		return () => {
			controller.abort();
			source?.close();
			window.clearTimeout(retry);
		};
	}, [apply, chatId, put, refresh]);

	const loadOlder = useCallback(() => {
		const cursor = held.current.before;
		if (!chatId || !cursor || reading.current) return;
		reading.current = true;
		void (readFrom.current ? api.claudeSessionTurns(readFrom.current, cursor) : api.chatTurns(chatId, cursor)).then((page) => {
			// The text may have been read again meanwhile, and then the cursor is an old one.
			if (held.current.before === cursor) apply({ type: 'older', page });
		}).catch(() => undefined).finally(() => { reading.current = false; });
	}, [apply, chatId]);

	const readAgain = useCallback(() => { if (!held.current.live) readLast.current?.(); }, []);

	return { ...view, status, historyMissing, loadOlder, readAgain };
}

/** The last page of a Claude session, or nothing for a session that is not in the list. */
async function historyPage(session: string, signal: AbortSignal): Promise<ChatPage | undefined> {
	try {
		return await api.claudeSessionTurns(session, undefined, signal);
	} catch (error) {
		if (error instanceof ApiError && error.status === 404) return undefined;
		throw error;
	}
}
