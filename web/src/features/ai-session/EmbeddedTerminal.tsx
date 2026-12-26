import type { PointerEvent as ReactPointerEvent, ReactNode, Ref } from 'react';
import { useEffect, useRef, useState } from 'react';
import { Columns2, Copy, Maximize2, Minus, PanelRight, Square, SquareTerminal, X } from 'lucide-react';
import type { Terminal } from '@xterm/xterm';
import type { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { api } from '../../shared/api';
import type { EmbeddedAISessionResult, EmbeddedAISessionState } from '../../lib/types';
import { notifyEmbeddedSessionEnded } from './terminalSessions';
import { readTerminalTheme, watchTheme } from './terminalTheme';

export type TerminalMode = 'floating' | 'side_panel' | 'maximized';

/** The buttons and the drag of the window around a session. */
export interface TerminalWindowControls {
	mode: TerminalMode;
	onStartMove: (x: number, y: number) => void;
	onToggleDockMode: () => void;
	onToggleMinimize: () => void;
	onToggleMaximize: () => void;
}

type ServerFrame = { type: 'output' | 'state' | 'warning' | 'exit'; data?: string; encoding?: string; state?: EmbeddedAISessionState; exitCode?: number; message?: string };

export function EmbeddedTerminal({ initial, visible, mode, title, subtitle, onStartMove, onToggleDockMode, onToggleMinimize, onToggleMaximize, onClose, onStateChange, onTitle, cover, cancelOnClose = true, compact = false }: { initial: EmbeddedAISessionResult; visible: boolean; mode: TerminalMode; title: string; subtitle: string; onStartMove: (x: number, y: number) => void; onToggleDockMode: () => void; onToggleMinimize: () => void; onToggleMaximize: () => void; onClose: () => void; onStateChange?: (state: EmbeddedAISessionState, exitCode?: number) => void; /** Called with the title the agent gives its terminal. */ onTitle?: (title: string) => void; /** Shown in the terminal's place. The terminal stays connected and keeps its size under it. */ cover?: ReactNode; cancelOnClose?: boolean; compact?: boolean }) {
	const [state, setState] = useState<EmbeddedAISessionState>(initial.session.state);
	const [connection, setConnection] = useState<'connecting' | 'connected' | 'reconnecting' | 'closed'>('connecting');
	const [exitCode, setExitCode] = useState<number | undefined>(initial.session.exitCode);
	const [message, setMessage] = useState('');
	const hostRef = useRef<HTMLDivElement | null>(null);
	const controlsRef = useRef<HTMLButtonElement | null>(null);
	const terminalRef = useRef<Terminal | null>(null);
	const fitRef = useRef<FitAddon | null>(null);
	const socketRef = useRef<WebSocket | null>(null);
	const stateRef = useRef<EmbeddedAISessionState>(initial.session.state);
	const onStateChangeRef = useRef(onStateChange);
	const onTitleRef = useRef(onTitle);
	const sessionId = initial.session.id;
	const grantToken = initial.grant.token;
	const active = state === 'starting' || state === 'running';
	const covered = cover !== undefined;

	useEffect(() => { onStateChangeRef.current = onStateChange; }, [onStateChange]);
	useEffect(() => { onTitleRef.current = onTitle; }, [onTitle]);
	useEffect(() => {
		stateRef.current = initial.session.state;
		setState(initial.session.state);
		setExitCode(initial.session.exitCode);
	}, [initial.session.exitCode, initial.session.state]);

	useEffect(() => {
		if (!active) return;
		const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
		window.addEventListener('beforeunload', warn);
		return () => window.removeEventListener('beforeunload', warn);
	}, [active]);

	useEffect(() => {
		if (!hostRef.current) return;
		setConnection('connecting');
		setMessage('');
		let disposed = false; let retry: number | undefined; let terminal: Terminal | undefined; let observer: ResizeObserver | undefined; let dataDisposable: { dispose(): void } | undefined; let resizeDisposable: { dispose(): void } | undefined; let titleDisposable: { dispose(): void } | undefined; let stopTheme: (() => void) | undefined;
		// The reconnect window restarts at each disconnect, so a long-watched session survives a drop.
		let deadline = 0; let token = grantToken;
		const send = (value: unknown) => { if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify(value)); };
		// The server refuses sizes outside 20-500 columns and 5-200 rows.
		const sendResize = (columns: number, rows: number) => send({ type: 'resize', columns: Math.min(500, Math.max(20, columns)), rows: Math.min(200, Math.max(5, rows)) });
		const connect = (activeTerminal: Terminal) => {
			if (disposed) return;
			const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
			const socket = new WebSocket(`${scheme}//${location.host}/api/ai/sessions/${encodeURIComponent(sessionId)}/channel?token=${encodeURIComponent(token)}`);
			socketRef.current = socket;
			socket.onopen = () => { deadline = 0; setConnection('connected'); sendResize(activeTerminal.cols, activeTerminal.rows); };
				socket.onmessage = (event) => {
				const frame = JSON.parse(String(event.data)) as ServerFrame;
				if (frame.type === 'output' && frame.data) activeTerminal.write(frame.encoding === 'base64' ? Uint8Array.from(atob(frame.data), (character) => character.charCodeAt(0)) : frame.data);
				if (frame.type === 'state' && frame.state) { stateRef.current = frame.state; setState(frame.state); setExitCode(frame.exitCode); onStateChangeRef.current?.(frame.state, frame.exitCode); if (frame.state !== 'starting' && frame.state !== 'running') notifyEmbeddedSessionEnded(sessionId); }
				if (frame.type === 'warning') setMessage(frame.message ?? 'Terminal warning');
			};
			socket.onclose = () => {
				if (disposed) return;
				if (deadline === 0) deadline = Date.now() + 15_000;
				if (Date.now() < deadline && (stateRef.current === 'starting' || stateRef.current === 'running')) {
					setConnection('reconnecting');
					// A grant expires after a minute and a newer one replaces it, so each retry asks for a fresh grant.
					retry = window.setTimeout(() => {
						void api.embeddedAISessionGrant(sessionId).then((grant) => { token = grant.token; }).catch(() => undefined).finally(() => connect(activeTerminal));
					}, 500);
				} else { setConnection('closed'); setMessage('The terminal connection could not be restored.'); }
			};
		};
		void Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')]).then(([terminalModule, fitModule]) => {
			if (disposed || !hostRef.current) return;
			terminal = new terminalModule.Terminal({ convertEol: true, cursorBlink: true, fontSize: 12, lineHeight: 1.15, scrollback: 5000, theme: readTerminalTheme() });
			const themed = terminal; stopTheme = watchTheme(() => { themed.options.theme = readTerminalTheme(); });
			const fit = new fitModule.FitAddon(); fitRef.current = fit; terminal.loadAddon(fit); terminal.open(hostRef.current); fit.fit(); terminal.focus(); terminalRef.current = terminal;
			dataDisposable = terminal.onData((data) => send({ type: 'input', data: btoa(unescape(encodeURIComponent(data))) }));
			resizeDisposable = terminal.onResize(({ cols, rows }) => sendResize(cols, rows));
			titleDisposable = terminal.onTitleChange((next) => onTitleRef.current?.(next));
			observer = new ResizeObserver(() => fit.fit()); observer.observe(hostRef.current); connect(terminal);
		}).catch(() => setMessage('The terminal emulator could not be loaded.'));
		return () => { disposed = true; stopTheme?.(); if (retry) window.clearTimeout(retry); observer?.disconnect(); dataDisposable?.dispose(); resizeDisposable?.dispose(); titleDisposable?.dispose(); socketRef.current?.close(); terminal?.dispose(); terminalRef.current = null; fitRef.current = null; };
	}, [grantToken, sessionId]);

	useEffect(() => {
		const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && event.ctrlKey && event.shiftKey) { event.preventDefault(); controlsRef.current?.focus(); } };
		window.addEventListener('keydown', escape); return () => window.removeEventListener('keydown', escape);
	}, []);

	useEffect(() => {
		if (!visible || covered) return;
		const frame = requestAnimationFrame(() => { fitRef.current?.fit(); terminalRef.current?.focus(); });
		return () => cancelAnimationFrame(frame);
	}, [covered, mode, visible]);

	const close = () => { if (cancelOnClose && active && !window.confirm('Cancel the running AI session and close the terminal?')) return; if (cancelOnClose && active) { notifyEmbeddedSessionEnded(sessionId); void api.cancelEmbeddedAISession(sessionId).finally(() => notifyEmbeddedSessionEnded(sessionId)); } onClose(); };

	return <section className={`embedded-terminal-panel${visible ? ' active' : ''}${compact ? ' embedded-terminal-compact' : ''}`} aria-hidden={!visible} role={visible ? 'dialog' : undefined} aria-modal={visible && !compact ? 'true' : undefined} aria-labelledby={visible ? `embedded-terminal-title-${initial.session.id}` : undefined}>
		<TerminalHeader titleId={`embedded-terminal-title-${initial.session.id}`} title={title} subtitle={subtitle} status={stateLabel(state, connection, exitCode)} mode={mode} compact={compact} controlsRef={controlsRef} onStartMove={onStartMove} onToggleDockMode={onToggleDockMode} onToggleMinimize={onToggleMinimize} onToggleMaximize={onToggleMaximize} onClose={close} />
		<div ref={hostRef} className="embedded-terminal-canvas" aria-label="AI terminal output" inert={covered} />
		{covered && <div className="embedded-terminal-cover">{cover}</div>}
		{message && <p className="error" role="alert">{message}</p>}
	</section>;
}

/** A terminal's title and state, with the window's controls. Compact, it only hides the terminal. */
/** The header of the session window: what the session is, and the window's buttons. A chat has the Chat page in place of a maximized window. */
export function TerminalHeader({ titleId, icon, title, subtitle, status, mode, compact = false, controlsRef, onStartMove, onToggleDockMode, onToggleMinimize, onToggleMaximize, onOpenPage, onClose }: TerminalWindowControls & { titleId?: string; /** In place of the terminal's. */ icon?: ReactNode; title: string; subtitle: string; status: string; compact?: boolean; controlsRef?: Ref<HTMLButtonElement>; onOpenPage?: () => void; onClose?: () => void }) {
	const startMove = (event: ReactPointerEvent<HTMLElement>) => {
		if ((event.target as HTMLElement).closest('button') || mode !== 'floating') return;
		event.preventDefault();
		onStartMove(event.clientX, event.clientY);
	};
	return <header onPointerDown={startMove}>
		<div className="embedded-terminal-heading">{icon ?? <span className="embedded-terminal-heading-icon"><SquareTerminal size={19} /></span>}<div><h2 id={titleId}>{title}</h2><p>{subtitle} · <span role="status" aria-live="polite">{status}</span></p></div></div>
		<div className="embedded-terminal-window-actions">
			{!compact && <>
				<button ref={controlsRef} className="icon-button" type="button" title="Minimize" aria-label="Minimize the window" onClick={onToggleMinimize}><Minus size={18} strokeWidth={1.8} /></button>
				<button className="icon-button" type="button" title={mode === 'side_panel' ? 'Float' : 'Dock on the right'} aria-label={mode === 'side_panel' ? 'Float the window' : 'Dock the window on the right'} onClick={onToggleDockMode}>{mode === 'side_panel' ? <Columns2 size={16} strokeWidth={1.8} /> : <PanelRight size={16} strokeWidth={1.8} />}</button>
				{onOpenPage && <button className="icon-button" type="button" title="Open as the Chat page" aria-label="Open as the Chat page" onClick={onOpenPage}><Maximize2 size={15} strokeWidth={1.8} /></button>}
				{(!onOpenPage || mode === 'maximized') && <button className="icon-button" type="button" title={mode === 'maximized' ? 'Restore' : 'Maximize'} aria-label={mode === 'maximized' ? 'Restore the window size' : 'Maximize the window'} onClick={onToggleMaximize}>{mode === 'maximized' ? <Copy size={16} strokeWidth={1.8} /> : <Square size={15} strokeWidth={1.8} />}</button>}
			</>}
			{onClose && <button ref={compact ? controlsRef : undefined} className="icon-button embedded-terminal-close" type="button" title={compact ? 'Hide terminal' : 'Close'} aria-label={compact ? 'Hide terminal' : 'Close the window'} onClick={onClose}><X size={18} strokeWidth={1.8} /></button>}
		</div>
	</header>;
}

function stateLabel(state: EmbeddedAISessionState, connection: string, exitCode?: number) {
	if (connection === 'reconnecting' && (state === 'starting' || state === 'running')) return 'Reconnecting to session…';
	if (state === 'exited') return `Session exited${exitCode === undefined ? '' : ` with code ${exitCode}`}.`;
	return ({ starting: 'Starting session…', running: 'Session running', cancelled: 'Session cancelled', failed: 'Session failed' } as Record<EmbeddedAISessionState, string>)[state];
}
