import type { Chat, GlobalSessionRow, HarnessAgentRun, HarnessRun, HarnessRunDetail, SafeSessionRecord } from '../../lib/types';
import { agentRoleLabels, engineLabel, modelLabel, plural } from '../harness/vocabulary';
import { harnessRun } from './agentSessions';
import type { HarnessSessionRow, SessionKind, TerminalSessionRow } from './agentSessions';
import { transcriptActive } from '../workstream/useItemSessions';
import { Bot, MessageSquare, SquareTerminal, Trash2 } from 'lucide-react';
import { HxStatusBadge } from '../harness/HxStatusBadge';
import type { HxStatus } from '../harness/vocabulary';
import { formatAge, isSessionLive } from './sessionDisplay';
import { providerLabel } from '../ai-session/providerDisplay';
import { chatIdOf } from '../ai-session/terminalSessions';
import { chatTitle } from '../chat/chatDisplay';
import { useChatOf } from '../chat/chatSessions';
import { AgentFace, providerTone, roleTone } from '../../components/AgentFace';

export type SessionGlyph = { kind: 'spinner' | 'dot'; tone: 'live' | 'success' | 'danger' | 'neutral'; label: string; status: HxStatus };

/** What a session does. The chat of a chat's record tells whether it asks the person. */
export function sessionGlyph(record: SafeSessionRecord, chat?: Pick<Chat, 'state'>): SessionGlyph {
	if (isSessionLive(record) && chat?.state === 'asking') return { kind: 'dot', tone: 'neutral', label: 'Needs you', status: 'waiting' };
	if (isSessionLive(record)) return { kind: 'spinner', tone: 'live', label: record.state === 'starting' ? 'Starting' : 'Running', status: record.state === 'starting' ? 'starting' : 'working' };
	if (record.state === 'cancelled') return { kind: 'dot', tone: 'neutral', label: 'Cancelled', status: 'stopped' };
	// A chat has no process, so it has no exit code.
	if (record.state === 'exited' && chatIdOf(record) !== undefined) return { kind: 'dot', tone: 'success', label: 'Answered', status: 'done' };
	if (record.state === 'exited' && record.exitCode === 0) return { kind: 'dot', tone: 'success', label: 'Exited', status: 'done' };
	if (record.state === 'interrupted') return { kind: 'dot', tone: 'danger', label: 'Interrupted', status: 'needs_fix' };
	if (record.state === 'failed') return { kind: 'dot', tone: 'danger', label: 'Failed', status: 'failed' };
	return { kind: 'dot', tone: 'danger', label: 'Exited', status: 'failed' };
}

export function sessionTitle(row: GlobalSessionRow): string {
	return row.planTitle || row.record.intent || row.record.provider;
}

type CardProps = {
	selected: boolean;
	tabIndex: number;
	cardRef: (element: HTMLButtonElement | null) => void;
	onSelect: () => void;
	onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
};

// One line: what it is doing, which kind it is, one fact, and how long ago, and an optional short note under it.
// The group title or the page names the plan.
function SessionCardShell({ label, status, statusLabel, kind, tone, fact, note, age, card, after, chat = false }: {
	label: string;
	status: HxStatus;
	statusLabel: string;
	kind: SessionKind;
	/** The colour of the agent's face. */
	tone: string;
	fact: string;
	note?: string;
	age: string;
	card: CardProps;
	after?: React.ReactNode;
	/** An interactive session that is a chat. */
	chat?: boolean;
}) {
	const Icon = kind === 'harness' ? Bot : chat ? MessageSquare : SquareTerminal;
	return <li className="session-card-item">
		<button type="button" ref={card.cardRef} className={card.selected ? 'session-card selected' : 'session-card'} tabIndex={card.tabIndex} aria-current={card.selected ? 'true' : undefined} aria-label={label} title={label} onClick={card.onSelect} onKeyDown={card.onKeyDown}>
			<AgentFace status={status} tone={tone} size="sm" />
			<span className="session-card-text">
				<span className="session-card-line">
					<HxStatusBadge status={status} label={statusLabel} size="sm" className="session-card-state" />
					<Icon aria-hidden="true" size={13} className={`session-card-kind ${kind}`} />
					<span className="session-card-fact">{fact}</span>
					<span className="session-card-age" title={age}>{age.replace(/ ago$/, '')}</span>
				</span>
				{note && <span className="session-card-note">{note}</span>}
			</span>
		</button>
		{after}
	</li>;
}

export function SessionCard({ row, onRemove, ...card }: CardProps & { row: GlobalSessionRow; onRemove?: () => void }) {
	const chat = useChatOf()(row.record);
	const isChat = chatIdOf(row.record) !== undefined;
	const glyph = sessionGlyph(row.record, chat);
	const title = sessionTitle(row);
	const finished = !isSessionLive(row.record);
	const exit = finished && typeof row.record.exitCode === 'number' && row.record.exitCode !== 0 ? ` · Exit ${row.record.exitCode}` : '';
	const fact = `${providerLabel(row.record.provider)}${isChat ? ' · Chat' : ''}${exit}`;
	return <SessionCardShell chat={isChat} note={chat && chatTitle(chat)} label={`${title}, ${glyph.label}`} status={glyph.status} statusLabel={glyph.label} kind="interactive" tone={providerTone(row.record.provider)} fact={fact} age={formatAge(row.record.startedAt)} card={card}
		after={finished && onRemove && <button type="button" className="session-card-remove" aria-label={`Remove ${title} session`} title="Remove session" onClick={onRemove}><Trash2 size={14} /></button>} />;
}

export function SessionKindTag({ kind }: { kind: SessionKind }) {
	const Icon = kind === 'harness' ? Bot : SquareTerminal;
	return <span className={`hx-chip session-kind-tag ${kind}`}><Icon aria-hidden="true" size={12} />{kind === 'harness' ? 'Headless' : 'Interactive'}</span>;
}

export function harnessGlyph(agentRun: HarnessAgentRun): SessionGlyph {
	switch (agentRun.state) {
		case 'running': return { kind: 'spinner', tone: 'live', label: 'Working', status: 'working' };
		case 'queued': return { kind: 'dot', tone: 'neutral', label: 'Queued', status: 'up_next' };
		case 'failed': return { kind: 'dot', tone: 'danger', label: 'Failed', status: 'failed' };
		case 'interrupted': return { kind: 'dot', tone: 'danger', label: 'Interrupted', status: 'needs_fix' };
		case 'cancelled': return { kind: 'dot', tone: 'neutral', label: 'Stopped', status: 'stopped' };
		default:
			if (agentRun.verdict === 'changes_requested') return { kind: 'dot', tone: 'danger', label: 'Changes asked', status: 'needs_fix' };
			if (agentRun.verdict === 'approve') return { kind: 'dot', tone: 'success', label: 'Approved', status: 'done' };
			return { kind: 'dot', tone: 'success', label: 'Done', status: 'done' };
	}
}

export function harnessAgentTitle(agentRun: HarnessAgentRun): string {
	return `${agentRoleLabels[agentRun.role]} · round ${agentRun.round}`;
}

export function harnessAgentLabel(agentRun: HarnessAgentRun): string {
	return [engineLabel(agentRun.engine), modelLabel(agentRun.model)].filter(Boolean).join(' · ');
}

export function startedAgents(detail: HarnessRunDetail): HarnessAgentRun[] {
	return detail.agentRuns
		.filter((agentRun) => agentRun.state !== 'queued')
		.sort((a, b) => Date.parse(a.startedAt ?? '') - Date.parse(b.startedAt ?? ''));
}

export function focusAgent(detail: HarnessRunDetail): HarnessAgentRun | undefined {
	const started = startedAgents(detail);
	return started.find((agentRun) => agentRun.state === 'running') ?? started.at(-1);
}

export function harnessRunGlyph(run: HarnessRun): SessionGlyph {
	switch (run.state) {
		case 'running': return run.currentStage?.state === 'awaiting_approval'
			? { kind: 'dot', tone: 'live', label: 'Waiting on you', status: 'waiting' }
			: { kind: 'spinner', tone: 'live', label: 'Working', status: 'working' };
		case 'blocked': return { kind: 'dot', tone: 'live', label: 'Waiting on you', status: 'waiting' };
		case 'passed': return { kind: 'dot', tone: 'success', label: 'Done', status: 'done' };
		case 'failed': return { kind: 'dot', tone: 'danger', label: 'Failed', status: 'failed' };
		default: return { kind: 'dot', tone: 'neutral', label: 'Stopped', status: 'stopped' };
	}
}

export function HarnessSessionCard({ row, ...card }: CardProps & { row: HarnessSessionRow }) {
	const detail = row.runs[0];
	const run = harnessRun(row);
	const glyph = harnessRunGlyph(run);
	const agent = focusAgent(detail);
	const fact = [agent ? harnessAgentTitle(agent) : 'Headless run', row.runs.length > 1 ? plural(row.runs.length, 'run') : ''].filter(Boolean).join(' · ');
	return <SessionCardShell label={`${row.task ? `${row.key} ` : ''}headless run, ${glyph.label}`} status={glyph.status} statusLabel={glyph.label} kind="harness" tone={roleTone(agent?.role ?? 'planner')} fact={fact} age={formatAge(run.startedAt)} card={card} />;
}

export function terminalTitle(row: TerminalSessionRow): string {
	return row.planTitle || 'Claude Code';
}

// A Claude Code conversation in the person's own terminal: read only here.
export function TerminalSessionCard({ row, ...card }: CardProps & { row: TerminalSessionRow }) {
	const { transcript } = row;
	const active = transcriptActive(transcript);
	return <SessionCardShell label={`${terminalTitle(row)}, in your terminal, ${active ? 'active' : 'idle'}`} status={active ? 'working' : 'idle'} statusLabel={active ? 'Active' : 'Idle'} kind="interactive" tone={providerTone('claude')} fact="" note={transcript.topic} age={formatAge(transcript.lastActiveAt)} card={card} />;
}
