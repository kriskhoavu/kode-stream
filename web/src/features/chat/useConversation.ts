import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatEvent } from '../../lib/types';
import { api, ApiError } from '../../shared/api';
import type { Chats } from './useChats';
import { conversationReducer, emptyConversation, type Conversation, type ConversationAction } from './conversation';

const retryMs = 3000;

export interface ConversationView extends Conversation {
	/** `missing` is a chat that does not exist, or belongs to someone else. */
	status: 'loading' | 'ready' | 'missing' | 'offline';
	loadOlder: () => void;
}

/** Follows one chat: its text from the transcript, and its running turn from the stream. */
export function useConversation(chatId: string | undefined, { put, refresh }: Pick<Chats, 'put' | 'refresh'>): ConversationView {
	const held = useRef<Conversation>(emptyConversation);
	const [view, setView] = useState<Conversation>(emptyConversation);
	const [status, setStatus] = useState<ConversationView['status']>('loading');
	const reading = useRef(false);

	const apply = useCallback((action: ConversationAction) => {
		held.current = conversationReducer(held.current, action);
		setView(held.current);
	}, []);

	useEffect(() => {
		held.current = emptyConversation;
		setView(emptyConversation);
		setStatus('loading');
		reading.current = false;
		if (!chatId) return;
		const controller = new AbortController();
		const { signal } = controller;
		let source: EventSource | undefined;
		let retry: number | undefined;

		const read = async (type: 'loaded' | 'recorded') => {
			try {
				const page = await api.chatTurns(chatId, undefined, signal);
				if (signal.aborted) return;
				apply({ type, page });
				if (type === 'loaded') setStatus('ready');
			} catch {
				// The streamed text of a finished turn stays. A first page that cannot be read is asked for again.
				if (!signal.aborted && type === 'loaded') again();
			}
		};
		const receive = (event: ChatEvent) => {
			const before = held.current;
			apply(event);
			if (event.type === 'chat') {
				put(event.chat);
				const missedTheEnd = before.live && event.chat.state !== 'answering';
				const missedTurns = !before.live && before.chat && before.chat.turns !== event.chat.turns;
				if (!before.turns || missedTheEnd || missedTurns) void read('loaded');
				else setStatus('ready');
			} else if (event.type === 'link' || event.type === 'task') {
				if (event.chat) put(event.chat);
			} else if (event.type === 'started') {
				refresh();
			} else if (event.type === 'ended') {
				if (event.chat) put(event.chat);
				// The transcript does not have a stopped answer, so reading it would take the text off the screen.
				if (!event.stopped && before.turns) void read('recorded');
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
		void api.chatTurns(chatId, cursor).then((page) => {
			// The text may have been read again meanwhile, and then the cursor is an old one.
			if (held.current.before === cursor) apply({ type: 'older', page });
		}).catch(() => undefined).finally(() => { reading.current = false; });
	}, [apply, chatId]);

	return { ...view, status, loadOlder };
}
