import { useEffect, useRef, useState } from 'react';
import type { MouseEvent, PointerEvent } from 'react';
import { ArrowLeft, Bot, ChevronRight, GitCompare, PanelBottomOpen, Plus, TerminalSquare } from 'lucide-react';
import { ApiError, api } from '../../shared/api';
import { newIdempotencyKey } from '../../shared/api/idempotency';
import type { ClaudeTranscript, ClaudeTurn, EmbeddedAISessionResult, HarnessRun, HarnessRunDetail, SafeSessionRecord } from '../../lib/types';
import type { HarnessClient } from '../harness/harnessClient';
import { LiveTab } from '../harness/LiveTab';
import { RunPlanPanel } from '../harness/RunPlanPanel';
import { AISessionLaunchControl } from '../ai-session/AISessionLaunchControl';
import { AgentModeTile, agentModeHints } from '../ai-session/AgentModeTile';
import { AgentChip, providerLabel } from '../ai-session/providerDisplay';
import { SessionTerminal } from '../ai-session/SessionTerminal';
import { TranscriptTurns } from '../ai-session/TranscriptTurns';
import { handOffToDock } from '../ai-session/terminalSessions';
import { SessionChangesPanel } from '../sessions/SessionChangesPanel';
import { sessionGlyph } from '../sessions/SessionCard';
import { formatAge } from '../sessions/sessionDisplay';
import { transcriptActive, type ItemAgents } from './useItemSessions';
import { agentRoleLabels } from '../harness/vocabulary';
import './agents.css';
import { SlidingGroup } from '../../components/SlidingMarker';

export type AgentFocus = { kind: 'session'; id: string } | { kind: 'transcript'; id: string } | { kind: 'harness'; id: string } | { kind: 'harness-plan'; id: string } | { kind: 'launch' };

export type AgentsMode = 'run' | 'sessions';

export interface AgentPaneHarness { client: HarnessClient; run?: HarnessRun; detail?: HarnessRunDetail; reload: () => Promise<unknown> }

const CLUSTER_LIMIT = 3;
const MAY_BE_OPEN_MS = 2 * 60_000;

export function agentFocusKey(focus?: AgentFocus): string {
	return !focus ? '' : focus.kind === 'launch' ? 'launch' : `${focus.kind}:${focus.id}`;
}

export function claudeConversationOf(record: SafeSessionRecord): string | undefined {
	return /^embedded-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:-|$)/.exec(record.id)?.[1];
}

const stop = (event: MouseEvent | PointerEvent) => event.stopPropagation();


export function AgentCluster({ agents, title, onOpen }: { agents?: ItemAgents; title: string; onOpen: (focus: AgentFocus) => void }) {
	const live = agents?.live ?? [];
	const active = (agents?.transcripts ?? []).filter((transcript) => transcriptActive(transcript));
	const shown = live.slice(0, CLUSTER_LIMIT);
	const external = active.slice(0, Math.max(0, CLUSTER_LIMIT - shown.length));
	const hidden = live.length + active.length - shown.length - external.length;
	if (shown.length === 0 && external.length === 0) {
		return <button type="button" className="agent-cluster-launcher" aria-label={`Start an agent session for ${title}`} title="Start an agent session" onPointerDown={stop} onClick={(event) => { stop(event); onOpen({ kind: 'launch' }); }}>
			<Bot size={14} /><Plus size={10} className="agent-cluster-launcher-plus" />
		</button>;
	}
	return <span className="agent-cluster" role="group" aria-label={`Agents on ${title}`}>
		{shown.map((record) => <button key={record.id} type="button" className="agent-cluster-chip" aria-label={`Open the running ${providerLabel(record.provider)} session`} title={`${providerLabel(record.provider)} · ${sessionGlyph(record).label} · started ${formatAge(record.startedAt)}`} onPointerDown={stop} onClick={(event) => { stop(event); onOpen({ kind: 'session', id: record.id }); }}>
			<AgentChip live />
		</button>)}
		{external.map((transcript) => <button key={transcript.sessionId} type="button" className="agent-cluster-chip" aria-label="Open the Claude Code conversation active in your terminal" title={`Claude Code · active in your terminal · ${formatAge(transcript.lastActiveAt)}`} onPointerDown={stop} onClick={(event) => { stop(event); onOpen({ kind: 'transcript', id: transcript.sessionId }); }}>
			<AgentChip hollow />
		</button>)}
		{hidden > 0 && <button type="button" className="agent-cluster-more" aria-label={`Show all ${live.length + active.length} agents`} onPointerDown={stop} onClick={(event) => { stop(event); onOpen(shown[0] ? { kind: 'session', id: shown[0].id } : { kind: 'launch' }); }}>+{hidden}</button>}
	</span>;
}

export function AgentsTab({ itemId, agents, focus, onFocus, onLaunched, onError, harnessRun, mode, onModeChange, onRunHeadless }: { itemId: string; agents?: ItemAgents; focus?: AgentFocus; onFocus: (focus: AgentFocus) => void; onLaunched: (result: EmbeddedAISessionResult) => void; onError: (message: string) => void; harnessRun?: React.ReactNode; mode?: AgentsMode; onModeChange?: (mode: AgentsMode) => void; /** Hands the card to Headless, when it has no run yet. */ onRunHeadless?: () => void }) {
	const [earlierOpen, setEarlierOpen] = useState(false);
	const [message, setMessage] = useState('');
	const [ownMode, setOwnMode] = useState<AgentsMode>('run');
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
				<AISessionLaunchControl itemId={itemId} buttonLabel="New session" onLaunched={setMessage} onError={(caught) => onError(caught instanceof Error ? caught.message : 'The session could not be started.')} onEmbeddedLaunched={onLaunched} />
				{onRunHeadless && !harnessRun && <AgentModeTile icon={Bot} label="Run headless" hint={agentModeHints.headless} title="Headless plans, builds, tests and drafts a pull request in its own worktree" onClick={onRunHeadless} />}
			</div>
			{message && <p className="agents-tab-message" role="status">{message}</p>}
		</div>
		<AgentGroup title="Live" empty="No session is running for this card.">
			{live.map((record) => <AgentRow key={record.id} selected={selected === `session:${record.id}`} chip={<AgentChip live />} title={providerLabel(record.provider)} meta={[sessionGlyph(record).label, formatAge(record.startedAt), record.requestedBranch]} onClick={() => onFocus({ kind: 'session', id: record.id })} />)}
		</AgentGroup>
		{transcripts.length > 0 && <AgentGroup title="In your terminal">
			{transcripts.map((transcript) => <AgentRow key={transcript.sessionId} selected={selected === `transcript:${transcript.sessionId}`} chip={<AgentChip hollow />} title="Claude Code" meta={[transcriptActive(transcript) ? 'Active' : 'Idle', `last ${formatAge(transcript.lastActiveAt)}`, `${transcript.messages} messages`, transcript.branch ?? '']} onClick={() => onFocus({ kind: 'transcript', id: transcript.sessionId })} />)}
		</AgentGroup>}
		{ended.length > 0 && <section className="agents-group">
			<button type="button" className="agents-group-toggle" aria-expanded={earlierOpen} onClick={() => setEarlierOpen((open) => !open)}><ChevronRight size={13} /> Earlier <span>{ended.length}</span></button>
			{earlierOpen && <ul>{ended.map((record) => <AgentRow key={record.id} selected={selected === `session:${record.id}`} chip={<AgentChip />} title={providerLabel(record.provider)} meta={[sessionGlyph(record).label, formatAge(record.startedAt), record.requestedBranch]} onClick={() => onFocus({ kind: 'session', id: record.id })} />)}</ul>}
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

export { handOffToDock };

// The server cancels a session soon after its last viewer leaves, so a focused live session stays mounted.
export function useHeldAgentSessions(agents: ItemAgents | undefined, focus: AgentFocus | undefined, resetKey: string) {
	const [held, setHeld] = useState<string[]>([]);
	const live = agents?.live ?? [];
	const heldLiveSessionIds = held.filter((id) => live.some((record) => record.id === id));
	const heldRecordsRef = useRef<SafeSessionRecord[]>([]);
	const focusKey = agentFocusKey(focus);
	useEffect(() => {
		if (focus?.kind !== 'session' || !live.some((record) => record.id === focus.id)) return;
		setHeld((current) => current.includes(focus.id) ? current : [...current, focus.id]);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [focusKey, agents?.key]);
	useEffect(() => {
		heldRecordsRef.current = live.filter((record) => held.includes(record.id));
	});
	useEffect(() => () => {
		for (const record of heldRecordsRef.current) void handOffToDock(record).catch(() => undefined);
		heldRecordsRef.current = [];
		setHeld([]);
	}, [resetKey]);
	const release = (sessionId: string) => setHeld((current) => current.filter((id) => id !== sessionId));
	return { heldLiveSessionIds, release };
}

export function AgentPane({ focus, heldSessionIds, itemId, workspaceId, agents, harness, onBack, onFocus, onRelease, onReload }: { focus?: AgentFocus; heldSessionIds: string[]; itemId: string; workspaceId?: string; agents?: ItemAgents; harness?: AgentPaneHarness; onBack: () => void; onFocus: (focus: AgentFocus) => void; onRelease: (sessionId: string) => void; onReload: () => Promise<unknown> | void }) {
	const back = <button type="button" className="secondary agent-pane-back" onClick={onBack}><ArrowLeft size={14} /> Back to document</button>;
	const focusedSession = focus?.kind === 'session' ? focus.id : undefined;
	const sessionIds = focusedSession && !heldSessionIds.includes(focusedSession) ? [...heldSessionIds, focusedSession] : heldSessionIds;
	const transcript = focus?.kind === 'transcript' ? agents?.transcripts.find((candidate) => candidate.sessionId === focus.id) : undefined;
	return <>
		{focus?.kind === 'launch' && <section className="agent-pane agent-pane-empty" aria-label="Agent">
			<header className="agent-pane-header">{back}</header>
			<div className="agent-pane-placeholder"><Bot size={28} /><p>Start a session from the Agents tab. Its terminal opens here, and you can keep prompting it.</p></div>
		</section>}
		{focus?.kind === 'transcript' && <TranscriptPane conversation={focus.id} transcript={transcript} itemId={itemId} workspaceId={workspaceId} back={back} onResumed={(result) => { void onReload(); onFocus({ kind: 'session', id: result.session.id }); }} />}
		{focus?.kind === 'harness' && <HarnessConversationPane agentRunId={focus.id} harness={harness} back={back} />}
		{focus?.kind === 'harness-plan' && <section className="agent-pane agent-pane-harness hx" aria-label="The headless run's plan">
			<header className="agent-pane-header">{back}<span className="agent-pane-title"><Bot size={14} aria-hidden="true" /><strong>Headless</strong><span>The plan, not merged yet</span></span></header>
			<div className="agent-pane-body agent-pane-harness-body">{harness?.run ? <RunPlanPanel client={harness.client} run={harness.run} /> : <p className="agents-empty">Headless is not available here.</p>}</div>
		</section>}
		{sessionIds.map((id) => {
			const record = agents?.live.find((candidate) => candidate.id === id) ?? agents?.ended.find((candidate) => candidate.id === id);
			return <SessionPane key={id} hidden={id !== focusedSession} record={record} itemId={itemId} back={back} onBack={onBack} onRelease={() => onRelease(id)} onReload={onReload} onFocus={onFocus} />;
		})}
	</>;
}

function SessionPane({ hidden, record, itemId, back, onBack, onRelease, onReload, onFocus }: { hidden: boolean; record?: SafeSessionRecord; itemId: string; back: React.ReactNode; onBack: () => void; onRelease: () => void; onReload: () => Promise<unknown> | void; onFocus: (focus: AgentFocus) => void }) {
	const [view, setView] = useState<'terminal' | 'changes'>('terminal');
	const [error, setError] = useState('');
	const [resuming, setResuming] = useState(false);
	if (!record) {
		return <section className="agent-pane" aria-label="Agent" hidden={hidden}>
			<header className="agent-pane-header">{back}</header>
			<p className="agent-pane-placeholder" role="status">Loading session…</p>
		</section>;
	}
	const live = record.live && (record.state === 'starting' || record.state === 'running');
	const conversation = claudeConversationOf(record);
	const popOut = async () => {
		setError('');
		try {
			await handOffToDock(record);
			onRelease();
			onBack();
		} catch (caught) {
			setError(caught instanceof Error ? caught.message : 'The session could not be moved to the dock.');
		}
	};
	const resume = async () => {
		if (!conversation) return;
		setResuming(true);
		setError('');
		try {
			const result = await api.startEmbeddedAISession(itemId, { provider: record.provider, contextMode: 'card_context', resumeClaudeSessionId: conversation, idempotencyKey: newIdempotencyKey(), columns: 80, rows: 24 });
			await Promise.resolve(onReload());
			onFocus({ kind: 'session', id: result.session.id });
		} catch (caught) {
			setError(caught instanceof Error ? caught.message : 'The conversation could not be resumed.');
		} finally {
			setResuming(false);
		}
	};
	return <section className="agent-pane" aria-label={`${providerLabel(record.provider)} session`} hidden={hidden}>
		<header className="agent-pane-header">
			{back}
			<span className="agent-pane-title"><AgentChip live={live} /><strong>{providerLabel(record.provider)}</strong><span>{sessionGlyph(record).label} · {record.requestedBranch}</span></span>
			<div className="agent-pane-views" role="tablist" aria-label="Session view">
				<button type="button" role="tab" aria-selected={view === 'terminal'} className={view === 'terminal' ? 'active' : ''} onClick={() => setView('terminal')}><TerminalSquare size={14} /> Terminal</button>
				<button type="button" role="tab" aria-selected={view === 'changes'} className={view === 'changes' ? 'active' : ''} onClick={() => setView('changes')}><GitCompare size={14} /> Changes</button>
			</div>
			{live && <button type="button" className="secondary" onClick={() => void popOut()} title="Keep this session in the terminal dock"><PanelBottomOpen size={14} /> Pop out to dock</button>}
			{!live && conversation && <button type="button" className="primary" disabled={resuming} onClick={() => void resume()}>{resuming ? 'Resuming…' : 'Continue here'}</button>}
		</header>
		{error && <p className="error" role="alert">{error}</p>}
		<div className="agent-pane-body">
			<SessionTerminal record={record} visible={!hidden && view === 'terminal'} onReload={onReload} classPrefix="agent-pane-terminal" ariaLabel={`${providerLabel(record.provider)} terminal`} />
			{!hidden && view === 'changes' && <SessionChangesPanel session={record} />}
		</div>
	</section>;
}

function TranscriptPane({ conversation, transcript, itemId, workspaceId, back, onResumed }: { conversation: string; transcript?: ClaudeTranscript; itemId: string; workspaceId?: string; back: React.ReactNode; onResumed: (result: EmbeddedAISessionResult) => void }) {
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
			{back}
			<span className="agent-pane-title"><AgentChip hollow /><strong>Claude Code</strong><span>{transcript ? `In your terminal · last ${formatAge(transcript.lastActiveAt)}` : 'In your terminal'}</span></span>
			<button type="button" className="primary" disabled={resuming} onClick={() => void resume()}>{resuming ? 'Resuming…' : 'Continue here'}</button>
		</header>
		{mayBeOpen && <p className="agent-pane-warning" role="note">This conversation goes on in place, so if it is still open in your terminal, close it there first, or one of the two can lose a turn.</p>}
		{error && <p className="error" role="alert">{error}</p>}
		<TranscriptTurns turns={turns} label="Latest turns" placeholder={error ? undefined : 'Reading the conversation…'} />
	</section>;
}

function HarnessConversationPane({ agentRunId, harness, back }: { agentRunId: string; harness?: AgentPaneHarness; back: React.ReactNode }) {
	const detail = harness?.detail;
	const agentRuns = detail?.agentRuns ?? (harness?.run?.activeAgentRun ? [harness.run.activeAgentRun] : []);
	const selected = agentRuns.find((agentRun) => agentRun.id === agentRunId);
	return <section className="agent-pane agent-pane-harness hx" aria-label="Headless conversation">
		<header className="agent-pane-header">
			{back}
			<span className="agent-pane-title"><Bot size={14} aria-hidden="true" /><strong>Headless</strong><span>{selected ? `${agentRoleLabels[selected.role]} · round ${selected.round}` : 'Conversation'}</span></span>
		</header>
		<div className="agent-pane-body agent-pane-harness-body">
			{harness ? <LiveTab client={harness.client} focus={agentRunId} stages={detail?.stages ?? []} agentRuns={agentRuns} onReload={harness.reload} /> : <p className="agents-empty">Headless is not available here.</p>}
		</div>
	</section>;
}
