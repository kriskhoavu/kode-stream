import type { Chat, ChatEvent, ChatPage, ClaudeTurn } from '../../lib/types';
import { chatAnswers } from './chatDisplay';
import type { AskedQuestion } from './question';

/**
 * What a page holds of one chat. A finished turn is added once and then stays, so a stopped answer, which the
 * transcript does not have, is still there when a later turn is read back from the transcript.
 */
export interface Conversation {
	chat?: Chat;
	/** The finished turns, unset until the first page is read. */
	turns?: ClaudeTurn[];
	/** How many of `turns` came from older pages. A position minus this stays the same when older turns come in. */
	older: number;
	/** The cursor of the next older page, 0 when nothing is older. */
	before: number;
	/** The running turn as the stream sends it, its message first. */
	live?: ClaudeTurn[];
	/** The turn in `live` ended before the first page was read. */
	ended?: { stopped: boolean };
	/** Where an answer was stopped: the position after its last entry, without `older`. */
	stops: number[];
	/** The questions of the turns that this page saw, oldest first. The transcript has none of them. */
	questions: AskedQuestion[];
	/** The engine's own words about the last failed turn. */
	error?: string;
}

export type ConversationAction =
	| ChatEvent
	/** The last page of the transcript, in place of everything held. */
	| { type: 'loaded'; page: ChatPage }
	| { type: 'older'; page: ChatPage }
	/** The last page of the transcript, for the turn that just ended. */
	| { type: 'recorded'; page: ChatPage };

/** The Claude session to read in place of the chat's own text. A chat that continues one has no text before its first turn. */
export function historyOf(chat?: Pick<Chat, 'origin' | 'turns'>): string | undefined {
	return chat?.turns === 0 ? chat.origin?.session : undefined;
}

export const emptyConversation: Conversation = { older: 0, before: 0, stops: [], questions: [] };

export function conversationReducer(state: Conversation, action: ConversationAction): Conversation {
	switch (action.type) {
		case 'chat': return { ...state, chat: action.chat, questions: heldQuestions(state.questions, action.chat) };
		case 'started': return {
			...state,
			chat: state.chat && { ...state.chat, state: 'answering', failure: undefined, transcriptMissing: false },
			live: [{ role: 'user', text: action.message, at: action.at }],
			ended: undefined,
			error: undefined
		};
		case 'text': {
			if (!state.live) return state;
			const last = state.live[state.live.length - 1];
			return { ...state, live: last.role === 'assistant' ? [...state.live.slice(0, -1), { ...last, text: last.text + action.text }] : [...state.live, { role: 'assistant', text: action.text, at: action.at }] };
		}
		case 'tool': return state.live ? { ...state, live: [...state.live, { role: 'tool', text: action.text, at: action.at }] } : state;
		case 'question': return {
			...state,
			chat: action.chat ?? (state.chat && { ...state.chat, state: 'asking', question: action.question }),
			questions: [...state.questions.filter(({ question }) => question.id !== action.question.id), { question: action.question, at: action.at }]
		};
		case 'answered': return {
			...state,
			chat: action.chat ?? state.chat,
			questions: state.questions.map((asked) => (asked.question.id === action.answer.questionId ? { ...asked, closed: undefined, answer: { decision: action.answer.decision, timedOut: action.answer.timedOut } } : asked))
		};
		case 'link':
		case 'task': return { ...state, chat: action.chat ?? state.chat };
		case 'ended': {
			const next = { ...state, chat: action.chat ?? state.chat, questions: closeQuestions(state.questions), error: action.error };
			if (!state.live) return next;
			if (!state.turns) return { ...next, ended: { stopped: Boolean(action.stopped) } };
			return close(next, state.turns, state.live, Boolean(action.stopped));
		}
		case 'loaded': {
			const { page } = action;
			const next = { ...state, turns: page.turns, older: 0, before: page.before, stops: [] };
			const over = state.ended ?? (state.live && !chatAnswers(state.chat) ? { stopped: false } : undefined);
			if (!state.live || !over) return next;
			const at = turnAt(page.turns, state.live);
			if (at < 0) return close(next, page.turns, state.live, over.stopped);
			return over.stopped || !answered(page.turns, at) ? close(next, page.turns.slice(0, at), state.live, over.stopped) : { ...next, live: undefined, ended: undefined };
		}
		case 'older': return state.turns ? { ...state, turns: [...action.page.turns, ...state.turns], older: state.older + action.page.turns.length, before: action.page.before } : state;
		case 'recorded': {
			// The transcript has the thoughts too, so its version of the turn replaces the streamed one.
			if (!state.turns || state.stops.includes(state.turns.length - state.older)) return state;
			const held = lastMessage(state.turns);
			const at = held < 0 ? -1 : turnAt(action.page.turns, state.turns.slice(held));
			if (at < 0 || (answered(state.turns, held) && !answered(action.page.turns, at))) return state;
			return { ...state, turns: [...state.turns.slice(0, held), ...action.page.turns.slice(at)] };
		}
		// A page that was open before an update may get an event it does not know.
		default: return state;
	}
}

function closeQuestions(questions: AskedQuestion[]): AskedQuestion[] {
	return questions.map((asked) => (asked.answer || asked.closed ? asked : { ...asked, closed: true }));
}

/** The questions after the chat was read again. An open question of a chat that asks may be one that no event told of. */
function heldQuestions(questions: AskedQuestion[], { state, question }: Chat): AskedQuestion[] {
	if (state !== 'asking') return closeQuestions(questions);
	return !question || questions.some((asked) => asked.question.id === question.id) ? questions : [...questions, { question }];
}

function close(state: Conversation, turns: ClaudeTurn[], live: ClaudeTurn[], stopped: boolean): Conversation {
	const all = [...turns, ...live];
	return { ...state, turns: all, live: undefined, ended: undefined, stops: stopped ? [...state.stops, all.length - state.older] : state.stops };
}

function lastMessage(turns: ClaudeTurn[]): number {
	return turns.map((turn) => turn.role).lastIndexOf('user');
}

/** Where a page holds the turn that starts with this message. Only its last turn can be it. */
function turnAt(page: ClaudeTurn[], turn: ClaudeTurn[]): number {
	const at = lastMessage(page);
	return at >= 0 && page[at].text.trim() === turn[0].text.trim() ? at : -1;
}

function answered(turns: ClaudeTurn[], from: number): boolean {
	return turns.slice(from).some((turn) => turn.role === 'assistant');
}

/** The turns to draw. A turn without any answer yet shows that the agent thinks. The stream does not send thoughts. */
export function shownTurns({ turns, live, ended }: Conversation): ClaudeTurn[] | undefined {
	if (!turns) return undefined;
	if (!live) return turns;
	return live.length === 1 && !ended ? [...turns, ...live, { role: 'thinking', text: '' }] : [...turns, ...live];
}

/** What the page says about how the last turn left the chat, besides a stop it saw itself. */
export function chatNotice({ chat, turns, live, stops, older, error }: Conversation): { tone: 'plain' | 'warning'; text: string; detail?: string } | undefined {
	if (!chat || live || chatAnswers(chat)) return undefined;
	if (chat.transcriptMissing) return { tone: 'warning', text: 'The text of this chat is gone, because Claude Code removed its transcript. A new message starts a new conversation.' };
	switch (chat.state) {
		case 'interrupted': return { tone: 'warning', text: 'The server stopped during the last turn, so its answer may not be complete. Send a message to go on.' };
		case 'failed': return { tone: 'warning', text: failureText(chat), detail: error };
		default: {
			// The last message of a Claude session's history is not one of this chat's.
			const unanswered = !historyOf(chat) && turns?.at(-1)?.role === 'user' && !stops.includes(turns.length - older);
			return unanswered ? { tone: 'plain', text: stoppedText } : undefined;
		}
	}
}

export const stoppedText = 'You stopped this reply.';

function failureText(chat: Chat): string {
	switch (chat.failure) {
		case 'timeout': return 'The last turn ran past its time limit and ended without an answer.';
		case 'no_result': return 'Claude Code ended the last turn without an answer.';
		default: return 'Claude Code reported an error, so the last turn failed.';
	}
}
