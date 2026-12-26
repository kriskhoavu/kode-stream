import type { ChatDecision, ChatQuestion } from '../../lib/types';

/** A question as the page holds it: open, answered, or closed with its turn. */
export interface AskedQuestion {
	question: ChatQuestion;
	/** When it was asked. Unset for one that the page read from the chat alone. */
	at?: string;
	answer?: { decision: ChatDecision; timedOut?: boolean };
	/** The turn ended before an answer. */
	closed?: boolean;
}

/** What a question asks for, after the agent's name. */
const wishes: Record<string, string> = {
	Edit: 'edit a file',
	MultiEdit: 'edit a file',
	NotebookEdit: 'edit a notebook',
	Write: 'write a file',
	Read: 'read a file',
	Bash: 'run a command'
};

export function questionWish({ tool }: Pick<ChatQuestion, 'tool'>): string {
	return wishes[tool] ?? `use ${tool}`;
}

/** The question in one line, for a row that names its chat already. */
export function questionAsk(question: ChatQuestion): string {
	return `Asks to ${shortWish(question)}`;
}

/** What the agent needs from the person, after "Needs you". */
export function questionNeed(question: ChatQuestion): string {
	return `allow it to ${shortWish(question)}`;
}

function shortWish(question: ChatQuestion): string {
	const file = questionFile(question)?.split('/').pop();
	return file ? `${questionWish(question).replace(/ a (file|notebook)$/, '')} ${file}` : questionWish(question);
}

function text(value: unknown): string | undefined {
	return typeof value === 'string' && value !== '' ? value : undefined;
}

export function questionFile({ input, files }: ChatQuestion): string | undefined {
	return text(input.file_path) ?? text(input.notebook_path) ?? files?.[0];
}

export function questionCommand({ tool, input }: ChatQuestion): string | undefined {
	return tool === 'Bash' ? text(input.command) : undefined;
}

export interface ChangeLine { type: 'same' | 'removed' | 'added'; text: string; }

/** The change that a question asks for, one list of lines for each place it changes. Empty for a call that is no edit. */
export function questionChange({ tool, input }: ChatQuestion): ChangeLine[][] {
	switch (tool) {
		case 'Write': return [lines(input.content).map((line) => ({ type: 'added', text: line }))];
		case 'NotebookEdit': return [lines(input.new_source).map((line) => ({ type: 'added', text: line }))];
		case 'Edit': return [replaced(input)];
		case 'MultiEdit': return Array.isArray(input.edits) ? input.edits.map((edit) => replaced((edit ?? {}) as Record<string, unknown>)) : [];
		default: return [];
	}
}

/** The lines both texts start and end with stand once, so only what differs reads as changed. */
function replaced(edit: Record<string, unknown>): ChangeLine[] {
	const before = lines(edit.old_string);
	const after = lines(edit.new_string);
	const shortest = Math.min(before.length, after.length);
	let head = 0;
	while (head < shortest && before[head] === after[head]) head++;
	let tail = 0;
	while (tail < shortest - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
	const as = (type: ChangeLine['type']) => (line: string): ChangeLine => ({ type, text: line });
	return [
		...before.slice(0, head).map(as('same')),
		...before.slice(head, before.length - tail).map(as('removed')),
		...after.slice(head, after.length - tail).map(as('added')),
		...before.slice(before.length - tail).map(as('same'))
	];
}

function lines(value: unknown): string[] {
	return typeof value === 'string' && value !== '' ? value.replace(/\n$/, '').split('\n') : [];
}

/** How much a change adds and removes, in words. */
export function changeSize(change: ChangeLine[][]): string {
	const count = (type: ChangeLine['type']) => change.flat().filter((line) => line.type === type).length;
	const added = count('added');
	const removed = count('removed');
	const plural = (lineCount: number) => `${lineCount} ${lineCount === 1 ? 'line' : 'lines'}`;
	return [added > 0 && `${plural(added)} added`, removed > 0 && `${plural(removed)} removed`].filter(Boolean).join(', ');
}
