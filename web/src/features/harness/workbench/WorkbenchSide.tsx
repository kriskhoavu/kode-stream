import type { HarnessAgentRun } from '../../../lib/types';

export function CheckerList({ agentRuns, onOpen, onOpenRun }: { agentRuns: HarnessAgentRun[]; onOpen?: (path: string) => void; onOpenRun: (agentRunId: string) => void }) {
	const reviews = agentRuns
		.filter((agentRun) => (agentRun.role === 'plan_reviewer' || agentRun.role === 'code_reviewer') && agentRun.state === 'succeeded')
		.sort((a, b) => Date.parse(b.startedAt ?? '') - Date.parse(a.startedAt ?? ''));
	if (reviews.length === 0) return <p className="hx-workbench-empty">The Checker has not reviewed anything in this run yet.</p>;
	return (
		<div>
			{reviews.map((review) => (
				<section key={review.id} className="hx-workbench-block">
					<button type="button" className="hx-workbench-subhead" onClick={() => onOpenRun(review.id)} title="Open the Checker's conversation">
						{review.role === 'plan_reviewer' ? 'Plan check' : 'Code check'} · round {review.round}
						<span className={`hx-badge hx-badge-sm ${review.verdict === 'approve' ? 'hx-tone-done' : 'hx-tone-waiting'}`}>{review.verdict === 'approve' ? 'Approved' : 'Changes asked'}</span>
					</button>
					{(review.findings ?? []).length === 0 && <p className="hx-workbench-empty">Nothing to fix and no suggestions.</p>}
					{(review.findings ?? []).map((finding, index) => (
						<button key={index} type="button" className="hx-workbench-finding" disabled={!finding.path || !onOpen} onClick={() => finding.path && onOpen?.(finding.path)}>
							<span className={`hx-badge hx-badge-sm ${finding.resolved ? 'hx-tone-done' : finding.severity === 'blocking' ? 'hx-tone-stopped' : 'hx-tone-idle'}`}>{finding.resolved ? 'Fixed' : finding.severity === 'blocking' ? 'Must fix' : 'Suggestion'}</span>
							<span className="hx-workbench-finding-title">{finding.title}</span>
							{finding.path && <code>{finding.path.split('/').pop()}{finding.line ? `:${finding.line}` : ''}</code>}
						</button>
					))}
				</section>
			))}
		</div>
	);
}
