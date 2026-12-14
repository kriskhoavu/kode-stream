import type { ClaudeTranscript, ClaudeTurn, GlobalSessionRow, HarnessRun, HarnessRunDetail, HarnessTask } from '../../lib/types';
import { isSessionLive } from './sessionDisplay';
import { transcriptActive } from '../workstream/useItemSessions';

// The list shows one harness row per ticket, never one per round.
export type SessionKind = 'interactive' | 'harness';

export interface HarnessSessionRow {
	key: string;
	task?: HarnessTask;
	runs: HarnessRunDetail[];
}

export function harnessRun(row: HarnessSessionRow): HarnessRun {
	return row.runs[0].run;
}

// A terminal row is a Claude Code conversation a person runs in their own terminal, outside Kode Stream.
export interface TerminalSessionRow {
	transcript: ClaudeTranscript;
	workspaceId: string;
	/** The item the conversation names, which Continue here attaches the new session to. */
	itemId?: string;
	planKey?: string;
	planTitle?: string;
}

export type AgentSession =
	| { kind: 'interactive'; id: string; row: GlobalSessionRow }
	| { kind: 'terminal'; id: string; terminal: TerminalSessionRow }
	| { kind: 'harness'; id: string; harness: HarnessSessionRow };

// A terminal conversation is interactive: a person types into it.
export function sessionKind(session: AgentSession): SessionKind {
	return session.kind === 'terminal' ? 'interactive' : session.kind;
}

export function interactiveSession(row: GlobalSessionRow): AgentSession {
	return { kind: 'interactive', id: row.record.id, row };
}

export function terminalSession(terminal: TerminalSessionRow): AgentSession {
	return { kind: 'terminal', id: `terminal:${terminal.transcript.sessionId}`, terminal };
}

export function harnessSession(harness: HarnessSessionRow): AgentSession {
	return { kind: 'harness', id: `harness:${harness.key}`, harness };
}

export function sessionIsLive(session: AgentSession): boolean {
	if (session.kind === 'interactive') return isSessionLive(session.row.record);
	if (session.kind === 'terminal') return transcriptActive(session.terminal.transcript);
	return harnessRun(session.harness).state === 'running';
}

export function sessionStartedAt(session: AgentSession): string {
	if (session.kind === 'interactive') return session.row.record.startedAt;
	if (session.kind === 'terminal') return session.terminal.transcript.lastActiveAt;
	return harnessRun(session.harness).startedAt;
}

export function sessionGroup(session: AgentSession): { key: string; title: string } {
	if (session.kind === 'harness') {
		const { task } = session.harness;
		if (!task) return { key: `run:${session.harness.key}`, title: harnessRun(session.harness).branch };
		return { key: `key:${task.source.key}`, title: `${task.source.key} · ${task.title}` };
	}
	if (session.kind === 'terminal') {
		const { planKey, planTitle } = session.terminal;
		if (planKey) return { key: `key:${planKey}`, title: planTitle ? `${planKey} · ${planTitle}` : planKey };
		return { key: 'terminal', title: 'Claude Code' };
	}
	const { row } = session;
	if (row.planKey) return { key: `key:${row.planKey}`, title: row.planTitle ? `${row.planKey} · ${row.planTitle}` : row.planKey };
	const label = row.planTitle || row.record.intent || row.record.provider;
	return { key: `label:${label}`, title: label };
}

export type PlanRef = { itemId: string; identifier?: string; title?: string };

function namesToken(text: string, token: string): boolean {
	const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	// A dash may follow the key, as in feature/PM-1-search, but a digit may not: PM-04 is not PM-042.
	return new RegExp(`(^|[^A-Za-z0-9_-])${escaped}($|[^A-Za-z0-9_])`, 'i').test(text);
}

/**
 * The plan a Claude Code conversation clearly belongs to, else none.
 * A conversation mentions many plans in passing, such as in a listing of the plans folder, so a mention alone is no match.
 * It belongs to a plan whose key alone its title or branch names, else to the one plan it mentions.
 */
export function transcriptPlan(transcript: ClaudeTranscript, plans: PlanRef[]): PlanRef | undefined {
	const named = plans.filter((plan) => Boolean(plan.identifier) && (namesToken(transcript.topic ?? '', plan.identifier!) || namesToken(transcript.branch ?? '', plan.identifier!)));
	if (named.length === 1) return named[0];
	if (named.length > 1) return undefined;
	if (transcript.itemIds.length !== 1) return undefined;
	return plans.find((plan) => plan.itemId === transcript.itemIds[0]);
}

/** The branch an agent works on: its session's, its conversation's or its run's, pushed or not. */
export function sessionBranch(session: AgentSession): string {
	if (session.kind === 'interactive') return session.row.record.requestedBranch;
	if (session.kind === 'terminal') return session.terminal.transcript.branch ?? '';
	const run = harnessRun(session.harness);
	return run.prUrl && run.remoteBranch ? run.remoteBranch : run.branch;
}

export function byLiveThenNewest(a: AgentSession, b: AgentSession): number {
	const liveDiff = Number(sessionIsLive(b)) - Number(sessionIsLive(a));
	if (liveDiff !== 0) return liveDiff;
	return Date.parse(sessionStartedAt(b)) - Date.parse(sessionStartedAt(a));
}

// Folder names in the path may hold spaces ("Application Support").
const worktreePath = /\/(?:Users|home|private|var|tmp)\/[^\n]*?\/harness\/worktrees\/[^/\s]+\/[^/\s]+(?:\/|(?=\s|$))/g;

export function readableTurns(turns: ClaudeTurn[] | undefined): ClaudeTurn[] | undefined {
	return turns?.map((turn) => (turn.role === 'tool' ? { ...turn, text: turn.text.replace(worktreePath, './') } : turn));
}
