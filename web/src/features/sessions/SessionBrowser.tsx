import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { GlobalSessionRow } from '../../lib/types';
import { byLiveThenNewest, harnessSession, interactiveSession, sessionGroup, sessionIsLive, sessionKind, terminalSession } from './agentSessions';
import type { AgentSession, HarnessSessionRow, SessionKind, TerminalSessionRow } from './agentSessions';
import { TerminalSessionDetail } from './TerminalSessionDetail';
import type { EmbeddedAISessionResult } from '../../lib/types';
import { SessionBrowserTerminal } from './SessionBrowserTerminal';
import { SessionChangesPanel } from './SessionChangesPanel';
import { HarnessSessionCard, SessionCard, SessionKindTag, TerminalSessionCard, sessionTitle } from './SessionCard';
import { formatDuration, formatSessionDate, isSessionLive, SessionConfirmDialog } from './sessionDisplay';
import { useSessionBrowserSelection } from './useSessionBrowserSelection';
import { ChevronRight } from 'lucide-react';
import { handOffToDock } from '../ai-session/terminalSessions';
import { agentRoleLabels } from '../harness/vocabulary';
import '../harness/harness.css';
import './sessions.css';

export type SessionBrowserGrouping = 'plan' | 'workspace-plan';

type Group = { key: string; title: string; rows: AgentSession[] };
type KindFilter = 'all' | SessionKind;

function buildGroups(rows: AgentSession[], grouping: SessionBrowserGrouping): Group[] {
	const buckets = new Map<string, Group>();
	for (const row of rows) {
		const own = sessionGroup(row);
		const prefix = grouping === 'workspace-plan' && row.kind === 'interactive' ? row.row.workspaceName : '';
		const key = prefix ? `${prefix} ${own.key}` : own.key;
		const title = prefix ? `${prefix} · ${own.title}` : own.title;
		const existing = buckets.get(key);
		if (existing) {
			existing.rows.push(row);
			if (row.kind === 'harness') existing.title = title;
		} else buckets.set(key, { key, title, rows: [row] });
	}
	const groups = [...buckets.values()];
	for (const group of groups) group.rows.sort(byLiveThenNewest);
	groups.sort((a, b) => {
		const liveDiff = Number(b.rows.some(sessionIsLive)) - Number(a.rows.some(sessionIsLive));
		if (liveDiff !== 0) return liveDiff;
		return a.title.localeCompare(b.title);
	});
	return groups;
}

function searchText(session: AgentSession): string {
	if (session.kind === 'terminal') return `${session.terminal.planKey ?? ''} ${session.terminal.planTitle ?? ''} claude code terminal ${session.terminal.transcript.branch ?? ''}`;
	if (session.kind === 'interactive') return `${sessionTitle(session.row)} ${session.row.record.intent ?? ''} ${session.row.record.provider} ${session.row.planKey ?? ''}`;
	const { task, key, runs } = session.harness;
	const agents = runs.flatMap((detail) => detail.agentRuns).map((agentRun) => `${agentRoleLabels[agentRun.role]} ${agentRun.engine} ${agentRun.model}`).join(' ');
	return `${key} ${task?.title ?? ''} ${runs.map((detail) => detail.run.branch).join(' ')} ${agents} headless run`;
}

export function SessionBrowser({ rows, terminals, harness, renderHarnessDetail, planFlow, onTerminalResumed, grouping, hideGroupTitles = false, openLatest = false, toolbar, focusId, persistKey, layout, onChoose, onStop, onRemove, onReload, onOpenOnBoard, onOpenOnCard, emptyMessage = 'No sessions yet. Start one from a plan on the Workbench.' }: {
	rows: GlobalSessionRow[];
	/** Claude Code conversations in the person's own terminal. */
	terminals?: TerminalSessionRow[];
	harness?: HarnessSessionRow[];
	renderHarnessDetail?: (row: HarnessSessionRow) => ReactNode;
	/** The plan's flow, shown above an interactive or terminal agent. A headless run shows its own. */
	planFlow?: ReactNode;
	/** Called when Continue here resumed a terminal conversation as an embedded session. */
	onTerminalResumed?: (result: EmbeddedAISessionResult) => Promise<unknown> | void;
	grouping: SessionBrowserGrouping;
	/** True where every row belongs to one plan: group titles and the detail's plan, branch and commit would only repeat the page's own header. */
	hideGroupTitles?: boolean;
	/** Opens on the latest session, live first, in place of the one chosen last time. */
	openLatest?: boolean;
	/** Shown above the filter, such as a New agent control. */
	toolbar?: ReactNode;
	/** A session to select once it is listed, such as one just started. */
	focusId?: string;
	/** Places the list and the detail apart, such as the detail in a page's middle and the list in its side panel. */
	layout?: (parts: { list: ReactNode; detail: ReactNode; selected?: AgentSession }) => ReactNode;
	/** Called each time the person picks a session, the selected one included. */
	onChoose?: (id: string) => void;
	persistKey: string;
	onStop: (row: GlobalSessionRow) => Promise<unknown>;
	onRemove?: (row: GlobalSessionRow) => Promise<unknown>;
	onReload: () => Promise<unknown> | void;
	onOpenOnBoard?: (row: GlobalSessionRow) => void;
	onOpenOnCard?: (row: GlobalSessionRow) => void;
	emptyMessage?: string;
}) {
	const [query, setQuery] = useState('');
	const [kind, setKind] = useState<KindFilter>('all');
	const sessions = useMemo<AgentSession[]>(() => [...rows.map(interactiveSession), ...(terminals ?? []).map(terminalSession), ...(harness ?? []).map(harnessSession)], [rows, terminals, harness]);
	const [liveOnly, setLiveOnly] = useState(() => sessions.some(sessionIsLive));
	const mixed = harness !== undefined;
	const [removeTarget, setRemoveTarget] = useState<GlobalSessionRow>();
	const [removing, setRemoving] = useState(false);
	const [removeError, setRemoveError] = useState('');
	const cardRefs = useRef(new Map<string, HTMLButtonElement>());

	const filteredRows = useMemo(() => {
		const normalizedQuery = query.trim().toLowerCase();
		return sessions.filter((session) => {
			if (kind !== 'all' && sessionKind(session) !== kind) return false;
			if (liveOnly && !sessionIsLive(session)) return false;
			if (!normalizedQuery) return true;
			return searchText(session).toLowerCase().includes(normalizedQuery);
		});
	}, [sessions, kind, liveOnly, query]);

	const groups = useMemo(() => buildGroups(filteredRows, grouping), [filteredRows, grouping]);
	const listedRows = useMemo(() => groups.flatMap((group) => group.rows), [groups]);
	const { selectedId, select } = useSessionBrowserSelection(persistKey, sessions, listedRows, liveOnly, setLiveOnly, openLatest);
	// A group is closed until the person opens it. The top group, the chosen session's group and every group a filter found stay open.
	const [toggled, setToggled] = useState<Record<string, boolean>>({});
	const searching = query.trim() !== '';
	const groupOpen = (group: Group, index: number) => hideGroupTitles || (toggled[group.key] ?? (searching || index === 0 || group.rows.some((row) => row.id === selectedId)));
	const visibleRows = groups.flatMap((group, index) => groupOpen(group, index) ? group.rows : []);
	const focusListed = Boolean(focusId && sessions.some((session) => session.id === focusId));
	useEffect(() => {
		if (focusId && focusListed) select(focusId);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [focusId, focusListed]);
	const selected = sessions.find((session) => session.id === selectedId);
	const choose = (id: string) => { select(id); onChoose?.(id); };
	const held = useHeldSessions(rows, selected);
	const rovingId = selectedId && visibleRows.some((row) => row.id === selectedId) ? selectedId : visibleRows[0]?.id;

	const moveSelection = (currentId: string, delta: 1 | -1) => {
		if (visibleRows.length === 0) return;
		const index = visibleRows.findIndex((row) => row.id === currentId);
		const nextIndex = index === -1 ? 0 : (index + delta + visibleRows.length) % visibleRows.length;
		const next = visibleRows[nextIndex];
		choose(next.id);
		cardRefs.current.get(next.id)?.focus();
	};

	const onCardKeyDown = (id: string) => (event: React.KeyboardEvent<HTMLButtonElement>) => {
		if (event.key === 'ArrowDown' || event.key === 'ArrowRight') { event.preventDefault(); moveSelection(id, 1); }
		else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') { event.preventDefault(); moveSelection(id, -1); }
		else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(id); }
	};
	const cardRef = (id: string) => (element: HTMLButtonElement | null) => { if (element) cardRefs.current.set(id, element); else cardRefs.current.delete(id); };
	const remove = async () => {
		if (!removeTarget || !onRemove) return;
		setRemoving(true);
		setRemoveError('');
		try {
			await onRemove(removeTarget);
			setRemoveTarget(undefined);
		} catch (caught) {
			setRemoveError(caught instanceof Error ? caught.message : 'The session could not be removed.');
		} finally {
			setRemoving(false);
		}
	};

	const list = <div className="session-browser-list">
			{toolbar}
			<div className="session-browser-toolbar">
				<input type="search" className="session-browser-filter" aria-label="Filter sessions" placeholder={mixed ? 'Filter by title, ticket or agent' : 'Filter by title or provider'} value={query} onChange={(event) => setQuery(event.target.value)} />
				<button type="button" className={liveOnly ? 'session-browser-live-toggle active' : 'session-browser-live-toggle'} aria-pressed={liveOnly} onClick={() => setLiveOnly((value) => !value)}>Live only</button>
			</div>
			{mixed && <div className="hx-seg hx-seg-small session-browser-kinds" role="tablist" aria-label="Session kind">
				{(['all', 'interactive', 'harness'] as KindFilter[]).map((candidate) => <button key={candidate} type="button" role="tab" aria-selected={kind === candidate} className={kind === candidate ? 'on' : ''} title={kindHints[candidate]} onClick={() => setKind(candidate)}>{kindLabels[candidate]}</button>)}
			</div>}
			{sessions.length === 0 && <p className="session-browser-empty">{emptyMessage}</p>}
			{sessions.length > 0 && visibleRows.length === 0 && <p className="session-browser-empty">No sessions match the current filter.</p>}
			{groups.map((group, index) => { const open = groupOpen(group, index); return <section key={group.key} className="session-browser-group">
				{!hideGroupTitles && <h3 className="session-browser-group-title" title={group.title}>
					<button type="button" className="session-browser-group-toggle" aria-expanded={open} onClick={() => setToggled((current) => ({ ...current, [group.key]: !open }))}>
						<ChevronRight aria-hidden="true" size={13} className="session-browser-group-chevron" />
						<span>{group.title}</span>
						<span className="session-browser-group-count">{group.rows.length}</span>
					</button>
				</h3>}
				{open && <ul className="session-browser-cards">
					{group.rows.map((session) => session.kind === 'interactive'
						? <SessionCard key={session.id} row={session.row} selected={session.id === selectedId} tabIndex={session.id === rovingId ? 0 : -1} cardRef={cardRef(session.id)} onSelect={() => choose(session.id)} onRemove={onRemove ? () => { setRemoveError(''); setRemoveTarget(session.row); } : undefined} onKeyDown={onCardKeyDown(session.id)} />
						: session.kind === 'terminal'
						? <TerminalSessionCard key={session.id} row={session.terminal} selected={session.id === selectedId} tabIndex={session.id === rovingId ? 0 : -1} cardRef={cardRef(session.id)} onSelect={() => choose(session.id)} onKeyDown={onCardKeyDown(session.id)} />
						: <HarnessSessionCard key={session.id} row={session.harness} selected={session.id === selectedId} tabIndex={session.id === rovingId ? 0 : -1} cardRef={cardRef(session.id)} onSelect={() => choose(session.id)} onKeyDown={onCardKeyDown(session.id)} />)}
				</ul>}
			</section>; })}
		</div>;
	const detail = <div className="session-browser-detail">
			{planFlow && (selected?.kind === 'interactive' || selected?.kind === 'terminal') && planFlow}
			{held.map((row) => <SessionDetail key={row.record.id} row={row} hidden={!(selected?.kind === 'interactive' && selected.row.record.id === row.record.id)} tagged={mixed} brief={hideGroupTitles} onStop={onStop} onReload={onReload} onOpenOnBoard={onOpenOnBoard} onOpenOnCard={onOpenOnCard} />)}
			{selected?.kind === 'terminal' && <TerminalSessionDetail row={selected.terminal} brief={hideGroupTitles} onResumed={onTerminalResumed ? (result) => { void Promise.resolve(onTerminalResumed(result)).then(() => select(result.session.id)); } : undefined} />}
			{selected?.kind === 'harness' && renderHarnessDetail?.(selected.harness)}
			{!selected && <p className="session-browser-detail-empty">{mixed ? 'Select a session to see its terminal or its conversation.' : 'Select a session to see its terminal.'}</p>}
		</div>;
	const dialog = removeTarget && <SessionConfirmDialog title="Remove session?" message={`Remove ${sessionTitle(removeTarget)} from session history? This removes its saved terminal metadata; workspace files and Git changes are untouched.`} confirmLabel="Remove session" busyLabel="Removing…" busy={removing} error={removeError} onCancel={() => { setRemoveTarget(undefined); setRemoveError(''); }} onConfirm={() => void remove()} />;
	if (layout) return <>{layout({ list: <div className="session-browser session-browser-part">{list}</div>, detail: <div className="session-browser session-browser-part">{detail}</div>, selected })}{dialog}</>;
	return <div className="session-browser">{list}{detail}{dialog}</div>;
}

const kindLabels: Record<KindFilter, string> = { all: 'All', interactive: 'Interactive', harness: 'Headless' };
const kindHints: Record<KindFilter, string> = {
	all: 'Every agent session of this workspace',
	interactive: 'Agents a person types into: terminals here and Claude Code in your own terminal',
	harness: 'Agents Headless ran for a task, headless, in a worktree of their own'
};

// The selected interactive session, and every live one opened before it, stay mounted (hidden), so their terminals
// keep a viewer. Kode Stream cancels an embedded process shortly after its last viewer leaves. When the browser
// closes, each live one moves to the terminal dock.
function useHeldSessions(rows: GlobalSessionRow[], selected: AgentSession | undefined): GlobalSessionRow[] {
	const [heldIds, setHeldIds] = useState<string[]>([]);
	const selectedId = selected?.kind === 'interactive' ? selected.row.record.id : undefined;
	const selectedLive = selected?.kind === 'interactive' && isSessionLive(selected.row.record);
	useEffect(() => {
		if (selectedId && selectedLive) setHeldIds((current) => current.includes(selectedId) ? current : [...current, selectedId]);
	}, [selectedId, selectedLive]);
	const liveHeld = rows.filter((row) => heldIds.includes(row.record.id) && isSessionLive(row.record));
	const liveRef = useRef<GlobalSessionRow[]>([]);
	useEffect(() => { liveRef.current = liveHeld; });
	useEffect(() => () => {
		for (const row of liveRef.current) void handOffToDock(row.record).catch(() => undefined);
	}, []);
	const shown = selected?.kind === 'interactive' && !liveHeld.some((row) => row.record.id === selected.row.record.id) ? [...liveHeld, selected.row] : liveHeld;
	return shown;
}

function SessionDetail({ row, hidden = false, tagged, brief = false, onStop, onReload, onOpenOnBoard, onOpenOnCard }: { row: GlobalSessionRow; hidden?: boolean; tagged?: boolean; brief?: boolean; onStop: (row: GlobalSessionRow) => Promise<unknown>; onReload: () => Promise<unknown> | void; onOpenOnBoard?: (row: GlobalSessionRow) => void; onOpenOnCard?: (row: GlobalSessionRow) => void }) {
	const [tab, setTab] = useState<'terminal' | 'changes'>('terminal');
	const [confirming, setConfirming] = useState(false);
	const [stopping, setStopping] = useState(false);
	const [stopError, setStopError] = useState('');
	const [, setTick] = useState(0);
	const live = isSessionLive(row.record);
	const title = sessionTitle(row);

	useEffect(() => { setTab('terminal'); }, [row.record.id]);

	// Re-render every second while live so the duration keeps advancing.
	useEffect(() => {
		if (!live) return;
		const timer = window.setInterval(() => setTick((tick) => tick + 1), 1000);
		return () => window.clearInterval(timer);
	}, [live]);

	const stop = async () => {
		setStopping(true);
		setStopError('');
		try {
			await onStop(row);
			setConfirming(false);
		} catch (caught) {
			setStopError(caught instanceof Error ? caught.message : 'The session could not be stopped.');
		} finally {
			setStopping(false);
		}
	};

	return <div className="session-browser-detail-content" hidden={hidden}>
		<header className="session-browser-detail-header">
			<div className="session-browser-detail-heading">
				<h3>{tagged && <SessionKindTag kind="interactive" />}<span>{title}</span></h3>
				<dl>
					{!brief && <>
						<div><dt>Plan</dt><dd>{row.planTitle || '—'}</dd></div>
						<div><dt>Branch</dt><dd><code>{row.record.requestedBranch}</code></dd></div>
						<div><dt>Launch commit</dt><dd><code>{shortSHA(row.record.observedCommit)}</code></dd></div>
					</>}
					<div><dt>Started</dt><dd>{formatSessionDate(row.record.startedAt)}</dd></div>
					<div><dt>Duration</dt><dd>{formatDuration(row.record)}</dd></div>
				</dl>
			</div>
			<div className="session-browser-detail-actions">
				{onOpenOnBoard && <button type="button" className="secondary" onClick={() => onOpenOnBoard(row)}>Open on board</button>}
				{onOpenOnCard && row.record.planRef && <button type="button" className="secondary" onClick={() => onOpenOnCard(row)}>Open on card</button>}
				{live && <button type="button" className="danger-confirm" onClick={() => setConfirming(true)}>{`Stop ${title} session`}</button>}
			</div>
		</header>
		<div className="hx-tabs session-browser-detail-tabs" role="tablist" aria-label="Session detail tabs">
			<button type="button" role="tab" className={tab === 'terminal' ? 'on' : ''} aria-selected={tab === 'terminal'} onClick={() => setTab('terminal')}>Terminal</button>
			<button type="button" role="tab" className={tab === 'changes' ? 'on' : ''} aria-selected={tab === 'changes'} onClick={() => setTab('changes')}>Changes</button>
		</div>
		<SessionBrowserTerminal record={row.record} visible={!hidden && tab === 'terminal'} onReload={onReload} />
		{!hidden && tab === 'changes' && <SessionChangesPanel session={row.record} />}
		{confirming && <SessionConfirmDialog title="Stop session?" message={`Stop the ${title} session on ${row.record.requestedBranch}? Its durable session metadata will remain available.`} confirmLabel="Stop session" busyLabel="Stopping…" busy={stopping} error={stopError} onCancel={() => { setConfirming(false); setStopError(''); }} onConfirm={() => void stop()} />}
	</div>;
}

function shortSHA(value?: string): string { return value ? value.slice(0, 8) : 'Unavailable'; }
