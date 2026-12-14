// Adapted from SenUI's Tool Steps (https://senui.app/components/tool-steps/).
// MIT License, Copyright (c) 2026 Nguyễn Văn Rin. See THIRD_PARTY_NOTICES.md.
import { useId, useState, type ReactNode } from 'react';
import './tool-steps.css';

export type ToolStepStatus = 'pending' | 'running' | 'done' | 'error';

export type ToolStep = {
	id: string | number;
	/** What the step does, in words. */
	title: ReactNode;
	status: ToolStepStatus;
	/** The tool's name, shown small beside the title. */
	tool?: string;
	/** Milliseconds it took, shown once the step ends. */
	duration?: number;
	/** Input, output or error, shown when the row is opened. */
	detail?: ReactNode;
};

const statusWords: Record<ToolStepStatus, string> = { pending: 'Waiting', running: 'Running', done: 'Done', error: 'Failed' };

export function stepDuration(ms: number): string {
	if (ms < 1000) return `${Math.round(ms)}ms`;
	if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
	return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}

/** The tool calls an agent makes, one row each, from waiting to running to done or failed, with details folded underneath. */
export function ToolSteps({ steps, label = 'Tool calls', dense = false, className }: {
	steps: ToolStep[];
	/** What a screen reader calls the list. */
	label?: string;
	/** Less room between rows. */
	dense?: boolean;
	className?: string;
}) {
	const [open, setOpen] = useState<Set<string | number>>(() => new Set());
	const uid = `tool-steps${useId()}`;
	const flip = (id: string | number) => setOpen((current) => {
		const next = new Set(current);
		if (!next.delete(id)) next.add(id);
		return next;
	});
	return (
		<ol className={className ? `tool-steps ${className}` : 'tool-steps'} aria-label={label} data-dense={dense || undefined}>
			{steps.map((step, index) => {
				const foldable = step.detail !== undefined && step.detail !== null && step.detail !== '';
				const shown = foldable && open.has(step.id);
				const bodyId = `${uid}-${index}`;
				const ended = step.status === 'done' || step.status === 'error';
				const head = (
					<>
						<span className="tool-step-title">{step.title}</span>
						<span className="sr-only">{statusWords[step.status]}</span>
						{step.tool && <code className="tool-step-tool">{step.tool}</code>}
						{step.duration !== undefined && ended && <span key={step.status} className="tool-step-time">{stepDuration(step.duration)}</span>}
						{foldable && <svg className="tool-step-chevron" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5L8 6l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>}
					</>
				);
				return (
					<li key={step.id} className="tool-step" data-status={step.status}>
						<span key={step.status} className="tool-step-icon" aria-hidden="true">
							{step.status === 'pending' ? <span className="tool-step-wait" />
								: step.status === 'running' ? <span className="tool-step-spin" />
									: step.status === 'done'
										? <svg width="18" height="18" viewBox="0 0 20 20"><circle cx="10" cy="10" r="9" fill="currentColor" opacity=".14" /><path className="tool-step-check" d="M6 10.3l2.7 2.7L14 7.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
										: <svg width="18" height="18" viewBox="0 0 20 20"><circle cx="10" cy="10" r="9" fill="currentColor" opacity=".14" /><path d="M7 7l6 6M13 7l-6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>}
						</span>
						<div className="tool-step-main">
							{foldable
								? <button type="button" className="tool-step-head" aria-expanded={shown} aria-controls={bodyId} onClick={() => flip(step.id)}>{head}</button>
								: <div className="tool-step-head">{head}</div>}
							{foldable && <div id={bodyId} className="tool-step-body" data-open={shown || undefined} inert={!shown}><div className="tool-step-clip"><div className="tool-step-detail">{step.detail}</div></div></div>}
						</div>
					</li>
				);
			})}
		</ol>
	);
}
