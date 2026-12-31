import { useState } from 'react';
import type { CSSProperties, SyntheticEvent } from 'react';
import { Bot, ChevronDown, Hand, RotateCw } from 'lucide-react';
import { LiveTimer } from '../harness/LiveTimer';
import { WorkerChip } from '../harness/WorkerChip';
import { useNow } from '../harness/useNow';
import { agentRoleLabels, engineLabel, formatAgo, formatCost, hxStatuses, modelLabel, plural } from '../harness/vocabulary';
import type { HarnessAgentRun } from '../../lib/types';
import { cardLabel, planNote, roleNote } from './HarnessCardChips';
import { railGeometry, railModel, railWindow } from './cardRail';
import type { RailRow, RailStatus } from './cardRail';
import type { CardWork } from './harnessJoin';

// The Agent Stream's mark of a skipped step.
const SkippedMark = hxStatuses.skipped.icon;
const HeldMark = hxStatuses.queued.icon;

const said: Record<RailStatus, string> = { done: 'done', skipped: 'skipped', now: 'in work', held: 'waiting for its turn', wait: 'waiting on you', next: 'not started' };

// The card's own click opens its preview and its pointer starts a drag. Neither is meant by the fold arrow.
const stop = (event: SyntheticEvent) => event.stopPropagation();

// A card's run as a line of steps: the step in work says what the agent does now, and a step that was sent back
// forks the line. Folded, it shows three steps; the arrow shows them all.
export function HarnessCardRail({ work }: { work: CardWork }) {
	const [open, setOpen] = useState(false);
	const model = railModel(work);
	const run = work.run;
	const stage = run?.currentStage;
	if (!model || !run || !stage) return null;
	const { rows, above, below } = railWindow(model, open);
	const { height, gutter, paths } = railGeometry(rows, above, below);
	const agent = run.activeAgentRun;
	const waiting = work.status === 'waiting';
	const held = Boolean(work.waitsForRole);
	const percent = Math.round((work.progress ?? 0) * 100);
	// The rail's Plan step already says that Headless writes the plan, so the note starts once that step is behind.
	const note = work.synthetic && stage.kind !== 'plan' ? planNote(work) : '';
	return (
		<div className={waiting ? 'card-rail waiting' : held ? 'card-rail held' : 'card-rail'} role="group" aria-label={cardLabel(work)}>
			<div className="card-rail-head">
				<span className="plan-card-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label="Run progress">
					<span style={{ width: `${percent}%` }} />
				</span>
				{/* A run that waits, on a person or on a role, has no clock: it would count the wait, not the work. */}
				{!waiting && !held && <span className="card-rail-clock"><LiveTimer since={run.startedAt} label="Running for" /></span>}
				<button type="button" className="card-rail-toggle" aria-expanded={open} aria-label="Show every step" title={open ? 'Show the step in work' : 'Show every step'} onPointerDown={stop} onKeyDown={stop} onClick={(event) => { stop(event); setOpen((value) => !value); }}>
					<ChevronDown size={13} strokeWidth={2.4} aria-hidden="true" />
				</button>
			</div>
			<div className="card-rail-steps" style={{ '--rail-gutter': `${gutter}px`, height } as CSSProperties}>
				<svg className="card-rail-line" aria-hidden="true">
					{paths.map((path) => <path key={path.d} className={path.more ? `${path.kind} more` : path.kind} d={path.d} />)}
				</svg>
				<ol>
					{rows.map((row) => <RailStepRow key={row.step} row={row} agent={agent} note={roleNote(work)} waitingSince={stage.startedAt} />)}
				</ol>
			</div>
			{!waiting && (
				<div className="card-rail-meta">
					{agent ? <AgentChip agent={agent} /> : <WorkerChip role={stage.kind === 'qa' ? 'Tester' : 'Headless'} />}
					<span className="card-rail-cost hx-num" title="This run's cost so far">{formatCost(run.totals.costUsd)}</span>
				</div>
			)}
			{note && <span className="plan-card-no-plan">{note}</span>}
		</div>
	);
}

function RailStepRow({ row, agent, note, waitingSince }: { row: RailRow; agent?: HarnessAgentRun; note?: string; waitingSince?: string }) {
	const activity = agent?.progress ?? 'Starting…';
	return (
		<li className={`card-rail-row ${row.status}`} style={{ '--rail-lane': row.lane } as CSSProperties}>
			<span className="card-rail-dot" aria-hidden="true">
				{row.status === 'now' ? <RailSpinner /> : row.status === 'held' ? <HeldMark size={11} strokeWidth={2.2} /> : row.status === 'wait' ? <Hand size={12} strokeWidth={2.2} /> : row.status === 'skipped' ? <SkippedMark size={11} strokeWidth={2.5} /> : <i />}
			</span>
			<span className="card-rail-label">{row.label}<span className="sr-only">, {said[row.status]}</span></span>
			{row.rounds > 1 && (
				<span className="card-rail-retry" title={`Round ${row.rounds}. Sent back ${plural(row.rounds - 1, 'time')}.`}>
					<RotateCw size={10} strokeWidth={2.4} aria-hidden="true" /><span className="sr-only">round </span>{row.rounds}
				</span>
			)}
			{/* The line changes often, so a screen reader hears the step, not every line. The key replays the entrance. */}
			{row.status === 'now' && <span key={activity} className="card-rail-act" aria-hidden="true" title={activity}><span>{activity}</span></span>}
			{row.status === 'held' && <span className="card-rail-act" title={note}>{note}</span>}
			{row.status === 'wait' && <AskedSince since={waitingSince} />}
		</li>
	);
}

function AskedSince({ since }: { since?: string }) {
	const now = useNow(60_000);
	return <span className="card-rail-act waiting">{since ? `Asked ${formatAgo(since, now)}` : 'Waiting on you'}</span>;
}

// A narrow card names the model alone. The engine and the role wait in the tooltip.
function AgentChip({ agent }: { agent: HarnessAgentRun }) {
	const model = modelLabel(agent.model);
	return (
		<span className="hx-chip" title={[agentRoleLabels[agent.role], agent.engine, agent.model].filter(Boolean).join(' · ')}>
			<Bot aria-hidden="true" size={12} />
			<span>{model ? <><span className="card-rail-engine">{engineLabel(agent.engine)} · </span>{model}</> : engineLabel(agent.engine)}</span>
		</span>
	);
}

function RailSpinner() {
	return (
		<svg className="card-rail-spin" viewBox="0 0 12 12">
			<circle className="track" cx="6" cy="6" r="4.5" />
			<circle className="arc" cx="6" cy="6" r="4.5" />
		</svg>
	);
}
