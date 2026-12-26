import { describe, expect, it } from 'vitest';
import type { ClaudeTurn } from '../../lib/types';
import { chatNotice, conversationReducer, emptyConversation, shownTurns, stoppedText, type Conversation, type ConversationAction } from './conversation';
import { questionChange, changeSize } from './question';
import { chat, question } from './testData';

const user = (text: string): ClaudeTurn => ({ role: 'user', text });
const claude = (text: string): ClaudeTurn => ({ role: 'assistant', text });
const thought = (text: string): ClaudeTurn => ({ role: 'thinking', text });
const after = (...actions: ConversationAction[]): Conversation => actions.reduce(conversationReducer, emptyConversation);
const idle = chat('a');
const answering = chat('a', { state: 'answering' });

describe('conversationReducer', () => {
	it('grows one answer from its pieces, and starts another after a tool call', () => {
		const state = after({ type: 'chat', chat: idle }, { type: 'loaded', page: { turns: [], before: 0 } }, { type: 'started', message: 'Hello' });
		expect(shownTurns(state)?.map((turn) => turn.role)).toEqual(['user', 'thinking']);
		const grown = [{ type: 'text', text: 'One' }, { type: 'text', text: ' two' }, { type: 'tool', tool: 'Read', text: 'Read · a.md' }, { type: 'text', text: 'Three' }].reduce((held, event) => conversationReducer(held, event as ConversationAction), state);
		expect(shownTurns(grown)).toEqual([{ role: 'user', text: 'Hello', at: undefined }, claude('One two'), { role: 'tool', text: 'Read · a.md' }, claude('Three')]);
		expect(grown.chat?.state).toBe('answering');
	});

	it('replaces an ended turn with what the transcript holds of it', () => {
		const state = after({ type: 'chat', chat: idle }, { type: 'loaded', page: { turns: [], before: 0 } }, { type: 'started', message: 'Hello' }, { type: 'text', text: 'Hi' }, { type: 'ended', chat: idle });
		expect(state.turns).toEqual([user('Hello'), claude('Hi')].map((turn, at) => at === 0 ? { ...turn, at: undefined } : turn));
		const recorded = conversationReducer(state, { type: 'recorded', page: { turns: [user('Hello'), thought('A greeting'), claude('Hi')], before: 0 } });
		expect(recorded.turns).toEqual([user('Hello'), thought('A greeting'), claude('Hi')]);
		// A transcript that is not written yet takes nothing off the screen.
		expect(conversationReducer(state, { type: 'recorded', page: { turns: [user('Hello')], before: 0 } }).turns).toHaveLength(2);
	});

	it('keeps a stopped answer when a later turn is recorded', () => {
		const state = after(
			{ type: 'chat', chat: idle }, { type: 'loaded', page: { turns: [], before: 0 } },
			{ type: 'started', message: 'Tell me a story' }, { type: 'text', text: 'Once upon' }, { type: 'ended', chat: idle, stopped: true },
			{ type: 'recorded', page: { turns: [user('Tell me a story')], before: 0 } }
		);
		expect(state.turns?.at(-1)).toEqual(claude('Once upon'));
		expect(state.stops).toEqual([2]);
		const next = [{ type: 'started', message: 'Shorter' }, { type: 'text', text: 'The end.' }, { type: 'ended', chat: idle }, { type: 'recorded', page: { turns: [user('Tell me a story'), user('Shorter'), claude('The end.')], before: 0 } }].reduce((held, event) => conversationReducer(held, event as ConversationAction), state);
		expect(next.turns?.map((turn) => turn.text)).toEqual(['Tell me a story', 'Once upon', 'Shorter', 'The end.']);
		expect(next.stops).toEqual([2]);
	});

	it('keeps a turn that ended before the first page was read, once', () => {
		const events: ConversationAction[] = [{ type: 'chat', chat: answering }, { type: 'started', message: 'Hello' }, { type: 'text', text: 'Hi' }, { type: 'ended', chat: idle }];
		expect(after(...events, { type: 'loaded', page: { turns: [user('Hello'), claude('Hi')], before: 0 } }).turns).toEqual([user('Hello'), claude('Hi')]);
		const stopped = after(...events.slice(0, 3), { type: 'ended', chat: idle, stopped: true }, { type: 'loaded', page: { turns: [user('Hello')], before: 0 } });
		expect(stopped.turns?.map((turn) => turn.text)).toEqual(['Hello', 'Hi']);
		expect(stopped.stops).toEqual([2]);
	});

	it('leaves the page as it is on an event it does not know', () => {
		const state = after({ type: 'chat', chat: idle });
		expect(conversationReducer(state, { type: 'later' } as unknown as ConversationAction)).toBe(state);
	});

	it('puts older turns first and leaves the stops where they were', () => {
		const state = after({ type: 'chat', chat: idle }, { type: 'loaded', page: { turns: [user('B'), claude('b')], before: 2 } }, { type: 'older', page: { turns: [user('A'), claude('a')], before: 0 } });
		expect(state.turns?.map((turn) => turn.text)).toEqual(['A', 'a', 'B', 'b']);
		expect(state).toMatchObject({ older: 2, before: 0 });
		const stopped = [{ type: 'started', message: 'C' }, { type: 'text', text: 'c' }, { type: 'ended', chat: idle, stopped: true }].reduce((held, event) => conversationReducer(held, event as ConversationAction), state);
		expect(stopped.stops).toEqual([4]);
	});
});

describe('chatNotice', () => {
	const shown = (change: Parameters<typeof chat>[1], more: Partial<Conversation> = {}) => chatNotice({ ...emptyConversation, chat: chat('a', change), turns: [user('Hello')], ...more });

	it('says how the last turn left the chat', () => {
		expect(shown({ state: 'interrupted' })?.text).toMatch(/server stopped during the last turn/);
		expect(shown({ state: 'failed', failure: 'timeout' })?.text).toMatch(/time limit/);
		expect(shown({ state: 'failed', failure: 'no_result' })?.text).toMatch(/without an answer/);
		expect(shown({ state: 'failed', failure: 'engine_error' }, { error: 'overloaded' })).toMatchObject({ tone: 'warning', detail: 'overloaded' });
		expect(shown({ transcriptMissing: true })?.text).toMatch(/text of this chat is gone/);
	});

	it('names a stop only where the transcript has no answer and the page did not draw the stop itself', () => {
		expect(shown({})).toEqual({ tone: 'plain', text: stoppedText });
		expect(shown({}, { stops: [1] })).toBeUndefined();
		expect(shown({}, { turns: [user('Hello'), claude('Hi')] })).toBeUndefined();
		expect(shown({ state: 'answering' })).toBeUndefined();
	});
});

describe('the questions of a conversation', () => {
	const asking = chat('a', { state: 'asking', question: question('q1') });
	const running: ConversationAction[] = [{ type: 'chat', chat: idle }, { type: 'loaded', page: { turns: [], before: 0 } }, { type: 'started', message: 'Hello' }, { type: 'tool', tool: 'Edit', text: 'Edit · plan.md' }];

	it('waits with an open question, and goes on with its answer', () => {
		const open = after(...running, { type: 'question', question: question('q1'), chat: asking });
		expect(open.chat?.state).toBe('asking');
		const answered = conversationReducer(open, { type: 'answered', answer: { questionId: 'q1', decision: 'deny', timedOut: true }, chat: answering });
		expect(answered.chat?.state).toBe('answering');
		expect(answered.questions[0].answer).toEqual({ decision: 'deny', timedOut: true });
		// The answer stays when the turn ends and its text comes from the transcript.
		const ended = conversationReducer(answered, { type: 'ended', chat: idle });
		expect(ended.questions[0]).toMatchObject({ answer: { decision: 'deny' } });
		expect(ended.questions[0].closed).toBeUndefined();
	});

	it('closes a question that its turn left without an answer', () => {
		expect(after(...running, { type: 'question', question: question('q1'), chat: asking }, { type: 'ended', chat: idle, stopped: true }).questions[0].closed).toBe(true);
		expect(after(...running, { type: 'question', question: question('q1'), chat: asking }, { type: 'chat', chat: idle }).questions[0].closed).toBe(true);
	});

	it('takes the open question from the chat, and holds it once when the stream sends it too', () => {
		const loaded = after({ type: 'chat', chat: asking });
		expect(loaded.questions).toHaveLength(1);
		const replayed = [{ type: 'started', message: 'Hello' }, { type: 'question', question: question('q1'), at: '2026-01-01T00:00:00.000Z', chat: asking }].reduce((held, event) => conversationReducer(held, event as ConversationAction), loaded);
		expect(replayed.questions).toEqual([{ question: question('q1'), at: '2026-01-01T00:00:00.000Z' }]);
		expect(replayed.chat?.state).toBe('asking');
	});
});

describe('the change of a question', () => {
	it('sets the lines that differ apart from the ones around them', () => {
		const change = questionChange(question('q', { input: { file_path: 'a', old_string: 'a\nb\nc', new_string: 'a\nB\nB2\nc' } }));
		expect(change).toEqual([[{ type: 'same', text: 'a' }, { type: 'removed', text: 'b' }, { type: 'added', text: 'B' }, { type: 'added', text: 'B2' }, { type: 'same', text: 'c' }]]);
		expect(changeSize(change)).toBe('2 lines added, 1 line removed');
	});

	it('is the whole text of a new file, and nothing for a command', () => {
		expect(questionChange(question('q', { tool: 'Write', input: { file_path: 'a', content: 'one\ntwo\n' } }))[0].map((line) => line.text)).toEqual(['one', 'two']);
		expect(questionChange(question('q', { tool: 'Bash', input: { command: 'ls' } }))).toEqual([]);
	});
});
