import { useState } from 'react';
import { Hand } from 'lucide-react';
import { NumberFlow } from '../../components/NumberFlow';
import type { HarnessApproval, HarnessTask } from '../../lib/types';
import { gateWords } from '../harness/GateCard';
import type { HarnessState } from '../harness/harnessState';
import { decisionLine, waitingApprovals } from '../harness/harnessState';
import { gateTitles } from '../harness/vocabulary';

export function NeedsYouStrip({ state, onApprove, onReject, onOpenTask }: {
	state: HarnessState;
	onApprove: (approval: HarnessApproval, reason?: string) => void;
	onReject: (approval: HarnessApproval, reason: string) => void;
	onOpenTask?: (task: HarnessTask) => void;
}) {
	const waiting = waitingApprovals(state);
	const notices = serverNotices(state);
	if (waiting.length === 0 && notices.length === 0) return null;
	return (
		<section className="needs-you" aria-labelledby="needs-you-title">
			<h2 id="needs-you-title" className="needs-you-title"><Hand aria-hidden="true" size={15} /> Needs you <small>· <NumberFlow value={waiting.length + notices.length} /></small></h2>
			<ul className="needs-you-list">
				{notices.map((notice) => <li key={notice} className="needs-you-row needs-you-notice"><span className="needs-you-text"><span className="needs-you-asks">{notice}</span></span></li>)}
				{waiting.map((approval) => <NeedsYouRow key={approval.id} approval={approval} task={state.tasks[approval.taskId]} sent={state.decisions[approval.id]} onApprove={onApprove} onReject={onReject} onOpenTask={onOpenTask} />)}
			</ul>
		</section>
	);
}

const usd = (value: number) => `$${value.toFixed(2)}`;

/** What stops the server from starting agent runs: a spent daily budget, an engine without one configured profile, or a
 * profile a role names that is not configured or was stopped. */
export function serverNotices(state: HarnessState): string[] {
	const notices: string[] = [];
	const budget = state.status?.budget;
	if (budget?.reached) notices.push(`The daily budget is spent: ${usd(budget.billedTodayUsd)} of ${usd(budget.dailyUsd)} billed today. No agent run starts until tomorrow.`);
	for (const engine of state.status?.engines ?? []) {
		if (engine.problem) notices.push(engine.problem);
	}
	for (const profile of state.status?.profiles ?? []) {
		if (profile.used && profile.problem) notices.push(profile.problem);
	}
	return notices;
}

function NeedsYouRow({ approval, task, sent, onApprove, onReject, onOpenTask }: {
	approval: HarnessApproval;
	task?: HarnessTask;
	sent?: HarnessState['decisions'][string];
	onApprove: (approval: HarnessApproval, reason?: string) => void;
	onReject: (approval: HarnessApproval, reason: string) => void;
	onOpenTask?: (task: HarnessTask) => void;
}) {
	const words = gateWords[approval.gate];
	const [asking, setAsking] = useState<'reject' | 'answer' | undefined>();
	const [text, setText] = useState('');
	const sending = sent?.state === 'sending';
	const name = task ? `${task.source.key} · ${task.title}` : 'A task';
	const asks = approval.gate === 'resume' ? 'is stuck' : approval.gate === 'question' ? 'has a question' : `waits for you to ${gateTitles[approval.gate]} it`;
	const send = () => {
		const reason = text.trim();
		if (asking === 'reject') {
			if (!reason) return;
			onReject(approval, reason);
		} else {
			onApprove(approval, reason || undefined);
		}
		setAsking(undefined);
		setText('');
	};
	return (
		<li className="needs-you-row" data-approval-id={approval.id}>
			<span className="needs-you-text">
				{task && onOpenTask ? <button type="button" className="hx-link needs-you-name" onClick={() => onOpenTask(task)}>{name}</button> : <strong className="needs-you-name">{name}</strong>}
				<span className="needs-you-asks">{asks}{approval.summary ? ` · ${approval.summary}` : ''}</span>
				{sent && <span className="needs-you-sent">{decisionLine(approval, sent)}</span>}
			</span>
			{asking ? (
				<form className="needs-you-ask" onSubmit={(event) => { event.preventDefault(); send(); }}>
					<label>
						<span className="sr-only">{asking === 'answer' ? (words.answerLabel ?? 'Your answer') : words.askLabel}</span>
						<textarea rows={2} value={text} autoFocus onChange={(event) => setText(event.target.value)} placeholder={asking === 'answer' ? words.answerPlaceholder : words.askPlaceholder} />
					</label>
					<button type="submit" className="primary" disabled={asking === 'reject' && !text.trim()}>{asking === 'answer' ? (words.answerSubmit ?? 'Send') : 'Send'}</button>
					<button type="button" className="ghost" onClick={() => { setAsking(undefined); setText(''); }}>Back</button>
				</form>
			) : (
				<span className="needs-you-actions">
					<button type="button" className="primary" disabled={sending} onClick={() => words.answerOnApprove ? setAsking('answer') : onApprove(approval)}>{sending && sent?.decision === 'approve' ? 'Sending…' : words.approve}</button>
					<button type="button" className="secondary" disabled={sending} onClick={() => setAsking('reject')}>{words.reject}</button>
				</span>
			)}
		</li>
	);
}
