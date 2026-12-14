// Adapted from SenUI's Toast Stack (https://senui.app/components/toast-stack/).
// MIT License, Copyright (c) 2026 Nguyễn Văn Rin. See THIRD_PARTY_NOTICES.md.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import './toasts.css';

export type Toast = {
	title: ReactNode;
	description?: ReactNode;
	/** Adds a small coloured icon. */
	tone?: 'neutral' | 'success' | 'error' | 'info';
	/** One button, such as Undo. Pressing it also closes the toast. */
	action?: { label: string; onClick: () => void };
	/** Milliseconds before it leaves. 0 keeps it until dismissed. */
	duration?: number;
};

type LiveToast = Toast & { id: number; out?: number };

type Toaster = {
	toasts: LiveToast[];
	push: (toast: Toast) => number;
	/** way -1 or 1 flies the toast off to that side; 0 fades it. */
	dismiss: (id: number, way?: number) => void;
};

const leaveMs = 400;
const gap = 10;
const peek = 14;
const iconPaths = { success: 'M5.4 9.4l2.3 2.3 4.9-5.2', error: 'M6.4 6.4l5.2 5.2m0-5.2l-5.2 5.2', info: 'M9 8.4v4.2M9 5.6v.1' };

const ToastContext = createContext<((toast: Toast) => number) | undefined>(undefined);

/** Shows a toast. Outside a ToastProvider the toast is dropped, so a component still renders on its own. */
export function useToast(): (toast: Toast) => number {
	return useContext(ToastContext) ?? dropToast;
}

function dropToast(): number { return 0; }

function useToaster(): Toaster {
	const [toasts, setToasts] = useState<LiveToast[]>([]);
	const next = useRef(0);
	const dismiss = useCallback((id: number, way = 0) => {
		setToasts((list) => list.map((toast) => (toast.id === id && toast.out === undefined ? { ...toast, out: way } : toast)));
		window.setTimeout(() => setToasts((list) => list.filter((toast) => toast.id !== id)), leaveMs);
	}, []);
	const push = useCallback((toast: Toast) => {
		const id = ++next.current;
		setToasts((list) => [{ ...toast, id }, ...list].slice(0, 24));
		return id;
	}, []);
	return useMemo(() => ({ toasts, push, dismiss }), [toasts, push, dismiss]);
}

/** Holds the app's toasts and draws them in a pile at the bottom right of the window. */
export function ToastProvider({ children, visible = 3, duration = 4000 }: { children: ReactNode; visible?: number; duration?: number }) {
	const toaster = useToaster();
	return (
		<ToastContext.Provider value={toaster.push}>
			{children}
			<ToastStack toaster={toaster} visible={visible} duration={duration} />
		</ToastContext.Provider>
	);
}

function ToastStack({ toaster, visible, duration }: { toaster: Toaster; visible: number; duration: number }) {
	const { toasts, dismiss } = toaster;
	const [pointing, setPointing] = useState(false);
	const [focused, setFocused] = useState(false);
	const [away, setAway] = useState(false);
	const [heights, setHeights] = useState<Record<number, number>>({});
	const measure = useCallback((id: number, height: number) => setHeights((current) => (current[id] === height ? current : { ...current, [id]: height })), []);
	const live = toasts.filter((toast) => toast.out === undefined);

	useEffect(() => {
		const onVisibility = () => setAway(document.hidden);
		document.addEventListener('visibilitychange', onVisibility);
		return () => document.removeEventListener('visibilitychange', onVisibility);
	}, []);
	useEffect(() => { if (!live.length) setPointing(false); }, [live.length]);

	const open = pointing || focused;
	const front = live[0] ? heights[live[0].id] ?? 56 : 56;
	// A toast's depth counts only the ones still staying; a leaving toast fades where it stood.
	let depth = 0;
	let offset = 0;
	const laid = toasts.map((toast) => {
		const at = { toast, depth, offset, height: heights[toast.id] };
		if (toast.out === undefined) {
			if (depth < visible) offset += (heights[toast.id] ?? 56) + gap;
			depth++;
		}
		return at;
	});
	const count = Math.min(live.length, visible);
	const height = !count ? 0 : open ? offset - gap : front + peek * (count - 1);

	return (
		<section className="toast-stack" aria-label="Notifications">
			<ol className="toast-list" aria-live="polite" style={{ height }}
				onPointerEnter={() => setPointing(true)} onPointerLeave={() => setPointing(false)}
				onFocus={() => setFocused(true)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setFocused(false); }}>
				{laid.map(({ toast, depth: at, offset: y, height: own }) => (
					<ToastItem key={toast.id} toast={toast} y={-(open ? y : at * peek)} scale={open ? 1 : 1 - Math.min(at, visible) * 0.05}
						back={!open && at > 0} height={!open && at > 0 ? front : own} gone={at >= visible} layer={visible - at}
						hold={open || away || at >= visible} duration={toast.duration ?? duration} dismiss={dismiss} measure={measure} />
				))}
			</ol>
		</section>
	);
}

function ToastItem({ toast, y, scale, back, height, gone, layer, hold, duration, dismiss, measure }: {
	toast: LiveToast; y: number; scale: number; back: boolean; height?: number; gone: boolean; layer: number; hold: boolean; duration: number;
	dismiss: Toaster['dismiss']; measure: (id: number, height: number) => void;
}) {
	const body = useRef<HTMLDivElement>(null);
	const left = useRef(duration);
	const drag = useRef<{ x: number; t: number } | null>(null);

	useEffect(() => {
		const element = body.current;
		if (!element) return;
		measure(toast.id, element.offsetHeight + 2);
		if (typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(() => measure(toast.id, element.offsetHeight + 2));
		observer.observe(element);
		return () => observer.disconnect();
	}, [toast.id, measure]);

	// The clock runs only while the toast is in view, nobody points at the stack and the tab is in front.
	useEffect(() => {
		if (hold || toast.out !== undefined || !(duration > 0)) return;
		const start = Date.now();
		const timer = window.setTimeout(() => dismiss(toast.id), Math.max(0, left.current));
		return () => { window.clearTimeout(timer); left.current -= Date.now() - start; };
	}, [hold, toast.out, toast.id, duration, dismiss]);

	const down = (event: PointerEvent<HTMLLIElement>) => {
		if (event.button > 0 || (event.target as HTMLElement).closest('button')) return;
		drag.current = { x: event.clientX, t: performance.now() };
		event.currentTarget.setPointerCapture?.(event.pointerId);
		event.currentTarget.toggleAttribute('data-drag', true);
	};
	const move = (event: PointerEvent<HTMLLIElement>) => {
		if (!drag.current) return;
		const dx = event.clientX - drag.current.x;
		event.currentTarget.style.setProperty('--toast-dx', `${dx}px`);
		event.currentTarget.style.opacity = String(Math.max(0.2, 1 - Math.abs(dx) / 240));
	};
	const up = (event: PointerEvent<HTMLLIElement>) => {
		const start = drag.current;
		if (!start) return;
		drag.current = null;
		const element = event.currentTarget;
		const dx = event.clientX - start.x;
		const flicked = Math.abs(dx) / (performance.now() - start.t) > 0.45;
		element.removeAttribute('data-drag');
		element.style.opacity = '';
		// Far enough, or flicked: it flies off that way. Otherwise it springs back.
		if (Math.abs(dx) > 90 || (flicked && Math.abs(dx) > 16)) dismiss(toast.id, Math.sign(dx));
		else element.style.setProperty('--toast-dx', '0px');
	};

	const tone = toast.tone && toast.tone !== 'neutral' ? toast.tone : undefined;
	return (
		<li className="toast" data-back={back || undefined} data-gone={gone || undefined} data-out={toast.out} aria-hidden={gone || undefined} inert={gone || undefined}
			style={{ '--toast-y': `${y}px`, '--toast-scale': scale, height, zIndex: layer } as CSSProperties}
			onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={(event) => { if (event.key === 'Escape') dismiss(toast.id); }}>
			<div ref={body} className="toast-body">
				{tone
					? <svg className="toast-icon" data-tone={tone} width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="9" fill="currentColor" /><path d={iconPaths[tone]} fill="none" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" /></svg>
					: <span />}
				<div className="toast-text">
					<div className="toast-title">{toast.title}</div>
					{toast.description && <div className="toast-description">{toast.description}</div>}
				</div>
				{toast.action
					? <button type="button" className="toast-button toast-action" onClick={() => { toast.action?.onClick(); dismiss(toast.id); }}>{toast.action.label}</button>
					: <span />}
				<button type="button" className="toast-button toast-close" aria-label="Dismiss" onClick={() => dismiss(toast.id)}>
					<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 2.5l7 7m0-7l-7 7" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" /></svg>
				</button>
			</div>
		</li>
	);
}
