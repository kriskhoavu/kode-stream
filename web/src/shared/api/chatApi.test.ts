import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '.';

function answer(body: unknown, status = 200) {
	const fetchMock = vi.fn((_path: string, _options?: RequestInit) => Promise.resolve(new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })));
	vi.stubGlobal('fetch', fetchMock);
	return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe('chat client', () => {
	it('sends each request to the route of its chat', async () => {
		const fetchMock = answer({ id: 'a b' });
		await api.createChat();
		await api.createChat({ workspaceId: 'w1', level: 'ask', itemKey: 'P-1' });
		await api.continueClaudeSession('s 1');
		await api.chat('a b');
		await api.renameChat('a b', 'Vouchers');
		await api.sendChatMessage('a b', 'Hello');
		await api.stopChat('a b');
		await api.openChatTerminal('a b');
		await api.setChatLevel('a b', 'edit');
		await api.answerQuestion('a b', 'q/1', 'allow_chat');
		await api.recordChatTask('a b', 't 1');
		await api.taskChat('t 1');
		await api.deleteChat('a b');
		expect(fetchMock.mock.calls.map(([path, options]) => [options?.method ?? 'GET', path, options?.body])).toEqual([
			['POST', '/api/chat/sessions', undefined],
			['POST', '/api/chat/sessions', '{"workspaceId":"w1","level":"ask","itemKey":"P-1"}'],
			['POST', '/api/chat/sessions', '{"fromClaudeSession":"s 1"}'],
			['GET', '/api/chat/sessions/a%20b', undefined],
			['PATCH', '/api/chat/sessions/a%20b', '{"title":"Vouchers"}'],
			['POST', '/api/chat/sessions/a%20b/messages', '{"text":"Hello"}'],
			['POST', '/api/chat/sessions/a%20b/stop', undefined],
			['POST', '/api/chat/sessions/a%20b/terminal', undefined],
			['PUT', '/api/chat/sessions/a%20b/level', '{"level":"edit"}'],
			['POST', '/api/chat/sessions/a%20b/questions/q%2F1', '{"decision":"allow_chat"}'],
			['POST', '/api/chat/sessions/a%20b/tasks', '{"taskId":"t 1"}'],
			['GET', '/api/chat/tasks/t%201', undefined],
			['DELETE', '/api/chat/sessions/a%20b', undefined]
		]);
		expect(api.chatEventsURL('a b')).toBe('/api/chat/sessions/a%20b/events');
	});

	it('reads the last page of turns, and an older one by its cursor', async () => {
		const fetchMock = answer({ turns: null, before: 0 });
		await expect(api.chatTurns('a')).resolves.toEqual({ turns: [], before: 0 });
		await api.chatTurns('a', 40);
		expect(fetchMock.mock.calls.map(([path]) => path)).toEqual(['/api/chat/sessions/a/turns', '/api/chat/sessions/a/turns?before=40']);
	});

	it('reads the Claude sessions and the turns of one', async () => {
		const fetchMock = answer(null);
		await expect(api.claudeSessions()).resolves.toEqual([]);
		answer({ turns: null });
		await expect(api.claudeSessionTurns('a b')).resolves.toEqual({ turns: [], before: 0 });
		const turns = answer({ turns: [], before: 0 });
		await api.claudeSessionTurns('a b', 40);
		expect([...fetchMock.mock.calls, ...turns.mock.calls].map(([path]) => path)).toEqual(['/api/chat/claude-sessions', '/api/chat/claude-sessions/a%20b/turns?before=40']);
	});

	it('reads an empty list, and keeps the code of a refused message', async () => {
		answer(null);
		await expect(api.chats()).resolves.toEqual([]);
		answer({ error: 'Too many chats answer at once.', code: 'turn_limit', recoveryHint: 'Wait for one to end.' }, 409);
		const refused = await api.sendChatMessage('a', 'Hello').catch((error: unknown) => error);
		expect(refused).toBeInstanceOf(ApiError);
		expect(refused).toMatchObject({ status: 409, code: 'turn_limit', recoveryHint: 'Wait for one to end.' });
	});
});
