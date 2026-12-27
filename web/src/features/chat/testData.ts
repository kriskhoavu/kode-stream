import type { Chat, ChatEvent, ChatQuestion, ClaudeSession } from '../../lib/types';
import type { ChatPanes } from './chatPanes';

/** A time inside the days that Recent takes. Every row without a time of its own has this one, so they keep their order. */
const fresh = new Date().toISOString();

export function chat(id: string, change: Partial<Chat> = {}): Chat {
	return {
		id, title: `Chat ${id}`, engine: 'claude', state: 'idle', level: 'read', turns: 1,
		usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0 },
		transcriptMissing: false, createdAt: fresh, updatedAt: fresh, ...change
	};
}

export function question(id: string, change: Partial<ChatQuestion> = {}): ChatQuestion {
	return {
		id, tool: 'Edit', text: 'plans/P-1/plan.md', files: ['/work/docs/plans/P-1/plan.md'],
		input: { file_path: '/work/docs/plans/P-1/plan.md', old_string: 'Rollout\nTo do', new_string: 'Rollout\nA flag\nA pilot' },
		allowChat: true, expiresAt: '2026-01-01T00:30:00.000Z', ...change
	};
}

export function claudeSession(id: string, change: Partial<ClaudeSession> = {}): ClaudeSession {
	return { id, title: `Session ${id}`, source: 'desktop', directory: `/work/${id}`, messages: 2, updatedAt: fresh, ...change };
}

/** Panes that a test holds still, with the first one in focus and room for three. */
export function panesOf(keys: string[], change: Partial<ChatPanes> = {}): ChatPanes {
	return { keys, focus: 0, fit: 3, onPage: true, open: () => true, touch: () => undefined, close: () => undefined, drop: () => undefined, created: () => undefined, continued: () => undefined, ...change };
}

/** The browser's stream, driven by a test. */
export class FakeEventSource {
	static readonly CLOSED = 2;
	static instances: FakeEventSource[] = [];
	onmessage: ((message: { data: string }) => void) | null = null;
	onopen?: () => void;
	onerror: (() => void) | null = null;
	readyState = 1;
	constructor(public url: string) { FakeEventSource.instances.push(this); }
	/** The harness's feed names its events. A test sends them to `onmessage`. */
	addEventListener() { /* nothing to hear */ }
	close() { this.readyState = FakeEventSource.CLOSED; }
	send(...events: ChatEvent[]) { for (const event of events) this.onmessage?.({ data: JSON.stringify(event) }); }
	refuse() { this.readyState = FakeEventSource.CLOSED; this.onerror?.(); }
	static latest() { return FakeEventSource.instances.at(-1) as FakeEventSource; }
}
