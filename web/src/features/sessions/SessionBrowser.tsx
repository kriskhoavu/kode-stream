import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { GlobalSessionRow } from '../../lib/types';
import { byLiveThenNewest, harnessSession, interactiveSession, sessionBranch, sessionGroup, sessionIsLive, sessionKind, terminalSession } from './agentSessions';
import type { AgentSession, HarnessSessionRow, SessionKind, TerminalSessionRow } from './agentSessions';
import { TerminalSessionDetail } from './TerminalSessionDetail';
import type { EmbeddedAISessionResult } from '../../lib/types';
import { SessionBrowserTerminal } from './SessionBrowserTerminal';
import { SessionChangesPanel } from './SessionChangesPanel';
import { HarnessSessionCard, SessionCard, SessionKindTag, TerminalSessionCard, sessionGlyph, sessionTitle } from './SessionCard';
import { formatDuration, formatSessionDate, isSessionLive, SessionConfirmDialog } from './sessionDisplay';
import { useSessionBrowserSelection } from './useSessionBrowserSelection';
import { ChevronRight, GitBranch } from 'lucide-react';
import { readStringPreference, writePreference } from '../../shared/preferences/store';
import { AgentFace, providerTone } from '../../components/AgentFace';
import { handOffToDock } from '../ai-session/terminalSessions';
import { agentRoleLabels } from '../harness/vocabulary';
import '../harness/harness.css';
import './sessions.css';

export type SessionBrowserGrouping = 'plan' | 'workspace-plan';

type Group = { key: string; title: string; rows: AgentSession[] };
/** How the list sorts its agents: by how they run, interactive or headless, or by the branch they work on. */
export type SessionGroupBy = 'mode' | 'branch';
// A section holds groups. Without a title it is the whole list, as where Headless is off.
type Section = { key: string; title?: string; branch?: string; groups: Group[]; count: number };

const groupByKey = 'sessionBrowser.groupBy';

function readGroupBy(): SessionGroupBy {
	return readStringPreference(groupByKey) === 'branch' ? 'branch' : 'mode';
}

function buildSections(rows: AgentSession[], grouping: SessionBrowserGrouping, groupBy: SessionGroupBy, mixed: boolean, checkoutBranch?: string): Section[] {
	if (!mixed) return [{ key: 'all', groups: buildGroups(rows, grouping), count: rows.length }];
	if (groupBy === 'mode') {
		return ([['interactive', 'Interactive'], ['harness', 'Headless']] as const).flatMap(([kind, title]) => {
			const own = rows.filter((row) => sessionKind(row) === kind);
			return own.length ? [{ key: `mode:${kind}`, title, groups: buildGroups(own, grouping), count: own.length }] : [];
		});
	}
	const branches = new Map<string, AgentSession[]>();
	for (const row of rows) {
		const branch = sessionBranch(row);
		branches.set(branch, [...(branches.get(branch) ?? []), row]);
	}
	return [...branches.entries()]
		.map(([branch, own]) => ({ key: `branch:${branch}`, title: branch || 'No branch', branch, groups: [{ key: `branch:${branch}`, title: '', rows: [...own].sort(byLiveThenNewest) }], count: own.length }))
		.sort((a, b) => Number(b.branch === checkoutBranch) - Number(a.branch === checkoutBranch) || Number(b.groups[0].rows.some(sessionIsLive)) - Number(a.groups[0].rows.some(sessionIsLive)) || a.title.localeCompare(b.title));
}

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

export function SessionBrowser({ rows, terminals, harness, renderHarnessDetail, planFlow, onTerminalResumed, grouping, checkoutBranch, hideGroupTitles = false, openLatest = false, toolbar, focusId, persistKey, layout, onChoose, onStop, onRemove, onReload, onOpenOnBoard, onOpenOnCard, emptyMessage = 'No sessions yet. Start one from a plan on the Workbench.' }: {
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
	/** The workspace's checkout, whose branch leads the list when it is sorted by branch. */
	checkoutBranch?: string;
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
	const [groupBy, setGroupByState] = useState<SessionGroupBy>(readGroupBy);
	const setGroupBy = (next: SessionGroupBy) => { setGroupByState(next); writePreference(groupByKey, next); };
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
			if (liveOnly && !sessionIsLive(session)) return false;
			if (!normalizedQuery) return true;
			return searchText(session).toLowerCase().includes(normalizedQuery);
		});
	}, [sessions, liveOnly, query]);

	const sections = useMemo(() => buildSections(filteredRows, grouping, groupBy, mixed, checkoutBranch), [filteredRows, grouping, groupBy, mixed, checkoutBranch]);
	const listedRows = useMemo(() => sections.flatMap((section) => section.groups.flatMap((group) => group.rows)), [sections]);
	const { selectedId, select } = useSessionBrowserSelection(persistKey, sessions, listedRows, liveOnly, setLiveOnly, openLatest);
	// A section is open until the person closes it. Within one, a group is closed until the person opens it: the top
	// group, the chosen session's group and every group a filter found stay open. A branch's agents are one group.
	const [toggled, setToggled] = useState<Record<string, boolean>>({});
	const searching = query.trim() !== '';
	const sectionOpen = (section: Section) => searching || (toggled[section.key] ?? true);
	const groupOpen = (group: Group, index: number) => hideGroupTitles || !group.title || (toggled[group.key] ?? (searching || index === 0 || group.rows.some((row) => row.id === selectedId)));
	const visibleRows = sections.flatMap((section) => sectionOpen(section) ? section.groups.flatMap((group, index) => groupOpen(group, index) ? group.rows : []) : []);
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
			{mixed && <div className="hx-seg hx-seg-small session-browser-kinds" role="radiogroup" aria-label="Group agents by">
				{(['mode', 'branch'] as SessionGroupBy[]).map((candidate) => <button key={candidate} type="button" role="radio" aria-checked={groupBy === candidate} className={groupBy === candidate ? 'on' : ''} title={groupByHints[candidate]} onClick={() => setGroupBy(candidate)}>{groupByLabels[candidate]}</button>)}
			</div>}
			{sessions.length === 0 && <p className="session-browser-empty">{emptyMessage}</p>}
			{sessions.length > 0 && filteredRows.length === 0 && <p className="session-browser-empty">No sessions match the current filter.</p>}
			{sections.map((section) => {
				const open = sectionOpen(section);
				const groupsOf = <>
					{section.groups.map((group, index) => { const open = groupOpen(group, index); return <section key={group.key} className="session-browser-group">
					{!hideGroupTitles && group.title && <h3 className="session-browser-group-title" title={group.title}>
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
				</>;
				if (!section.title) return <div key={section.key} className="session-browser-section">{groupsOf}</div>;
				return <section key={section.key} className="session-browser-section" aria-label={section.title}>
					<h3 className="session-browser-section-title">
						<button type="button" className="session-browser-section-toggle" aria-expanded={open} onClick={() => setToggled((current) => ({ ...current, [section.key]: !open }))}>
							<ChevronRight aria-hidden="true" size={13} className="session-browser-group-chevron" />
							{section.branch !== undefined && <GitBranch aria-hidden="true" size={12} />}
							{section.branch !== undefined ? <code>{section.title}</code> : <span>{section.title}</span>}
							{section.branch !== undefined && section.branch === checkoutBranch && <em className="session-browser-checked-out" title="Checked out"><span>checked out</span></em>}
							<span className="session-browser-group-count">{section.count}</span>
						</button>
					</h3>
					{open && groupsOf}
				</section>;
			})}
		</div>;
	const detail = <div className="session-browser-detail">
			{planFlow && (selected?.kind === 'interactive' || selected?.kind === 'terminal') && planFlow}
			{held.map((row) => <SessionDetail key={row.record.id} row={row} hidden={!(selected?.kind === 'interactive' && selected.row.record.id === row.record.id)} tagged={mixed} brief={hideGroupTitles} onStop={onStop} onReload={onReload} onOpenOnBoard={onOpenOnBoard} onOpenOnCard={onOpenOnCard} />)}
			{selected?.kind === 'terminal' && <TerminalSessionDetail row={selected.terminal} brief={hideGroupTitles} onResumed={onTerminalResumed ? (result) => { void Promise.resolve(onTerminalResumed(result)).then(() => select(result.session.id)); } : undefined} />}
			{selected?.kind === 'harness' && renderHarnessDetail?.(selected.harness)}
			{!selected && <p className="session-browser-detail-empty">{mixed ? 'Select a session to see its terminal or its conversation.' : 'Select a session to see its terminal.'}</p>}
		</div>;
	const dialog = removeTarget && <SessionConfirmDialog title="Remove session?" message={`Remove ${sessionTitle(removeTarget)} from session history? This removes its saved terminal metadata; workspace files and Git changes are untouched.`} confirmLabel="Remove session" busyLabel="Removing…" busy={removing} error={removeError} onCancel={() => { setRemoveTarget(undefined); setRemoveError(''); }} onConfirm={() => void remove()} />;
	// Each part carries the agents' type scale itself, so the panels around it keep theirs.
	if (layout) return <>{layout({ list: <div className="session-browser session-browser-part hx">{list}</div>, detail: <div className="session-browser session-browser-part hx">{detail}</div>, selected })}{dialog}</>;
	return <div className="session-browser">{list}{detail}{dialog}</div>;
}

const groupByLabels: Record<SessionGroupBy, string> = { mode: 'Mode', branch: 'Branch' };
const groupByHints: Record<SessionGroupBy, string> = {
	mode: 'Interactive agents, which a person types into, apart from the agents Headless runs alone',
	branch: 'Agents by the branch they work on, the checked-out branch first'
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
				<h3><AgentFace status={sessionGlyph(row.record).status} tone={providerTone(row.record.provider)} size="sm" />{tagged && <SessionKindTag kind="interactive" />}<span>{title}</span></h3>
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
