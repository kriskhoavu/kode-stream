import type { Chat, ChatDecision, ChatLevel, ChatNote, ChatPage, ChatTimelineEvent, ClaudeSession } from '../../lib/types';
import { request } from './http';

const sessions = '/api/chat/sessions';
const session = (id: string) => `${sessions}/${encodeURIComponent(id)}`;
const claudeSessions = '/api/chat/claude-sessions';

async function turnsPage(path: string, before?: number, signal?: AbortSignal): Promise<ChatPage> {
  const page = await request<ChatPage>(`${path}/turns${before ? `?before=${before}` : ''}`, { signal }, false);
  return { turns: page.turns ?? [], before: page.before ?? 0 };
}

export const chatApi = {
  chats: async () => {
    const chats = await request<unknown>(sessions, undefined, false);
    return Array.isArray(chats) ? chats as Chat[] : [];
  },
  chat: (id: string) => request<Chat>(session(id), undefined, false),
  /** An empty chat. Without a workspace it reads only. An item key needs the workspace of its card. */
  createChat: (chat?: { workspaceId: string; level?: ChatLevel; itemKey?: string }) => request<Chat>(sessions, { method: 'POST', ...(chat && { body: JSON.stringify(chat) }) }, false),
  /** A new chat that goes on from a Claude session. Refused with 404 for a session that is not in the list. */
  continueClaudeSession: (id: string) => request<Chat>(sessions, { method: 'POST', body: JSON.stringify({ fromClaudeSession: id }) }, false),
  renameChat: (id: string, title: string) => request<Chat>(session(id), { method: 'PATCH', body: JSON.stringify({ title }) }, false),
  /** Links the chat, moves its link, or removes it with null. A change of a link ends the answer that works on the old one. */
  linkChat: (id: string, workspaceId: string | null) => request<Chat>(session(id), { method: 'PATCH', body: JSON.stringify({ workspaceId }) }, false),
  /** Refused with 409 `turn_running` while the chat answers. Every choice takes back what the person allowed for the whole chat. */
  setChatLevel: (id: string, level: ChatLevel) => request<Chat>(`${session(id)}/level`, { method: 'PUT', body: JSON.stringify({ level }) }, false),
  /** Refused with 409 `question_closed` for a question that was answered, ran out of time or ended with its turn. */
  answerQuestion: (id: string, questionId: string, decision: ChatDecision) => request<Chat>(`${session(id)}/questions/${encodeURIComponent(questionId)}`, { method: 'POST', body: JSON.stringify({ decision }) }, false),
  chatTimeline: async (id: string, signal?: AbortSignal): Promise<ChatTimelineEvent[]> => (await request<{ events?: ChatTimelineEvent[] }>(`${session(id)}/timeline`, { signal }, false)).events ?? [],
  /** The person's chat that created a task. Refused with 404 when no chat of theirs did. */
  taskChat: (taskId: string, signal?: AbortSignal) => request<Chat>(`/api/chat/tasks/${encodeURIComponent(taskId)}`, { signal }, false),
  /** Notes in the chat the task that the person started for its card. Refused with 400 for a task of another key or workspace. */
  recordChatTask: (id: string, taskId: string) => request<Chat>(`${session(id)}/tasks`, { method: 'POST', body: JSON.stringify({ taskId }) }, false),
  /** The chat's notes, the lowest on the board first. */
  chatNotes: async (id: string, signal?: AbortSignal): Promise<ChatNote[]> => (await request<{ notes?: ChatNote[] }>(`${session(id)}/notes`, { signal }, false)).notes ?? [],
  /** Replaces the chat's notes with this board. */
  saveChatNotes: async (id: string, notes: ChatNote[]): Promise<ChatNote[]> => (await request<{ notes?: ChatNote[] }>(`${session(id)}/notes`, { method: 'PUT', body: JSON.stringify({ notes }) }, false)).notes ?? [],
  deleteChat: (id: string) => request<void>(session(id), { method: 'DELETE' }, false),
  /** Refused with 409 `turn_running` while the chat answers, `terminal_open` while a terminal holds the conversation, and `turn_limit` while too many chats answer. */
  sendChatMessage: (id: string, text: string) => request<Chat>(`${session(id)}/messages`, { method: 'POST', body: JSON.stringify({ text }) }, false),
  /** Resolves after the turn's process ended. */
  stopChat: (id: string) => request<Chat>(`${session(id)}/stop`, { method: 'POST' }, false),
  /** Resumes the conversation in a terminal, which the answer's `terminal` names. Refused with 409 `turn_running`, `terminal_open` or `not_on_checkout`. */
  openChatTerminal: (id: string) => request<Chat>(`${session(id)}/terminal`, { method: 'POST' }, false),
  /** The last entries, or the ones before a cursor. */
  chatTurns: (id: string, before?: number, signal?: AbortSignal) => turnsPage(session(id), before, signal),
  chatEventsURL: (id: string) => `${session(id)}/events`,
  /** The person's Claude sessions, last active first. */
  claudeSessions: async () => {
    const found = await request<unknown>(claudeSessions, undefined, false);
    return Array.isArray(found) ? found as ClaudeSession[] : [];
  },
  /** As `chatTurns`. Refused with 404 for a session that is not in the list. */
  claudeSessionTurns: (id: string, before?: number, signal?: AbortSignal) => turnsPage(`${claudeSessions}/${encodeURIComponent(id)}`, before, signal)
};
