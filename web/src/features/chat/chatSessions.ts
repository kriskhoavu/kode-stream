import { createContext, useContext } from 'react';
import type { Chat, EmbeddedAISessionLaunchInput, SafeSessionRecord } from '../../lib/types';
import { api } from '../../shared/api';
import { chatIdOf } from '../ai-session/terminalSessions';
import { questionNeed } from './question';

/** The person's chats, for the lists that draw a chat of a card as a session. */
export const ChatsContext = createContext<Chat[] | undefined>(undefined);

/** Finds the chat of a session record. It finds none for a terminal's record, and none before the chats are read. */
export function useChatOf(): (record: SafeSessionRecord) => Chat | undefined {
	const chats = useContext(ChatsContext);
	return (record) => { const id = chatIdOf(record); return id === undefined ? undefined : chats?.find((chat) => chat.id === id); };
}

/** What the chat waits on the person for, after "Needs you". */
export function chatNeed(chat?: Pick<Chat, 'state' | 'question'>): string | undefined {
	if (chat?.state !== 'asking') return undefined;
	return chat.question ? questionNeed(chat.question) : 'answer its question';
}

/**
 * Creates a chat with its first message. A chat without a message has nothing to show, so a refused message takes it
 * away. A chat with a title keeps it, else the first message names the chat.
 */
export async function startChat(options: Parameters<typeof api.createChat>[0], text: string, title?: string): Promise<Chat> {
	const created = await api.createChat(options);
	try {
		if (title) await api.renameChat(created.id, title);
		return await api.sendChatMessage(created.id, text);
	} catch (error) {
		await api.deleteChat(created.id).catch(() => undefined);
		throw error;
	}
}

/** Starts a chat on a card. Its first message is the text that a terminal of the same input gets as its prompt. */
export async function startCardChat(itemId: string, input: EmbeddedAISessionLaunchInput): Promise<Chat> {
	const { workspaceId, itemKey, title, prompt } = await api.cardPrompt(itemId, input);
	return startChat({ workspaceId, itemKey, level: 'ask' }, prompt, title);
}
