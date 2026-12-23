import type { Chat, ChatPage, ChatTimelineEvent } from '../../lib/types';
import { request } from './http';

const sessions = '/api/chat/sessions';
const session = (id: string) => `${sessions}/${encodeURIComponent(id)}`;

export const chatApi = {
  chats: async () => {
    const chats = await request<unknown>(sessions, undefined, false);
    return Array.isArray(chats) ? chats as Chat[] : [];
  },
  chat: (id: string) => request<Chat>(session(id), undefined, false),
  createChat: () => request<Chat>(sessions, { method: 'POST' }, false),
  renameChat: (id: string, title: string) => request<Chat>(session(id), { method: 'PATCH', body: JSON.stringify({ title }) }, false),
  /** Links the chat, moves its link, or removes it with null. A change of a link ends the answer that works on the old one. */
  linkChat: (id: string, workspaceId: string | null) => request<Chat>(session(id), { method: 'PATCH', body: JSON.stringify({ workspaceId }) }, false),
  chatTimeline: async (id: string, signal?: AbortSignal): Promise<ChatTimelineEvent[]> => (await request<{ events?: ChatTimelineEvent[] }>(`${session(id)}/timeline`, { signal }, false)).events ?? [],
  /** The person's chat that created a task. Refused with 404 when no chat of theirs did. */
  taskChat: (taskId: string, signal?: AbortSignal) => request<Chat>(`/api/chat/tasks/${encodeURIComponent(taskId)}`, { signal }, false),
  deleteChat: (id: string) => request<void>(session(id), { method: 'DELETE' }, false),
  /** Refused with 409 `turn_running` while the chat answers, and `turn_limit` while too many chats do. */
  sendChatMessage: (id: string, text: string) => request<Chat>(`${session(id)}/messages`, { method: 'POST', body: JSON.stringify({ text }) }, false),
  /** Resolves after the turn's process ended. */
  stopChat: (id: string) => request<Chat>(`${session(id)}/stop`, { method: 'POST' }, false),
  /** The last entries, or the ones before a cursor. */
  chatTurns: async (id: string, before?: number, signal?: AbortSignal): Promise<ChatPage> => {
    const page = await request<ChatPage>(`${session(id)}/turns${before ? `?before=${before}` : ''}`, { signal }, false);
    return { turns: page.turns ?? [], before: page.before ?? 0 };
  },
  chatEventsURL: (id: string) => `${session(id)}/events`
};
