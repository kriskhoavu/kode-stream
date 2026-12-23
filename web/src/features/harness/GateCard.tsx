import { useEffect, useId, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Hand, MessageCircleQuestion, TriangleAlert } from 'lucide-react';
import type { HarnessApproval, HarnessApprovalGate, HarnessTask } from '../../lib/types';
import { useModalDialog } from '../../components/overlay';
import type { SentDecision } from './harnessState';
import { decisionLine } from './harnessState';
import { HxStatusBadge } from './HxStatusBadge';
import { agentRoleLabels, formatAgo, formatCost, formatMinutes, gateTitles, plural } from './vocabulary';
import { useNow } from './useNow';
import { ModalLayer } from '../../components/ModalLayer';

type GateWords = { approve: string; reject: string; askTitle: string; askLabel: string; askPlaceholder: string; replan?: { label: string; title: string; placeholder: string }; answerOnApprove?: boolean; answerLabel?: string; answerPlaceholder?: string; answerSubmit?: string; noteLink?: string };

export const gateWords: Record<HarnessApprovalGate, GateWords> = {
	start: { approve: 'Start', reject: 'Not now', askTitle: 'Why not now?', askLabel: 'Reason', askPlaceholder: 'Say why this task should wait. The Sorter keeps it in line.' },
	plan: { approve: 'Approve', reject: 'Ask for changes', askTitle: 'What should change?', askLabel: 'What should change?', askPlaceholder: 'Tell the Planner what to change. This is sent back with the plan.' },
	resume: { approve: 'Retry', reject: 'Stop this task', askTitle: 'Why stop it?', askLabel: 'Reason', askPlaceholder: 'Say why. The task stays in the Task Queue as Stopped, and Start again begins a new run.', noteLink: 'Retry with a note', answerLabel: 'A note for the next try', answerPlaceholder: 'Optional. What to do differently this time. The agent reads it with the Checker\'s findings.', answerSubmit: 'Send and retry' },
	review: { approve: 'Hand off', reject: 'Back to Build', askTitle: 'What should the Builder change?', askLabel: 'What should change?', askPlaceholder: 'Tell the Builder what to change. The change comes back to your review once its tests pass.', replan: { label: 'Back to Plan', title: 'What should the plan change?', placeholder: 'Tell the Planner what to change. You approve the new plan, the Builder follows it, and the change comes back to your review.' } },
	clarify: { approve: 'Continue anyway', reject: 'Dismiss', askTitle: 'Why dismiss it?', askLabel: 'Reason', askPlaceholder: 'Say why. The run stops, and the task stays in the Task Queue as Stopped.', answerOnApprove: true, answerLabel: 'What the Planner should know', answerPlaceholder: 'Answer what you can. The Planner plans from your answer and the ticket, and stops waiting for the reporter.', answerSubmit: 'Send and continue' },
	question: { approve: 'Answer and continue', reject: 'Stop this task', askTitle: 'Why stop it?', askLabel: 'Reason', askPlaceholder: 'Say why. The task stays in the Task Queue as Stopped, and Start again begins a new run.', answerOnApprove: true, answerLabel: 'Your answers', answerPlaceholder: 'Answer each question in a line or two. The agent continues from your answers and does not ask again.', answerSubmit: 'Send and continue' }
};

export function reporterLabel(approval: HarnessApproval): string {
	return approval.context?.reporter || 'the reporter';
}

function askerLabel(approval: HarnessApproval): string {
	return approval.context?.role ? agentRoleLabels[approval.context.role] : 'Planner';
}

export function consequence(approval: HarnessApproval): string {
	const estimate = approval.estimate;
	const minutes = estimate?.minMinutes && estimate.maxMinutes ? `about ${estimate.minMinutes}–${estimate.maxMinutes} minutes` : estimate?.maxMinutes ? `about ${estimate.maxMinutes} minutes` : '';
	const cost = estimate?.costUsd !== undefined ? `around ${formatCost(estimate.costUsd)}` : '';
	const usually = minutes || cost ? ` That usually takes ${[minutes, cost].filter(Boolean).join(' and ')}.` : '';
	switch (approval.gate) {
		case 'start': return `Approving lets the Planner start on this task. Nothing runs before that.${usually}`;
		case 'plan': return `Approving lets the Builder start writing code.${usually}`;
		case 'review': return 'The tests passed twice. Try the change in a session of your own in its worktree, and change what you like. Hand off commits your changes, tests them again if there are any, and opens a draft pull request. Nothing merges on its own.';
		case 'resume': return approval.summary ?? 'Headless stopped and cannot decide alone how to continue.';
		case 'question': return `${approval.summary ?? `The ${askerLabel(approval)} stopped to ask you before going on.`} Nothing runs on this task until you answer.`;
		case 'clarify': return `The Planner found the ticket does not say enough to plan from. ${approval.summary ?? ''} Post the comment below on the ticket: when ${reporterLabel(approval)} replies there, the Planner reads the reply and goes on. Kode Stream posts nothing.`.replace(/ {2,}/g, ' ');
	}
}

export function gateHeading(approval: HarnessApproval, task?: HarnessTask): string {
	const name = task ? `${task.source.key} · ${task.title}` : 'this task';
	if (approval.gate === 'resume') return `Waiting on you: ${name} is stuck`;
	if (approval.gate === 'question') return `Waiting on you: the ${askerLabel(approval)} asks about ${name}`;
	if (approval.gate === 'clarify') return `Waiting for ${reporterLabel(approval)}: ${name}`;
	return `Waiting on you: ${gateTitles[approval.gate]} ${name}`;
}

/** The short heading of a compact gate card, which sits under a card that already names the task. */
export function gateAsk(approval: HarnessApproval): string {
	switch (approval.gate) {
		case 'start': return 'Start this task?';
		case 'plan': return 'Approve the plan';
		case 'review': return 'Review the change';
		case 'resume': return 'Stuck: decide how to go on';
		case 'question': return `The ${askerLabel(approval)} has a question`;
		case 'clarify': return `Waiting for ${reporterLabel(approval)}`;
	}
}

export function GateCard({ approval, task, sent, attention = false, compact = false, inline = false, autoFocus = false, onApprove, onReject, onOpen, openLabel = 'See the plan', onSession, sessionLabel = 'Try it in a session' }: {
	approval: HarnessApproval;
	task?: HarnessTask;
	sent?: SentDecision;
	attention?: boolean;
	/** One heading, the facts and the actions: the card around it names the task, and the details open on its page. */
	compact?: boolean;
	/** Its text field opens inside the card, not in a dialog. */
	inline?: boolean;
	autoFocus?: boolean;
	onApprove: (reason?: string) => void;
	onReject: (reason: string, decision?: 'reject' | 'replan') => void;
	onOpen?: () => void;
	openLabel?: string;
	onSession?: () => void;
	sessionLabel?: string;
}) {
	const now = useNow(30_000);
	const [dialog, setDialog] = useState<'reject' | 'replan' | 'answer' | undefined>();
	const approveRef = useRef<HTMLButtonElement | null>(null);
	const words = gateWords[approval.gate];
	const decided = approval.state !== 'requested';
	const sending = sent?.state === 'sending';
	const line = decisionLine(approval, sent);
	const back = () => {
		setDialog(undefined);
		if (inline) window.setTimeout(() => approveRef.current?.focus(), 0);
	};

	useEffect(() => {
		if (autoFocus && !decided) approveRef.current?.focus();
	}, [autoFocus, decided]);

	if (decided) {
		return (
			<article className="hx-card hx-gate hx-gate-decided" aria-label={`${task?.source.key ?? 'Task'} decided`}>
				<div className="hx-gate-icon ok" aria-hidden="true"><Check strokeWidth={2.5} className={sent ? 'hx-check-draw' : undefined} /></div>
				<div className="hx-gate-body">
					<h3>{task ? `${task.source.key} · ${task.title}` : 'Decision recorded'}</h3>
					<p>{line}{approval.decidedAt ? ` · ${formatAgo(approval.decidedAt, now)}` : ''}{approval.reason ? `. “${approval.reason}”` : ''}</p>
				</div>
				{onOpen && <button type="button" className="hx-link" onClick={onOpen}>See progress</button>}
			</article>
		);
	}

	const context = approval.context;
	const stuck = approval.gate === 'resume';
	const clarifying = approval.gate === 'clarify';
	const asking = approval.gate === 'question' || clarifying;
	const questions = context?.questions ?? [];
	const choices = context?.choices ?? [];
	const facts = [
		compact && questions.length > 0 ? plural(questions.length, 'question') : '',
		compact && choices.length > 0 ? plural(choices.length, 'choice') + ' made alone' : '',
		context?.blocking !== undefined ? `${context.blocking} must fix` : '',
		context?.advisory !== undefined ? plural(context.advisory, 'suggestion') : '',
		context?.rounds ? plural(context.rounds, 'round') : '',
		context?.durationMs ? formatMinutes(context.durationMs) : '',
		context?.costUsd !== undefined ? formatCost(context.costUsd) : ''
	].filter(Boolean).join(' · ');
	const decision: DecisionText | undefined = dialog && {
		label: dialog === 'answer' ? (words.answerLabel ?? 'Answer the question the Planner could not decide') : dialog === 'replan' && words.replan && inline ? words.replan.title : words.askLabel,
		placeholder: dialog === 'answer' ? (words.answerPlaceholder ?? 'Your answer is added to the task and the Planner starts a fresh round.') : dialog === 'replan' && words.replan ? words.replan.placeholder : words.askPlaceholder,
		submitLabel: dialog === 'answer' ? (words.answerSubmit ?? 'Send and retry') : approval.gate === 'plan' || dialog === 'replan' ? 'Send to Planner' : approval.gate === 'review' ? 'Send to Builder' : 'Send',
		// The card itself lists the questions, and the form stands under them.
		questions: dialog === 'answer' && asking && !inline ? questions : undefined,
		optional: dialog === 'answer' && Boolean(words.noteLink),
		onCancel: back,
		onSubmit: (reason) => {
			setDialog(undefined);
			if (dialog === 'answer') onApprove(reason);
			else if (dialog === 'replan') onReject(reason, 'replan');
			else onReject(reason);
		}
	};

	return (
		<article className={['hx-card', 'hx-gate', attention ? 'hx-gate-attention' : '', compact ? 'hx-gate-compact' : ''].filter(Boolean).join(' ')} aria-label={gateHeading(approval, task)}>
			<div className={clarifying ? 'hx-gate-icon reporter' : 'hx-gate-icon'} aria-hidden="true">{stuck ? <TriangleAlert /> : asking ? <MessageCircleQuestion /> : <Hand />}</div>
			<div className="hx-gate-body">
				<h3>{compact ? gateAsk(approval) : gateHeading(approval, task)}</h3>
				{!compact && <p>{consequence(approval)}</p>}
				{!compact && questions.length > 0 && (
					<div className="hx-gate-questions">
						{!asking && <p className="hx-muted">The {askerLabel(approval)} left these open and went on without an answer:</p>}
						<ol aria-label={clarifying ? `Questions for ${reporterLabel(approval)}` : asking ? `What the ${askerLabel(approval)} asks` : `Open questions from the ${askerLabel(approval)}`}>
							{questions.map((question, index) => <li key={index}>{question}</li>)}
						</ol>
					</div>
				)}
				{!compact && choices.length > 0 && (
					<div className="hx-gate-questions">
						<p className="hx-muted">Choices the {approval.gate === 'review' ? 'Builder' : askerLabel(approval)} made alone. They need no answer. To change one, {approval.gate === 'review' ? 'send the change back' : 'ask for changes'} and say which.</p>
						<ul aria-label="Choices the agent made">
							{choices.map((choice, index) => <li key={index}>{choice}</li>)}
						</ul>
					</div>
				)}
				{!compact && clarifying && context?.draft && <ClarifyDraft draft={context.draft} url={task?.source.url} />}
				<div className="hx-gate-facts">
					{context?.verdict === 'approve' && <HxStatusBadge status="done" label={approval.gate === 'plan' ? 'Plan check passed' : 'Checks passed'} />}
					{stuck && <HxStatusBadge status="stopped" />}
					{facts && <span className="hx-muted hx-num">{facts}</span>}
					{onSession && <button type="button" className="hx-link" onClick={onSession}>{sessionLabel}</button>}
					{onOpen && <button type="button" className="hx-link" onClick={onOpen}>{stuck ? 'See what the Checker said' : openLabel}</button>}
					{words.noteLink && <button type="button" className="hx-link" disabled={sending || Boolean(decision)} onClick={() => setDialog('answer')}>{words.noteLink}</button>}
				</div>
				{line && <p className={sent?.state === 'failed' ? 'hx-gate-status error' : 'hx-gate-status'} role={sent?.state === 'failed' ? 'alert' : undefined}>{line}</p>}
			</div>
			{decision && inline
				? <div className="hx-gate-form"><DecisionForm key={dialog} focus {...decision} /></div>
				: <div className="hx-gate-actions">
					<button ref={approveRef} type="button" className="primary" disabled={sending} data-autofocus={autoFocus || undefined} onClick={() => words.answerOnApprove ? setDialog('answer') : onApprove()}>{sending && sent?.decision === 'approve' ? 'Sending…' : words.approve}</button>
					<button type="button" className="secondary" disabled={sending} onClick={() => setDialog('reject')}>{words.reject}</button>
					{words.replan && <button type="button" className="secondary" disabled={sending} onClick={() => setDialog('replan')}>{words.replan.label}</button>}
				</div>}
			{decision && !inline && <GateDecisionDialog title={dialog === 'answer' ? (words.answerLabel ?? 'Your answer') : dialog === 'replan' && words.replan ? words.replan.title : words.askTitle} {...decision} />}
		</article>
	);
}

type DecisionText = {
	label: string;
	placeholder: string;
	submitLabel: string;
	questions?: string[];
	optional?: boolean;
	onCancel: () => void;
	onSubmit: (reason: string) => void;
};

export function GateDecisionDialog({ title, ...text }: DecisionText & { title: string }) {
	const dialog = useModalDialog(text.onCancel);
	return (
		<ModalLayer><div className="confirm-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) text.onCancel(); }}>
			<section ref={dialog.ref} className="confirm-dialog hx-dialog" role="dialog" aria-modal="true" aria-labelledby={dialog.titleId}>
				<header>
					<h2 id={dialog.titleId}>{title}</h2>
					<button className="icon-button" type="button" aria-label="Close dialog" onClick={text.onCancel}>×</button>
				</header>
				<DecisionForm {...text} />
			</section>
		</div></ModalLayer>
	);
}

function DecisionForm({ label, placeholder, submitLabel, questions, optional, focus = false, onCancel, onSubmit }: DecisionText & { /** Takes the focus itself. A dialog does that for its form. */ focus?: boolean }) {
	const id = useId();
	const [reason, setReason] = useState('');
	const [error, setError] = useState('');
	const form = useRef<HTMLFormElement>(null);
	// The focus brings the field into view, not the buttons below it.
	useEffect(() => { if (focus) form.current?.scrollIntoView?.({ block: 'nearest' }); }, [focus]);
	const submit = () => {
		if (!reason.trim() && !optional) {
			setError('Write a few words first. Headless sends them with your decision.');
			return;
		}
		onSubmit(reason.trim());
	};
	return (
		<form ref={form} onSubmit={(event) => { event.preventDefault(); submit(); }}>
			{questions && questions.length > 0 && <ol className="hx-dialog-questions" aria-label="The questions">{questions.map((question, index) => <li key={index}>{question}</li>)}</ol>}
			<label className="hx-field">
				<span>{label}</span>
				<textarea
					data-autofocus
					autoFocus={focus}
					value={reason}
					placeholder={placeholder}
					aria-invalid={Boolean(error) || undefined}
					aria-describedby={error ? `${id}-error` : undefined}
					onChange={(event) => { setReason(event.target.value); setError(''); }}
					onKeyDown={(event) => {
						if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
							event.preventDefault();
							submit();
						}
					}}
				/>
			</label>
			{error && <p className="hx-field-error" id={`${id}-error`} role="alert">{error}</p>}
			<footer>
				<button className="ghost" type="button" onClick={onCancel}>Back</button>
				<button className="primary" type="submit">{submitLabel}</button>
			</footer>
		</form>
	);
}

function ClarifyDraft({ draft, url }: { draft: string; url?: string }) {
	const [copied, setCopied] = useState<'yes' | 'no' | undefined>();
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(draft);
			setCopied('yes');
		} catch {
			setCopied('no');
		}
	};
	return (
		<section className="hx-gate-draft" aria-label="Comment for the ticket">
			<header>
				<span>Comment for the ticket</span>
				<button type="button" className="hx-link" onClick={() => void copy()}><Copy size={13} aria-hidden="true" />{copied === 'yes' ? 'Copied' : 'Copy'}</button>
				{url && <a className="hx-link" href={url} target="_blank" rel="noreferrer"><ExternalLink size={13} aria-hidden="true" />Open the ticket</a>}
			</header>
			<pre>{draft}</pre>
			{copied === 'no' && <p className="hx-muted" role="status">Copying is not allowed here. Select the text and copy it.</p>}
		</section>
	);
}
