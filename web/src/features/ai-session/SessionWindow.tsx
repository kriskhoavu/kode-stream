import { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, GitCompare, Maximize2, TerminalSquare } from 'lucide-react';
import type { EmbeddedAISessionState, WorkspaceConfig } from '../../lib/types';
import { api } from '../../shared/api';
import { SessionChangesPanel } from '../sessions/SessionChangesPanel';
import { EmbeddedTerminal, TerminalHeader } from './EmbeddedTerminal';
import { providerLabel, sessionName } from './providerDisplay';
import { drawnMode, fitPlace, fitSideWidth, resizePlace, type ResizeCorner, type WindowMode, type WindowShape } from './sessionWindowShape';
import { closeWindowSession, connectSession, endWindowPulse, fitSessionWindow, restoreSessionWindow, saveWindowShape, selectWindowSession, setSessionActivity, setSessionState, setWindowMode, setWindowShape, useSessionWindow, type WindowSession } from './terminalSessions';
import './sessionWindow.css';

const pulseMs = 900;
const corners: { corner: ResizeCorner; label: string }[] = [
	{ corner: 'nw', label: 'top left' },
	{ corner: 'ne', label: 'top right' },
	{ corner: 'sw', label: 'bottom left' },
	{ corner: 'se', label: 'bottom right' }
];

// SessionWindow is the one place a live session is drawn: its terminal, and what it changed. Every other place shows a
// SessionRow, which points here. It is mounted once, beside the pages, so it stays while a person moves between them.
export function SessionWindow({ workspaces }: { workspaces: WorkspaceConfig[] }) {
	const { sessions, activeId, pulse, shape } = useSessionWindow();
	const [changesOpen, setChangesOpen] = useState<Record<string, boolean>>({});
	const checkpointed = useRef(new Set<string>());
	const stopDragRef = useRef<(() => void) | null>(null);
	const workspaceNames = useMemo(() => new Map(workspaces.map((workspace) => [workspace.id, workspace.name])), [workspaces]);

	useEffect(() => {
		restoreSessionWindow();
		window.addEventListener('resize', fitSessionWindow);
		return () => {
			window.removeEventListener('resize', fitSessionWindow);
			stopDragRef.current?.();
		};
	}, []);

	useEffect(() => {
		if (!pulse) return;
		const timer = window.setTimeout(endWindowPulse, pulseMs);
		return () => window.clearTimeout(timer);
	}, [pulse]);

	if (sessions.length === 0) return null;
	const active = sessions.find(({ record }) => record.id === activeId) ?? sessions[0];
	const minimized = shape.mode === 'minimized';
	const drawn = drawnMode(shape);
	const terminalMode = drawn === 'minimized' ? 'floating' : drawn;
	const showsChanges = Boolean(changesOpen[active.record.id]);

	const drag = (startX: number, startY: number, change: (deltaX: number, deltaY: number) => Partial<WindowShape>) => {
		stopDragRef.current?.();
		stopDragRef.current = followPointer((event) => setWindowShape(change(event.clientX - startX, event.clientY - startY), false), () => {
			stopDragRef.current = null;
			saveWindowShape();
		});
	};
	const beginMove = (x: number, y: number) => drag(x, y, (deltaX, deltaY) => ({ place: fitPlace({ ...shape.place, x: shape.place.x + deltaX, y: shape.place.y + deltaY }) }));
	const beginResize = (corner: ResizeCorner, x: number, y: number) => drag(x, y, (deltaX, deltaY) => ({ place: fitPlace(resizePlace(shape.place, corner, deltaX, deltaY)) }));
	const beginSideResize = (x: number) => drag(x, 0, (deltaX) => ({ sideWidth: fitSideWidth(shape.sideWidth - deltaX) }));
	const controls = {
		mode: terminalMode,
		onStartMove: beginMove,
		onToggleDockMode: () => setWindowMode(shape.mode === 'side_panel' ? 'floating' : 'side_panel'),
		onToggleMinimize: () => setWindowMode('minimized'),
		onToggleMaximize: () => setWindowMode(shape.mode === 'maximized' ? shape.expandedMode : 'maximized')
	};
	const stateChanged = ({ record }: WindowSession, state: EmbeddedAISessionState, exitCode?: number) => {
		setSessionState(record.id, state, exitCode);
		if (state === 'starting' || state === 'running' || checkpointed.current.has(record.id)) return;
		if (!workspaces.find((workspace) => workspace.id === record.workspaceId)?.runtime) return;
		checkpointed.current.add(record.id);
		void api.ingestVerificationCheckpoint(record.workspaceId, {
			eventType: 'session_completed',
			profile: 'smoke',
			provider: record.provider,
			sessionId: record.id,
			terminalMode: 'embedded'
		});
	};

	return <>
		{minimized && <button className="embedded-terminal-minimized" type="button" aria-label={`Restore the window, ${sessions.length} open session${sessions.length === 1 ? '' : 's'}`} onClick={() => setWindowMode(shape.expandedMode)}><span className="embedded-terminal-minimized-icon"><Bot size={17} /><i aria-hidden="true" /></span><span><strong>{sessionLabel(active)}</strong><small>{workspaceContext(active, workspaceNames)} · {sessions.length} open</small></span><Maximize2 size={17} /></button>}
		<div className={`embedded-terminal-backdrop terminal-mode-${shape.mode}`} hidden={minimized}>
			<section className={`embedded-terminal-shell embedded-terminal-shell-${drawn}${pulse ? ' session-window-pulse' : ''}`} aria-label="Session window" style={shellStyle(drawn, shape)}>
				<div className="session-window-bar">
					<nav className="embedded-terminal-tabs" aria-label="Open sessions">{sessions.map((session) => <button key={session.record.id} type="button" className={session === active ? 'active' : ''} aria-current={session === active ? 'true' : undefined} onClick={() => selectWindowSession(session.record.id)}><Bot size={14} /> {sessionLabel(session)}<small>{workspaceName(session, workspaceNames)}</small></button>)}</nav>
					<div className="session-window-views" role="tablist" aria-label="Session view">
						{([[false, 'Terminal', TerminalSquare], [true, 'Changes', GitCompare]] as const).map(([changes, label, Icon]) => <button key={label} type="button" role="tab" aria-selected={showsChanges === changes} className={showsChanges === changes ? 'active' : ''} onClick={() => setChangesOpen((current) => ({ ...current, [active.record.id]: changes }))}><Icon size={14} /> {label}</button>)}
					</div>
				</div>
				{sessions.map((session) => {
					const { record, result, error } = session;
					const visible = session === active;
					const title = `${providerLabel(record.provider)} terminal`;
					const subtitle = workspaceContext(session, workspaceNames);
					const cover = visible && !minimized && showsChanges ? <SessionChangesPanel session={record} /> : undefined;
					if (result) return <EmbeddedTerminal key={record.id} initial={result} visible={visible} title={title} subtitle={subtitle} {...controls} cover={cover} onClose={() => closeWindowSession(record.id)} onTitle={(next) => setSessionActivity(record.id, next)} onStateChange={(state, exitCode) => stateChanged(session, state, exitCode)} />;
					return <section key={record.id} className={`embedded-terminal-panel${visible ? ' active' : ''}`} aria-label={title} aria-hidden={!visible}>
						<TerminalHeader title={title} subtitle={subtitle} status={error ? 'Not connected' : 'Connecting to terminal…'} {...controls} onClose={error ? () => closeWindowSession(record.id) : undefined} />
						{cover ? <div className="embedded-terminal-cover">{cover}</div> : <div className="session-window-connecting">{error && <><p className="error" role="alert">{error}</p><button type="button" className="secondary" onClick={() => void connectSession(record.id)}>Retry connection</button></>}</div>}
					</section>;
				})}
				{drawn === 'side_panel' && <button className="embedded-terminal-side-resize" type="button" aria-label="Resize the docked window" onPointerDown={(event) => { event.preventDefault(); beginSideResize(event.clientX); }} />}
				{drawn === 'floating' && corners.map(({ corner, label }) => <button key={corner} className={`embedded-terminal-resize embedded-terminal-resize-${corner}`} type="button" aria-label={`Resize the window from the ${label} corner`} onPointerDown={(event) => { event.preventDefault(); beginResize(corner, event.clientX, event.clientY); }} />)}
			</section>
		</div>
	</>;
}

function shellStyle(mode: WindowMode, { place, sideWidth }: WindowShape) {
	if (mode === 'side_panel') return { width: `${sideWidth}px` };
	if (mode === 'maximized') return { inset: '0', width: '100vw', height: '100dvh' };
	return { left: `${place.x}px`, top: `${place.y}px`, width: `${place.width}px`, height: `${place.height}px` };
}

function followPointer(onMove: (event: PointerEvent) => void, onEnd: () => void): () => void {
	const stop = () => {
		window.removeEventListener('pointermove', onMove);
		window.removeEventListener('pointerup', stop);
		window.removeEventListener('pointercancel', stop);
		onEnd();
	};
	window.addEventListener('pointermove', onMove);
	window.addEventListener('pointerup', stop);
	window.addEventListener('pointercancel', stop);
	return stop;
}

function sessionLabel({ record, result }: WindowSession) {
	return sessionName(record, result?.session.itemIdentifier);
}

function workspaceContext(session: WindowSession, workspaceNames: Map<string, string>) {
	const item = session.result?.session.itemIdentifier ?? session.result?.session.itemTitle;
	return [workspaceName(session, workspaceNames), item].filter(Boolean).join(' · ');
}

function workspaceName({ record }: WindowSession, workspaceNames: Map<string, string>) {
	return workspaceNames.get(record.workspaceId) ?? record.workspaceId;
}
