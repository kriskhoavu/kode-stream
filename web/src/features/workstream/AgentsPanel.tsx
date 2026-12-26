import { useEffect, useState } from 'react';
import type { MouseEvent, PointerEvent } from 'react';
import { Bot, ChevronRight, Plus, X } from 'lucide-react';
import { ApiError, api } from '../../shared/api';
import { newIdempotencyKey } from '../../shared/api/idempotency';
import type { ClaudeTranscript, ClaudeTurn, EmbeddedAISessionResult, HarnessRun, HarnessRunDetail, SafeSessionRecord } from '../../lib/types';
import type { HarnessClient } from '../harness/harnessClient';
import { LiveTab } from '../harness/LiveTab';
import { RunPlanPanel } from '../harness/RunPlanPanel';
import { AISessionLaunchControl } from '../ai-session/AISessionLaunchControl';
import { AgentModeTile, agentModeHints } from '../ai-session/AgentModeTile';
import { AgentChip, providerLabel } from '../ai-session/providerDisplay';
import { SessionLifecycle } from '../ai-session/SessionLifecycle';
import { SessionRow } from '../ai-session/SessionRow';
import { TranscriptTurns } from '../ai-session/TranscriptTurns';
import { chatIdOf, openEmbeddedSession, showSessionWindow } from '../ai-session/terminalSessions';
import { chatTitle } from '../chat/chatDisplay';
import { chatNeed, useChatOf } from '../chat/chatSessions';
import { sessionGlyph } from '../sessions/SessionCard';
import { formatAge } from '../sessions/sessionDisplay';
import { transcriptActive, type ItemAgents } from './useItemSessions';
import { agentRoleLabels } from '../harness/vocabulary';
import './agents.css';
import { SlidingGroup } from '../../components/SlidingMarker';

// What the drawer opens on. `agents` is the Agents tab beside the document. Every other kind takes the document's place,
// but for a live session, which has a window of its own.
export type AgentFocus = { kind: 'session'; id: string } | { kind: 'transcript'; id: string } | { kind: 'harness'; id: string } | { kind: 'harness-plan'; id: string } | { kind: 'agents' };

export type AgentsMode = 'run' | 'sessions';

export interface AgentPaneHarness { client: HarnessClient; run?: HarnessRun; detail?: HarnessRunDetail; reload: () => Promise<unknown> }

const CLUSTER_LIMIT = 3;
const MAY_BE_OPEN_MS = 2 * 60_000;

function agentFocusKey(focus?: AgentFocus): string {
	return !focus ? '' : focus.kind === 'agents' ? 'agents' : `${focus.kind}:${focus.id}`;
}

export function claudeConversationOf(record: SafeSessionRecord): string | undefined {
	return /^embedded-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:-|$)/.exec(record.id)?.[1];
}

const stop = (event: MouseEvent | PointerEvent) => event.stopPropagation();

export function AgentCluster({ agents, title, onOpen }: { agents?: ItemAgents; title: string; onOpen: (focus: AgentFocus) => void }) {
	const chatOf = useChatOf();
	const live = agents?.live ?? [];
	const active = (agents?.transcripts ?? []).filter((transcript) => transcriptActive(transcript));
	const shown = live.slice(0, CLUSTER_LIMIT);
	const external = active.slice(0, Math.max(0, CLUSTER_LIMIT - shown.length));
	const hidden = live.length + active.length - shown.length - external.length;
	if (shown.length === 0 && external.length === 0) {
		return <button type="button" className="agent-cluster-launcher" aria-label={`Start an agent session for ${title}`} title="Start an agent session" onPointerDown={stop} onClick={(event) => { stop(event); onOpen({ kind: 'agents' }); }}>
			<Bot size={14} /><Plus size={10} className="agent-cluster-launcher-plus" />
		</button>;
	}
	return <span className="agent-cluster" role="group" aria-label={`Agents on ${title}`}>
		{shown.map((record) => <button key={record.id} type="button" className="agent-cluster-chip" aria-label={chatIdOf(record) === undefined ? `Open the running ${providerLabel(record.provider)} session` : chatNeed(chatOf(record)) ? 'Open the Claude chat that needs you' : 'Open the running Claude chat'} title={`${providerLabel(record.provider)} · ${sessionGlyph(record, chatOf(record)).label} · started ${formatAge(record.startedAt)}`} onPointerDown={stop} onClick={(event) => { stop(event); showSessionWindow(record); }}>
			<AgentChip live />
		</button>)}
		{external.map((transcript) => <button key={transcript.sessionId} type="button" className="agent-cluster-chip" aria-label="Open the Claude Code conversation active in your terminal" title={`Claude Code · active in your terminal · ${formatAge(transcript.lastActiveAt)}`} onPointerDown={stop} onClick={(event) => { stop(event); onOpen({ kind: 'transcript', id: transcript.sessionId }); }}>
			<AgentChip hollow />
		</button>)}
		{hidden > 0 && <button type="button" className="agent-cluster-more" aria-label={`Show all ${live.length + active.length} agents`} onPointerDown={stop} onClick={(event) => { stop(event); onOpen({ kind: 'agents' }); }}>+{hidden}</button>}
	</span>;
}

export function AgentsTab({ itemId, agents, focus, onFocus, onError, harnessRun, mode, onModeChange, onRunHeadless }: { itemId: string; agents?: ItemAgents; focus?: AgentFocus; onFocus: (focus: AgentFocus) => void; onError: (message: string) => void; harnessRun?: React.ReactNode; mode?: AgentsMode; onModeChange?: (mode: AgentsMode) => void; /** Hands the card to Headless, when it has no run yet. */ onRunHeadless?: () => void }) {
	const [earlierOpen, setEarlierOpen] = useState(false);
	const [message, setMessage] = useState('');
	const [ownMode, setOwnMode] = useState<AgentsMode>('run');
	const chatOf = useChatOf();
	const selected = agentFocusKey(focus);
	const live = agents?.live ?? [];
	const transcripts = agents?.transcripts ?? [];
	const ended = agents?.ended ?? [];
	const current: AgentsMode = harnessRun ? (mode ?? ownMode) : 'sessions';
	const setMode = (next: AgentsMode) => { setOwnMode(next); onModeChange?.(next); };
	return <section className="agents-tab" aria-label="Agents">
		{harnessRun && <SlidingGroup className="segmented-control segmented-control-compact agents-mode" role="tablist" aria-label="Agents mode">
			<button type="button" role="tab" aria-selected={current === 'run'} className={current === 'run' ? 'active' : ''} onClick={() => setMode('run')}>Headless run</button>
			<button type="button" role="tab" aria-selected={current === 'sessions'} className={current === 'sessions' ? 'active' : ''} onClick={() => setMode('sessions')}>Sessions</button>
		</SlidingGroup>}
		{current === 'run' && harnessRun}
		{current === 'sessions' && <>
		<div className="agents-tab-launch">
			<div className="agent-modes">
				<AISessionLaunchControl itemId={itemId} buttonLabel="New session" onLaunched={setMessage} onError={(caught) => onError(caught instanceof Error ? caught.message : 'The session could not be started.')} />
				{onRunHeadless && !harnessRun && <AgentModeTile icon={Bot} label="Run headless" hint={agentModeHints.headless} title="Headless plans, builds, tests and drafts a pull request in its own worktree" onClick={onRunHeadless} />}
			</div>
			{message && <p className="agents-tab-message" role="status">{message}</p>}
		</div>
		<AgentGroup title="Live" empty="No session is running for this card.">
			{live.map((record) => <li key={record.id}><SessionRow record={record} /></li>)}
		</AgentGroup>
		{transcripts.length > 0 && <AgentGroup title="In your terminal">
			{transcripts.map((transcript) => <AgentRow key={transcript.sessionId} selected={selected === `transcript:${transcript.sessionId}`} chip={<AgentChip hollow />} title="Claude Code" meta={[transcriptActive(transcript) ? 'Active' : 'Idle', `last ${formatAge(transcript.lastActiveAt)}`, `${transcript.messages} messages`, transcript.branch ?? '']} onClick={() => onFocus({ kind: 'transcript', id: transcript.sessionId })} />)}
		</AgentGroup>}
		{ended.length > 0 && <section className="agents-group">
			<button type="button" className="agents-group-toggle" aria-expanded={earlierOpen} onClick={() => setEarlierOpen((open) => !open)}><ChevronRight size={13} /> Earlier <span>{ended.length}</span></button>
			{earlierOpen && <ul>{ended.map((record) => <AgentRow key={record.id} selected={selected === `session:${record.id}`} chip={<AgentChip />} title={chatIdOf(record) === undefined ? providerLabel(record.provider) : `${providerLabel(record.provider)} · ${chatTitle(chatOf(record))}`} meta={[sessionGlyph(record).label, formatAge(record.startedAt), record.requestedBranch]} onClick={() => { if (chatIdOf(record) === undefined) onFocus({ kind: 'session', id: record.id }); else showSessionWindow(record); }} />)}</ul>}
		</section>}
		</>}
	</section>;
}

function AgentGroup({ title, empty, children }: { title: string; empty?: string; children: React.ReactNode[] }) {
	return <section className="agents-group">
		<h4>{title}</h4>
		{children.length > 0 ? <ul>{children}</ul> : empty && <p className="agents-empty">{empty}</p>}
	</section>;
}

function AgentRow({ selected, chip, title, meta, onClick }: { selected: boolean; chip: React.ReactNode; title: string; meta: string[]; onClick: () => void }) {
	return <li><button type="button" className={selected ? 'agent-row selected' : 'agent-row'} aria-current={selected ? 'true' : undefined} onClick={onClick}>
		{chip}
		<span className="agent-row-body"><strong>{title}</strong><span>{meta.filter(Boolean).join(' · ')}</span></span>
	</button></li>;
}

export function AgentPane({ focus, itemId, workspaceId, agents, loaded = false, harness, onBack, onReload }: { focus?: AgentFocus; itemId: string; workspaceId?: string; agents?: ItemAgents; /** The sessions are read, so one that is not in `agents` does not exist. */ loaded?: boolean; harness?: AgentPaneHarness; onBack: () => void; onReload: () => Promise<unknown> | void }) {
	const close = <button type="button" className="icon-button" aria-label="Close agent" title="Show the document" onClick={onBack}><X size={16} /></button>;
	// A resumed conversation is live again, so it opens in the window and the document comes back.
	const resumed = (result: EmbeddedAISessionResult) => {
		openEmbeddedSession(result);
		void onReload();
		onBack();
	};
	switch (focus?.kind) {
		case 'session': return <EndedSessionPane key={focus.id} record={agents?.ended.find((candidate) => candidate.id === focus.id)} itemId={itemId} missing={loaded && !agents?.live.some((candidate) => candidate.id === focus.id)} close={close} onBack={onBack} onResumed={resumed} />;
		case 'transcript': return <TranscriptPane conversation={focus.id} transcript={agents?.transcripts.find((candidate) => candidate.sessionId === focus.id)} itemId={itemId} workspaceId={workspaceId} close={close} onResumed={resumed} />;
		case 'harness': return <HarnessConversationPane agentRunId={focus.id} harness={harness} close={close} />;
		case 'harness-plan': return <section className="agent-pane agent-pane-harness hx" aria-label="The headless run's plan">
			<header className="agent-pane-header"><span className="agent-pane-title"><Bot size={14} aria-hidden="true" /><strong>Headless</strong><span>The plan, not merged yet</span></span>{close}</header>
			<div className="agent-pane-body agent-pane-harness-body">{harness?.run ? <RunPlanPanel client={harness.client} run={harness.run} /> : <p className="agents-empty">Headless is not available here.</p>}</div>
		</section>;
		default: return null;
	}
}

function EndedSessionPane({ record, missing, itemId, close, onBack, onResumed }: { record?: SafeSessionRecord; /** Without a record: this card has no such session. */ missing: boolean; itemId: string; close: React.ReactNode; onBack: () => void; onResumed: (result: EmbeddedAISessionResult) => void }) {
	const [error, setError] = useState('');
	const [resuming, setResuming] = useState(false);
	if (!record) {
		return <section className="agent-pane" aria-label="Agent">
			<header className="agent-pane-header"><span className="agent-pane-title" />{close}</header>
			{missing
				? <div className="agent-pane-placeholder" role="alert"><p>This card has no such session. Its record was removed, or the link is wrong.</p><button type="button" className="secondary" onClick={onBack}>Show the document</button></div>
				: <p className="agent-pane-placeholder" role="status">Loading session…</p>}
		</section>;
	}
	const conversation = claudeConversationOf(record);
	const resume = async () => {
		if (!conversation) return;
		setResuming(true);
		setError('');
		try {
			onResumed(await api.startEmbeddedAISession(itemId, { provider: record.provider, contextMode: 'card_context', resumeClaudeSessionId: conversation, idempotencyKey: newIdempotencyKey(), columns: 80, rows: 24 }));
		} catch (caught) {
			setError(caught instanceof Error ? caught.message : 'The conversation could not be resumed.');
			setResuming(false);
		}
	};
	return <section className="agent-pane" aria-label={`${providerLabel(record.provider)} session`}>
		<header className="agent-pane-header">
			<span className="agent-pane-title"><AgentChip /><strong>{providerLabel(record.provider)}</strong><span>{sessionGlyph(record).label} · {record.requestedBranch}</span></span>
			{conversation && <button type="button" className="primary" disabled={resuming} onClick={() => void resume()}>{resuming ? 'Resuming…' : 'Continue here'}</button>}
			{close}
		</header>
		{error && <p className="error" role="alert">{error}</p>}
		<div className="agent-pane-body"><SessionLifecycle record={record} classPrefix="agent-pane-terminal" /></div>
	</section>;
}

function TranscriptPane({ conversation, transcript, itemId, workspaceId, close, onResumed }: { conversation: string; transcript?: ClaudeTranscript; itemId: string; workspaceId?: string; close: React.ReactNode; onResumed: (result: EmbeddedAISessionResult) => void }) {
	const [turns, setTurns] = useState<ClaudeTurn[]>();
	const [error, setError] = useState('');
	const [resuming, setResuming] = useState(false);
	useEffect(() => {
		if (!workspaceId) return;
		const controller = new AbortController();
		setTurns(undefined);
		setError('');
		api.claudeTranscriptTail(workspaceId, conversation, 20, controller.signal)
			.then((result) => { if (!controller.signal.aborted) setTurns(result); })
			.catch((caught) => { if (!controller.signal.aborted) setError(caught instanceof ApiError && caught.status === 404 ? 'This conversation is no longer in the workspace.' : 'The conversation could not be read.'); });
		return () => controller.abort();
	}, [conversation, workspaceId, transcript?.lastActiveAt]);
	const mayBeOpen = transcript ? Date.now() - Date.parse(transcript.lastActiveAt) <= MAY_BE_OPEN_MS : false;
	const resume = async () => {
		setResuming(true);
		setError('');
		try {
			onResumed(await api.startEmbeddedAISession(itemId, { provider: 'claude', contextMode: 'card_context', resumeClaudeSessionId: conversation, idempotencyKey: newIdempotencyKey(), columns: 80, rows: 24 }));
		} catch (caught) {
			setError(caught instanceof Error ? caught.message : 'The conversation could not be resumed.');
		} finally {
			setResuming(false);
		}
	};
	return <section className="agent-pane" aria-label="Claude Code conversation">
		<header className="agent-pane-header">
			<span className="agent-pane-title"><AgentChip hollow /><strong>Claude Code</strong><span>{transcript ? `In your terminal · last ${formatAge(transcript.lastActiveAt)}` : 'In your terminal'}</span></span>
			<button type="button" className="primary" disabled={resuming} onClick={() => void resume()}>{resuming ? 'Resuming…' : 'Continue here'}</button>
			{close}
		</header>
		{mayBeOpen && <p className="agent-pane-warning" role="note">This conversation goes on in place, so if it is still open in your terminal, close it there first, or one of the two can lose a turn.</p>}
		{error && <p className="error" role="alert">{error}</p>}
		<TranscriptTurns turns={turns} label="Latest turns" placeholder={error ? undefined : 'Reading the conversation…'} />
	</section>;
}

function HarnessConversationPane({ agentRunId, harness, close }: { agentRunId: string; harness?: AgentPaneHarness; close: React.ReactNode }) {
	const detail = harness?.detail;
	const agentRuns = detail?.agentRuns ?? (harness?.run?.activeAgentRun ? [harness.run.activeAgentRun] : []);
	const selected = agentRuns.find((agentRun) => agentRun.id === agentRunId);
	return <section className="agent-pane agent-pane-harness hx" aria-label="Headless conversation">
		<header className="agent-pane-header">
			<span className="agent-pane-title"><Bot size={14} aria-hidden="true" /><strong>Headless</strong><span>{selected ? `${agentRoleLabels[selected.role]} · round ${selected.round}` : 'Conversation'}</span></span>
			{close}
		</header>
		<div className="agent-pane-body agent-pane-harness-body">
			{harness ? <LiveTab client={harness.client} focus={agentRunId} stages={detail?.stages ?? []} agentRuns={agentRuns} onReload={harness.reload} /> : <p className="agents-empty">Headless is not available here.</p>}
		</div>
	</section>;
}
