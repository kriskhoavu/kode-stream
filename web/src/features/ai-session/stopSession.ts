import type { SafeSessionRecord } from '../../lib/types';
import { api } from '../../shared/api';
import { chatIdOf } from './terminalSessions';

/** Stops what a live session does: a terminal's process, or the turn of a chat. */
export async function stopSession(record: SafeSessionRecord): Promise<void> {
	const chatId = chatIdOf(record);
	if (chatId === undefined) await api.cancelEmbeddedAISession(record.id);
	else await api.stopChat(chatId);
}
