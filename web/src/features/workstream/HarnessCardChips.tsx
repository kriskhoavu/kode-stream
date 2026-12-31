import { Hand } from 'lucide-react';
import { HxStatusBadge } from '../harness/HxStatusBadge';
import { WorkerChip } from '../harness/WorkerChip';
import { agentRoleLabels, hxStatuses, stageKindWhere } from '../harness/vocabulary';
import { queueText } from './harnessJoin';
import type { CardWork } from './harnessJoin';

export function HarnessCardChips({ work }: { work: CardWork }) {
	const { run, status } = work;
	const agent = run?.activeAgentRun;
	const working = status === 'working';
	const note = work.synthetic ? planNote(work) : '';
	return (
		<div className="plan-card-harness" role="group" aria-label={cardLabel(work)}>
			<span className="plan-card-harness-chips">
				<HxStatusBadge status={work.waitsForRole ? 'queued' : status} size="sm" label={badgeLabel(work)} title={queueNote(work)} />
				{agent
					? <WorkerChip engine={agent.engine} model={agent.model} role={agentRoleLabels[agent.role]} />
					: working && <WorkerChip role={run?.currentStage?.kind === 'qa' ? 'Tester' : 'Headless'} />}
				{note && <span className="plan-card-no-plan">{note}</span>}
			</span>
			{work.progress !== undefined && (
				<span className="plan-card-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(work.progress * 100)} aria-label="Run progress">
					<span style={{ width: `${Math.round(work.progress * 100)}%` }} />
				</span>
			)}
		</div>
	);
}

// What a card says about its run to a screen reader, whichever way the card draws it.
export function cardLabel(work: CardWork): string {
	const { status } = work;
	const said = work.waitsForRole ? [`Headless: ${hxStatuses.queued.label}`, work.stageLabel, roleNote(work)]
		: status === 'working' ? [`Headless: ${hxStatuses[status].label}`, work.stageLabel]
		: status === 'queued' ? [`Headless: ${hxStatuses[status].label}`, queueNote(work)]
		: [`Headless: ${badgeLabel(work) ?? hxStatuses[status].label}`];
	return [...said, work.synthetic ? planNote(work) : ''].filter(Boolean).join(', ');
}

export function ByHandChip() {
	return <span className="hx-chip plan-card-by-hand" title="A person works on this card"><Hand aria-hidden="true" size={12} />By hand</span>;
}

// A stop reads as where it ended, so it never sounds like the plan itself stopped.
export function badgeLabel(work: CardWork): string | undefined {
	if (work.status === 'reporter' && work.task.waitingFor) return `Waiting for ${work.task.waitingFor}`;
	// The badge names the run ahead, which is what a person can act on. Its icon says the card waits.
	if (work.status === 'queued' && work.queuedBehind?.length) return `After ${work.queuedBehind[0]}${work.queuedBehind.length > 1 ? ` +${work.queuedBehind.length - 1}` : ''}`;
	if (work.waitsForRole) return roleNote(work);
	if (!work.stageLabel) return undefined;
	if (work.status === 'working') return work.stageLabel;
	const kind = work.run?.currentStage?.kind;
	if (kind && (work.status === 'stopped' || work.status === 'failed')) return `${hxStatuses[work.status].label} ${stageKindWhere[kind]}`;
	return `${hxStatuses[work.status].label} · ${work.stageLabel}`;
}

// Why a started task has no run yet, in full, for the tooltip and a screen reader.
export function queueNote(work: CardWork): string | undefined {
	if (work.status !== 'queued' || !work.queuedBehind?.length) return undefined;
	return queueText(work.queuedBehind, work.runLimit);
}

// What a run waits for while the role of its next step works for other runs.
export function roleNote(work: CardWork): string | undefined {
	return work.waitsForRole ? `Waits for the ${work.waitsForRole}` : undefined;
}

export function planNote(work: CardWork): string {
	const kind = work.run?.currentStage?.kind;
	return kind && kind !== 'plan' ? 'plan not merged yet' : 'no plan yet';
}
