import { useEffect, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import type { Chat, HarnessTask } from '../../lib/types';
import { api } from '../../shared/api';
import { useCapability } from '../../app/runtimeCapabilities';
import { chatTitle } from '../chat/chatDisplay';
import { formatAgo } from '../harness/vocabulary';
import { useNow } from '../harness/useNow';

/** The person's chat that created a task. A chat that was deleted, or that is another person's, has no row. */
export function TaskChatRow({ task, onOpenChat }: { task: Pick<HarnessTask, 'id' | 'source' | 'channel'>; onOpenChat: (chatId: string) => void }) {
	const [chat, setChat] = useState<Chat>();
	const served = useCapability('chat');
	const now = useNow(30_000);
	const taskId = served && task.channel === 'chat' ? task.id : undefined;
	useEffect(() => {
		setChat(undefined);
		if (!taskId) return;
		const controller = new AbortController();
		void api.taskChat(taskId, controller.signal).then((found) => { if (!controller.signal.aborted) setChat(found); }).catch(() => undefined);
		return () => controller.abort();
	}, [taskId]);
	if (!chat) return null;
	return (
		<section className="item-chat-row" aria-label="Chat">
			<MessageSquare size={16} aria-hidden="true" />
			<div>
				<strong title={chatTitle(chat)}>{chatTitle(chat)}</strong>
				<span>{`Chat · Claude Code · created ${task.source.key} · last message ${formatAgo(chat.updatedAt, now)}`}</span>
			</div>
			<button type="button" className="secondary hx-small-button" onClick={() => onOpenChat(chat.id)}>Open chat</button>
		</section>
	);
}
