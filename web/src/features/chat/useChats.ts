import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Chat, ChatLevel } from '../../lib/types';
import { api } from '../../shared/api';
import { cardChatsMovedEvent, closeWindowChat } from '../ai-session/terminalSessions';
import { onHarnessMoved } from '../harness/moved';
import { chatAnswers, chatWorks } from './chatDisplay';

const workingPollMs = 3000;
export const idlePollMs = 15_000;

export interface Chats {
	/** The person's chats, last active first. Unset until the first read. */
	list?: Chat[];
	refresh: () => void;
	/** Puts one chat in the list, as an answer or a stream just reported it. */
	put: (chat: Chat) => void;
	rename: (id: string, title: string) => Promise<void>;
	/** Links a chat, moves its link, or removes it with null. */
	link: (id: string, workspaceId: string | null) => Promise<void>;
	remove: (id: string) => Promise<void>;
	/** The workspace that the person picked for the new chat, which the server does not know yet. */
	picked?: string;
	pick: (workspaceId?: string) => void;
	/** The level that the person picked for the new chat. */
	pickedLevel?: ChatLevel;
	pickLevel: (level?: ChatLevel) => void;
	/** What the person typed and did not send, by chat. A new chat has the key ''. */
	drafts: Map<string, string>;
}

const lastActiveFirst = (a: Chat, b: Chat) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt);

/** The list of chats for the left nav and the page. No stream covers every chat, so it is polled, faster while one answers or its task's run works. */
export function useChats(enabled: boolean): Chats {
	const [list, setList] = useState<Chat[]>();
	const [picked, pick] = useState<string>();
	const [pickedLevel, pickLevel] = useState<ChatLevel>();
	const version = useRef(0);
	const drafts = useRef(new Map<string, string>()).current;

	const refresh = useCallback(() => {
		const asked = ++version.current;
		// A list that was asked for before the last change would undo it.
		void api.chats().then((chats) => { if (asked === version.current) setList((held) => (JSON.stringify(held) === JSON.stringify(chats) ? held : chats)); }).catch(() => undefined);
	}, []);
	const change = useCallback((next: (chats: Chat[]) => Chat[]) => {
		version.current++;
		setList((chats) => next(chats ?? []));
	}, []);
	const put = useCallback((chat: Chat) => change((chats) => [chat, ...chats.filter((other) => other.id !== chat.id)].sort(lastActiveFirst)), [change]);
	const rename = useCallback(async (id: string, title: string) => put(await api.renameChat(id, title)), [put]);
	const link = useCallback(async (id: string, workspaceId: string | null) => put(await api.linkChat(id, workspaceId)), [put]);
	const remove = useCallback(async (id: string) => {
		await api.deleteChat(id);
		drafts.delete(id);
		closeWindowChat(id);
		change((chats) => chats.filter((chat) => chat.id !== id));
	}, [change, drafts]);

	// A terminal that ends gives the chat its composer back, so the list looks as often as for an answer.
	const working = Boolean(list?.some((chat) => chatWorks(chat) || chat.terminal));
	// The lists of sessions read a card's chat from its record, which changes with each turn.
	const cardChats = list?.filter((chat) => chat.itemKey).map((chat) => `${chat.id}:${chatAnswers(chat)}:${chat.turns}`).sort().join();
	useEffect(() => { if (cardChats !== undefined) window.dispatchEvent(new Event(cardChatsMovedEvent)); }, [cardChats]);
	useEffect(() => {
		if (!enabled) return;
		const whenVisible = () => { if (document.visibilityState !== 'hidden') refresh(); };
		refresh();
		const timer = window.setInterval(whenVisible, working ? workingPollMs : idlePollMs);
		document.addEventListener('visibilitychange', whenVisible);
		const stopListening = onHarnessMoved(refresh);
		return () => {
			window.clearInterval(timer);
			stopListening();
			document.removeEventListener('visibilitychange', whenVisible);
		};
	}, [enabled, refresh, working]);

	return useMemo(() => ({ list: enabled ? list : undefined, refresh, put, rename, link, remove, picked, pick, pickedLevel, pickLevel, drafts }), [drafts, enabled, link, list, picked, pickedLevel, put, refresh, remove, rename]);
}
