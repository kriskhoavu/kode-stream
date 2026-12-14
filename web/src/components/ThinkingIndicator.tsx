// Adapted from SenUI's Thinking Indicator (https://senui.app/components/thinking-indicator/).
// MIT License, Copyright (c) 2026 Nguyễn Văn Rin. See THIRD_PARTY_NOTICES.md.
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import './thinking-indicator.css';

const spark = 'M8 0c.6 4.2 3.8 7.4 8 8-4.2.6-7.4 3.8-8 8-.6-4.2-3.8-7.4-8-8 4.2-.6 7.4-3.8 8-8z';

export function thinkingTime(seconds: number): string {
	return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export type ThinkingIndicatorProps = {
	/** The agent is thinking now. Set it to false when the answer starts. */
	thinking?: boolean;
	/** Seconds it thought for. Left out, the indicator times it from thinking turning true to false. */
	seconds?: number;
	/** Shown while thinking. */
	label?: string;
	/** Shown once it is done, given the seconds when they are known. */
	doneLabel?: (seconds?: number) => string;
	/** The reasoning text, shown when opened. While thinking it scrolls up as it grows. */
	children?: ReactNode;
	/** Shape beside the label while thinking. */
	variant?: 'spark' | 'dots' | 'pulse';
	/** Open at the start. */
	defaultOpen?: boolean;
	/** Lines of reasoning left in view while it streams. */
	rows?: number;
	className?: string;
};

/** A shimmering line while an agent thinks, which folds into "Thought for 12s" and opens to show the reasoning. */
export function ThinkingIndicator({ thinking = true, seconds, label = 'Thinking', doneLabel = (s) => (s === undefined ? 'Thought' : `Thought for ${thinkingTime(s)}`), children, variant = 'spark', defaultOpen = false, rows = 5, className }: ThinkingIndicatorProps) {
	const [open, setOpen] = useState(defaultOpen);
	const [took, setTook] = useState<number>();
	const start = useRef(0);
	const bodyId = `thinking${useId()}`;
	const foldable = children !== undefined && children !== null && children !== '';

	useEffect(() => {
		if (thinking) { start.current = performance.now(); return; }
		if (!start.current) return;
		setTook(Math.max(1, Math.round((performance.now() - start.current) / 1000)));
		start.current = 0;
		setOpen(false);
	}, [thinking]);

	const mark = !thinking || variant === 'spark'
		? <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><g transform="translate(.5 2.5) scale(.82)"><path className="thinking-big" d={spark} /></g><g transform="translate(10.4 .2) scale(.36)"><path className="thinking-small" d={spark} /></g></svg>
		: variant === 'dots' ? <span className="thinking-dots"><i /><i /><i /></span>
			: <span className="thinking-pulse" />;
	const head = (
		<>
			<span key={thinking ? 'live-mark' : 'done-mark'} className="thinking-mark" data-live={thinking || undefined} aria-hidden="true">{mark}</span>
			<span key={thinking ? 'live-label' : 'done-label'} className="thinking-label" aria-live="polite">{thinking ? label : doneLabel(seconds ?? took)}</span>
			{foldable && <svg className="thinking-chevron" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5L8 6l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>}
		</>
	);
	return (
		<div className={className ? `thinking-indicator ${className}` : 'thinking-indicator'} data-live={thinking || undefined} style={{ '--thinking-rows': rows } as CSSProperties}>
			{foldable
				? <button type="button" className="thinking-head" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>{head}</button>
				: <div className="thinking-head">{head}</div>}
			{foldable && (
				<div id={bodyId} className="thinking-body" data-open={open || undefined} inert={!open}>
					<div className="thinking-clip"><div className="thinking-text"><div>{children}{thinking && <i className="thinking-caret" aria-hidden="true" />}</div></div></div>
				</div>
			)}
		</div>
	);
}
