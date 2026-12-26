import { useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { api } from '../../shared/api';
import type { ClaudeTranscript, HarnessApproval, SafeSessionRecord } from '../../lib/types';
import { AgentFace, providerTone, roleTone } from '../../components/AgentFace';
import { GateCard } from '../harness/GateCard';
import { groupStatus, pipelineModel } from '../harness/pipeline';
import type { SentDecision } from '../harness/harnessState';
import { formatCost, formatMinutes, plural } from '../harness/vocabulary';
import type { HxStatus } from '../harness/vocabulary';
import { harnessRun, harnessSession, interactiveSession, terminalSession } from '../sessions/agentSessions';
import type { HarnessSessionRow } from '../sessions/agentSessions';
import { focusAgent, harnessRunGlyph, sessionGlyph, sessionTitle, startedAgents } from '../sessions/SessionCard';
import { formatAge, isSessionLive } from '../sessions/sessionDisplay';
import { providerLabel } from '../ai-session/providerDisplay';
import { cardChatsMovedEvent, chatIdOf, showSessionWindow } from '../ai-session/terminalSessions';
import { chatTitle } from '../chat/chatDisplay';
import { ChatsContext, chatNeed, useChatOf } from '../chat/chatSessions';
import { transcriptActive } from '../workstream/useItemSessions';
import { useHarnessSessions } from './CanvasSessionsView';
import './crew.css';

type Column = 'needs' | 'working' | 'recent';
const columns: { id: Column; title: string; empty: string }[] = [
	{ id: 'needs', title: 'Needs you', empty: 'Nothing is waiting for you.' },
	{ id: 'working', title: 'Working', empty: 'No agent is working now.' },
	{ id: 'recent', title: 'Recent · 24 h', empty: 'Nothing finished in the last day.' }
];

// An agent that stopped more than a day ago is history, not crew.
const recentMs = 24 * 60 * 60_000;

type Card = { id: string; column: Column; at: number; costUsd: number; done: boolean; node: ReactNode };

// CrewView is every agent of a workspace by what it asks of the person: the ones waiting on a decision, the ones at
// work and the ones that stopped today. One card is one agent: a headless run, an embedded session or a Claude Code
// conversation. A run's gate is answered on its card, and a card opens its agent in Sessions.
export function CrewView({ workspaceId, checkoutBranch, onOpenSession, onOpenHarnessRun }: {
	workspaceId: string;
	checkoutBranch?: string;
	/** Opens an agent in the Sessions view, by its session id there. */
	onOpenSession: (sessionId: string) => void;
	onOpenHarnessRun?: (runId: string) => void;
}) {
	const harness = useHarnessSessions(workspaceId, true);
	const { controller } = harness;
	const records = useSessionRecords(workspaceId, checkoutBranch);
	const chats = useContext(ChatsContext);
	const chatOf = useChatOf();
	const transcripts = useTranscripts(workspaceId, checkoutBranch);
	const now = Date.now();

	const cards = useMemo(() => {
		const recent = (at: number) => now - at < recentMs;
		const runs = (harness.rows ?? []).map((row): Card | undefined => {
			const run = harnessRun(row);
			const glyph = harnessRunGlyph(run);
			const gates = requestedGates(row, controller.state.approvals);
			const at = Date.parse(run.finishedAt ?? run.startedAt);
			const column: Column | undefined = glyph.status === 'waiting' || gates.length > 0 ? 'needs' : glyph.status === 'working' ? 'working' : recent(at) ? 'recent' : undefined;
			if (!column) return undefined;
			const costUsd = startedAgents(row.runs[0]).reduce((total, agent) => total + agent.costUsd, 0);
			return { id: harnessSession(row).id, column, at, costUsd, done: glyph.status === 'done', node: <RunCard row={row} gates={gates} costUsd={costUsd} decisions={controller.state.decisions} onApprove={controller.approve} onReject={controller.reject} onOpen={onOpenSession} onOpenRun={onOpenHarnessRun} /> };
		});
		const sessions = (records ?? []).map((record): Card | undefined => {
			const live = isSessionLive(record);
			const at = Date.parse(record.lastKnownAt || record.startedAt);
			if (!live && !recent(at)) return undefined;
			const id = interactiveSession({ record, workspaceName: '', checkoutBranch: checkoutBranch ?? '' }).id;
			const status = sessionGlyph(record, chatOf(record)).status;
			return { id, column: status === 'waiting' ? 'needs' : live ? 'working' : 'recent', at, costUsd: 0, done: status === 'done', node: <SessionCrewCard record={record} checkoutBranch={checkoutBranch} onOpen={onOpenSession} /> };
		});
		const conversations = (transcripts ?? []).map((transcript): Card | undefined => {
			const active = transcriptActive(transcript, now);
			const at = Date.parse(transcript.lastActiveAt);
			if (!active && !recent(at)) return undefined;
			const id = terminalSession({ transcript, workspaceId }).id;
			return { id, column: active ? 'working' : 'recent', at, costUsd: 0, done: false, node: <ConversationCard transcript={transcript} active={active} onOpen={() => onOpenSession(id)} /> };
		});
		return [...runs, ...sessions, ...conversations].filter((card): card is Card => Boolean(card)).sort((a, b) => b.at - a.at);
	}, [harness.rows, controller, records, chats, transcripts, checkoutBranch, workspaceId, onOpenSession, onOpenHarnessRun, now]);

	const loading = records === undefined || transcripts === undefined || (controller.state.status?.enabled && harness.rows === undefined);
	const count = (column: Column) => cards.filter((card) => card.column === column).length;
	const spent = cards.reduce((total, card) => total + card.costUsd, 0);

	return <div className="crew" aria-label="Crew">
		<p className="crew-summary" aria-live="polite">
			{loading ? 'Loading the crew…' : <>
				<b>{count('working')}</b> working · <b>{count('needs')}</b> {count('needs') === 1 ? 'needs' : 'need'} you · <b>{cards.filter((card) => card.done).length}</b> done in the last day{spent > 0 && <> · <b>{formatCost(spent)}</b> spent by headless runs</>}
			</>}
		</p>
		<div className="crew-board">
			{columns.map((column) => {
				const own = cards.filter((card) => card.column === column.id);
				return <section key={column.id} className="crew-column" data-column={column.id} aria-label={column.title}>
					<h2><i aria-hidden="true" />{column.title}<span className="crew-count">{own.length}</span></h2>
					{own.length === 0 ? <p className="crew-empty">{loading ? '' : column.empty}</p>
						: <ul>{own.map((card) => <li key={card.id}>{card.node}</li>)}</ul>}
				</section>;
			})}
		</div>
	</div>;
}

function CardHead({ status, tone, title, kind, at, onOpen }: { status: HxStatus; tone: string; title: string; kind: ReactNode; at: string; onOpen: () => void }) {
	return <div className="crew-card-head">
		<AgentFace status={status} tone={tone} size="md" />
		<button type="button" className="crew-card-title" title={title} onClick={onOpen}>{title}</button>
		<span className="crew-card-age">{at}</span>
		<span className="crew-card-kind">{kind}</span>
	</div>;
}

function RunCard({ row, gates, costUsd, decisions, onApprove, onReject, onOpen, onOpenRun }: {
	row: HarnessSessionRow;
	gates: HarnessApproval[];
	costUsd: number;
	decisions: Record<string, SentDecision>;
	onApprove: (approval: HarnessApproval, reason?: string) => unknown;
	onReject: (approval: HarnessApproval, reason: string, decision?: 'reject' | 'replan') => unknown;
	onOpen: (sessionId: string) => void;
	onOpenRun?: (runId: string) => void;
}) {
	const detail = row.runs[0];
	const run = harnessRun(row);
	const glyph = harnessRunGlyph(run);
	const agent = focusAgent(detail);
	const model = pipelineModel(detail);
	// The first group only says who started the run, so the strip begins at Plan.
	const steps = model.groups.slice(1);
	const currentIndex = steps.findIndex((group) => model.current && group.cards.includes(model.current));
	const stopIndex = glyph.status === 'failed' || glyph.status === 'stopped' ? steps.findIndex((group) => groupStatus(group) !== 'done') : -1;
	const markIndex = currentIndex >= 0 ? currentIndex : stopIndex;
	const finished = steps.every((group) => groupStatus(group) === 'done' || group.cards.every((card) => card.status === 'skipped' || card.status === 'done'));
	const id = harnessSession(row).id;
	const totalMs = startedAgents(detail).reduce((total, agentRun) => total + agentRun.durationMs, 0);
	const tone = glyph.status === 'waiting' ? 'waiting' : glyph.status === 'working' ? 'working' : 'stopped';
	return <article className="crew-card" data-status={glyph.status} aria-label={`${row.key} headless run, ${glyph.label}`}>
		<CardHead status={glyph.status} tone={roleTone(agent?.role ?? 'planner')} title={row.task?.title ?? run.branch} at={formatAge(run.startedAt)} onOpen={() => onOpen(id)}
			kind={<><em>Headless</em>{row.task && <code>{row.task.source.key}</code>}<span>{markIndex >= 0 && !finished ? steps[markIndex].label : glyph.label}</span></>} />
		<div className="crew-steps" data-tone={tone} aria-label={finished ? 'All steps done' : markIndex >= 0 ? `Step ${markIndex + 1} of ${steps.length}: ${steps[markIndex].label}` : undefined}>
			{steps.map((group, index) => <span key={group.id} className={index === markIndex && !finished ? 'mark' : groupStatus(group) === 'done' ? 'done' : undefined} />)}
		</div>
		<div className="crew-steps-legend">
			<span>{finished ? 'All steps done' : markIndex >= 0 ? <>Step {markIndex + 1} of {steps.length} · <b>{steps[markIndex].label.split(' · ')[0]}</b></> : `${plural(steps.filter((group) => groupStatus(group) === 'done').length, 'step')} done`}</span>
			<span>{formatCost(costUsd)}</span>
		</div>
		{gates.map((approval) => <GateCard key={approval.id} approval={approval} task={row.task} sent={decisions[approval.id]} compact openLabel="Details" onApprove={(reason) => onApprove(approval, reason)} onReject={(reason, decision) => onReject(approval, reason, decision)} onOpen={() => onOpen(id)} />)}
		{gates.length === 0 && glyph.status === 'working' && <p className="crew-card-doing" data-live="true">{agent?.progress || `${model.current?.label ?? 'Working'} · ${plural(agent?.turns ?? 0, 'turn')}`}</p>}
		{gates.length === 0 && glyph.status !== 'working' && <p className="crew-card-doing">{[run.prUrl ? 'Draft PR opened' : glyph.label, plural(startedAgents(detail).length, 'round'), formatMinutes(totalMs)].join(' · ')}</p>}
		<div className="crew-card-foot">
			{onOpenRun && <button type="button" className="ghost" onClick={() => onOpenRun(run.id)}>Open on card</button>}
			<button type="button" className="ghost" onClick={() => onOpen(id)}>Open<ArrowUpRight aria-hidden="true" size={13} /></button>
		</div>
	</article>;
}

function SessionCrewCard({ record, checkoutBranch, onOpen }: { record: SafeSessionRecord; checkoutBranch?: string; onOpen: (sessionId: string) => void }) {
	const chat = useChatOf()(record);
	const isChat = chatIdOf(record) !== undefined;
	const glyph = sessionGlyph(record, chat);
	const needs = chatNeed(chat);
	const live = isSessionLive(record);
	const title = isChat ? chatTitle(chat) : sessionTitle({ record, workspaceName: '', checkoutBranch: checkoutBranch ?? '' });
	return <article className="crew-card" data-status={glyph.status} aria-label={`${title}, ${isChat ? 'chat' : 'interactive'}, ${glyph.label}`}>
		<CardHead status={glyph.status} tone={providerTone(record.provider)} title={title} at={formatAge(live ? record.startedAt : record.lastKnownAt || record.startedAt)} onOpen={() => { if (isChat) showSessionWindow(record); else onOpen(record.id); }}
			kind={<><em>{isChat ? 'Chat' : 'Interactive'} · {providerLabel(record.provider)}</em>{record.requestedBranch && <code>{record.requestedBranch}</code>}</>} />
		<p className="crew-card-doing" data-live={live || undefined}>{needs ? `Needs you: ${needs}` : live ? `${glyph.label} in Kode Stream` : glyph.label}</p>
	</article>;
}

function ConversationCard({ transcript, active, onOpen }: { transcript: ClaudeTranscript; active: boolean; onOpen: () => void }) {
	const status: HxStatus = active ? 'working' : 'idle';
	const title = transcript.topic || 'Claude Code';
	return <article className="crew-card" data-status={status} aria-label={`${title}, Claude Code, ${active ? 'active' : 'idle'}`}>
		<CardHead status={status} tone={providerTone('claude')} title={title} at={formatAge(transcript.lastActiveAt)} onOpen={onOpen}
			kind={<><em>Claude Code</em>{transcript.branch && <code>{transcript.branch}</code>}</>} />
		<p className="crew-card-doing" data-live={active || undefined}>{`${plural(transcript.messages, 'message')} · ${active ? 'active' : 'idle'}`}</p>
	</article>;
}

function requestedGates(row: HarnessSessionRow, approvals: Record<string, HarnessApproval>): HarnessApproval[] {
	const run = harnessRun(row);
	// The live state is newer than the run's detail, so its copy of an approval wins.
	const own = new Map(row.runs[0].approvals.map((approval) => [approval.id, approval]));
	for (const approval of Object.values(approvals)) if (approval.runId === run.id) own.set(approval.id, approval);
	// The review gate is answered where the person tries the change, in Sessions.
	return [...own.values()].filter((approval) => approval.state === 'requested' && approval.gate !== 'review');
}

function useSessionRecords(workspaceId: string, branch?: string): SafeSessionRecord[] | undefined {
	const [records, setRecords] = useState<SafeSessionRecord[]>();
	useEffect(() => {
		const controller = new AbortController();
		setRecords(undefined);
		const read = () => void api.aiSessionRecords(workspaceId, branch, controller.signal)
			.then((result) => { if (!controller.signal.aborted) setRecords(result); })
			.catch(() => { if (!controller.signal.aborted) setRecords((held) => held ?? []); });
		read();
		window.addEventListener(cardChatsMovedEvent, read);
		return () => { controller.abort(); window.removeEventListener(cardChatsMovedEvent, read); };
	}, [workspaceId, branch]);
	return records;
}

// Claude Code conversations are read only on a server nobody signs in to. Elsewhere there are none, and the board shows the rest.
function useTranscripts(workspaceId: string, branch?: string): ClaudeTranscript[] | undefined {
	const [transcripts, setTranscripts] = useState<ClaudeTranscript[]>();
	useEffect(() => {
		const controller = new AbortController();
		setTranscripts(undefined);
		api.claudeTranscripts(workspaceId, branch, controller.signal)
			.then((result) => { if (!controller.signal.aborted) setTranscripts(result); })
			.catch(() => { if (!controller.signal.aborted) setTranscripts([]); });
		return () => controller.abort();
	}, [workspaceId, branch]);
	return transcripts;
}
