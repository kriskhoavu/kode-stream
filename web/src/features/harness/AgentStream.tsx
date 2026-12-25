import { Fragment, useEffect, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import { FlaskConical, GitPullRequestDraft, User } from 'lucide-react';
import { AgentFace, roleTone } from '../../components/AgentFace';
import type { HarnessAgentRole } from '../../lib/types';
import { hxStatuses, hxSteps } from './vocabulary';
import type { HxStatus, HxStep } from './vocabulary';
import { groupStatus } from './pipeline';
import type { PipelineModel, StepCard, StepGroup, StepRounds } from './pipeline';
import { LiveTimer } from './LiveTimer';

// The agent whose face a step shows before any agent ran it.
const stepRoles: Partial<Record<HxStep, HarnessAgentRole>> = { plan: 'planner', plan_check: 'plan_reviewer', build: 'coder', code_check: 'code_reviewer', fix: 'qa_fixer' };
// A status that says it with its icon alone. Its words are in the title and for a screen reader.
const quietStatuses: HxStatus[] = ['done', 'not_started', 'skipped', 'manual', 'idle'];
// A step with no work behind it. Its one fact stands where the line of work would.
const restingStatuses: HxStatus[] = ['not_started', 'up_next', 'skipped', 'idle'];

type Link = 'done' | 'flow' | 'wait' | 'idle';

// How the line into a group looks: taken, in use, held for a person, or not reached.
function linkInto(model: PipelineModel, index: number): Link {
	const group = model.groups[index];
	if (index === model.activeGroup) return 'flow';
	if (group.cards.some((card) => card.status === 'waiting')) return 'wait';
	return index > 0 && groupStatus(model.groups[index - 1]) === 'done' && groupStatus(group) !== 'idle' ? 'done' : 'idle';
}

// The branch to a step that serves the one above it. A checker that sent the work back colours it.
function branchTo(card: StepCard): Link | 'back' {
	if (card.status === 'working' || card.status === 'starting') return 'flow';
	if (card.status === 'needs_fix') return 'back';
	return restingStatuses.includes(card.status) ? 'idle' : 'done';
}

/** One run as the agents that do it. The first step of a group is on the line, and the others hang under it. */
export function AgentStream({ model, label, orientation = 'horizontal', onSelect, selectedId, hint = 'Click a step to open what it made.', legend = true }: {
	model: PipelineModel;
	label: string;
	orientation?: 'horizontal' | 'vertical';
	onSelect?: (card: StepCard) => void;
	selectedId?: string;
	hint?: string;
	legend?: boolean;
}) {
	const cards = model.groups.flatMap((group) => group.cards);
	const initial = Math.max(0, cards.findIndex((card) => card.current));
	const [focusIndex, setFocusIndex] = useState(initial);
	const [clicked, setSelected] = useState<string | undefined>();
	const selected = selectedId ?? clicked;
	const refs = useRef<(HTMLButtonElement | null)[]>([]);
	const currentId = model.current?.id;

	useEffect(() => {
		// `cards` comes from the same model as `currentId`, so only the id is a dependency.
		const index = cards.findIndex((card) => card.id === currentId);
		if (index >= 0) setFocusIndex(index);
	}, [currentId]);

	const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
		const keys: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
		let next = index;
		if (event.key in keys) next = Math.min(cards.length - 1, Math.max(0, index + keys[event.key]));
		else if (event.key === 'Home') next = 0;
		else if (event.key === 'End') next = cards.length - 1;
		else return;
		event.preventDefault();
		setFocusIndex(next);
		refs.current[next]?.focus();
	};

	let index = -1;
	const vertical = orientation === 'vertical';
	return (
		<div className={`hx-stepper-wrap ${orientation}`}>
			<ol className={`hx-stepper ${orientation}`} aria-label={label}>
				{model.groups.map((group, groupIndex) => {
					const start = group.id === 'start' && group.cards.length === 1;
					const dot = start && !vertical;
					const out = groupIndex + 1 < model.groups.length ? linkInto(model, groupIndex + 1) : 'idle';
					const stage = (card: StepCard, shape: 'full' | 'compact' | 'dot') => {
						index += 1;
						const position = index;
						return (
							<StageCard
								key={card.id}
								card={card}
								shape={shape}
								refCallback={(element) => { refs.current[position] = element; }}
								tabIndex={position === focusIndex ? 0 : -1}
								selected={Boolean(onSelect) && selected === card.id}
								onSelect={onSelect ? () => { setFocusIndex(position); setSelected(card.id); onSelect(card); } : undefined}
								onKeyDown={(event) => move(event, position)}
							/>
						);
					};
					return (
						<Fragment key={group.id}>
							{groupIndex > 0 && <li className={`hx-conn ${linkInto(model, groupIndex)}`} aria-hidden="true" />}
							<li className={groupClass(group, dot)} role="group" aria-label={group.label}>
								{/* Top to bottom, the groups stand on a spine: a node for each, and the line in and out of it. */}
								{vertical && groupIndex > 0 && <span className={`hx-spine in ${linkInto(model, groupIndex)}`} aria-hidden="true" />}
								{vertical && groupIndex + 1 < model.groups.length && <span className={`hx-spine out ${out}`} aria-hidden="true" />}
								{vertical && <span className={`hx-node hx-tone-${hxStatuses[group.cards[0].status].tone} hx-node-${group.cards[0].status}`} aria-hidden="true" />}
								{stage(group.cards[0], dot ? 'dot' : start ? 'compact' : 'full')}
								{group.cards.slice(1).map((card) => <div key={card.id} className={`hx-sub ${branchTo(card)}`}>{stage(card, 'compact')}</div>)}
							</li>
						</Fragment>
					);
				})}
			</ol>
			{!vertical && legend && <StepperLegend hint={onSelect ? hint : undefined} />}
		</div>
	);
}

function groupClass(group: StepGroup, dot: boolean): string {
	if (dot) return 'hx-step-start';
	const kind = group.cards[0].kind;
	return `hx-step-group${group.id === 'start' ? ' hx-step-short' : ''}${kind === 'person' || kind === 'handoff' ? ` hx-step-${kind}` : ''}`;
}

function StageCard({ card, shape, refCallback, tabIndex, selected, onSelect, onKeyDown }: {
	card: StepCard;
	shape: 'full' | 'compact' | 'dot';
	refCallback: (element: HTMLButtonElement | null) => void;
	tabIndex: number;
	selected: boolean;
	onSelect?: () => void;
	onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
	const meta = hxStatuses[card.status];
	const dot = shape === 'dot';
	// Animate only what changes while someone watches, not every page load: a step that finishes, and a step that gets the work.
	const [justDone, setJustDone] = useState(false);
	const [lit, setLit] = useState(false);
	const previous = useRef({ status: card.status, current: card.current });
	useEffect(() => {
		if (card.status === 'done' && previous.current.status !== 'done') setJustDone(true);
		if (card.current && !previous.current.current) setLit(true);
		previous.current = { status: card.status, current: card.current };
	}, [card.status, card.current]);
	const role = card.agentRun?.role ?? stepRoles[card.step];
	const tone = card.kind || !role ? undefined : roleTone(role);
	return (
		<div className="hx-stage-slot">
			<button
				ref={refCallback}
				type="button"
				className={`hx-stage hx-tone-${meta.tone} hx-stage-${card.status} hx-stage-${shape}${card.kind ? ` hx-stage-${card.kind}` : ''}${justDone ? ' just-done' : ''}${lit ? ' lit' : ''}${selected ? ' selected' : ''}${onSelect ? '' : ' static'}`}
				style={tone ? { '--hx-role': tone } as CSSProperties : undefined}
				title={dot ? `${[card.label, meta.label, ...card.meta].join(' · ')}. ${stepHint(card)}` : stepHint(card)}
				aria-label={dot ? [card.label, meta.label, ...card.meta].join(', ') : undefined}
				tabIndex={tabIndex}
				aria-current={card.current ? 'step' : undefined}
				aria-pressed={onSelect ? selected : undefined}
				onClick={onSelect}
				onKeyDown={onKeyDown}
				onAnimationEnd={(event) => {
					if (event.animationName === 'hx-glow') setJustDone(false);
					if (event.animationName.startsWith('hx-lit')) setLit(false);
				}}
			>
				{shape === 'full' && <FullStage card={card} role={role} justDone={justDone} />}
				{shape === 'compact' && <CompactStage card={card} role={role} justDone={justDone} />}
			</button>
		</div>
	);
}

// A step on the line: who does it, its line of work, and its round and figures.
function FullStage({ card, role, justDone }: { card: StepCard; role?: HarnessAgentRole; justDone: boolean }) {
	// A person's step and the hand-off give their name the whole row, so their status stands at the foot.
	const narrow = card.kind === 'person' || card.kind === 'handoff';
	const waiting = card.status === 'waiting';
	const lead = card.does === undefined && (narrow || restingStatuses.includes(card.status));
	const does = lead ? card.meta[0] : card.does;
	const facts = lead ? card.meta.slice(1) : card.meta;
	const quiet = quietStatuses.includes(card.status);
	return <>
		<span className="hx-stage-head">
			<StageMark card={card} role={role} />
			<span className="hx-stage-title">
				<span className="hx-stage-name">{card.label}</span>
				{card.who && <span className="hx-stage-who">{card.who}</span>}
			</span>
			{!narrow && !waiting && <StageStatus status={card.status} bare={quiet} justDone={justDone} />}
		</span>
		{waiting
			? <span className="hx-stage-does"><StageStatus status={card.status} justDone={false} /></span>
			: <span className={`hx-stage-does${card.does && card.status === 'working' ? ' live' : ''}`} title={does}>{does}</span>}
		<span className="hx-stage-foot">
			{card.rounds && !restingStatuses.includes(card.status) && <RoundPips rounds={card.rounds} done={card.status === 'done'} />}
			<span className="hx-stage-meta">
				{card.since && <LiveTimer since={card.since} label="for" />}
				{!(waiting && narrow) && facts.map((fact) => <span key={fact}>{fact}</span>)}
			</span>
			{narrow && !waiting && <StageStatus status={card.status} bare={quiet} justDone={justDone} />}
		</span>
	</>;
}

// A step in one row: Start in the drawer, and a step that hangs under the one it serves.
function CompactStage({ card, role, justDone }: { card: StepCard; role?: HarnessAgentRole; justDone: boolean }) {
	return (
		<span className="hx-stage-head">
			<StageMark card={card} role={role} small />
			<span className="hx-stage-title">
				<span className="hx-stage-name">{card.label}</span>
				<span className="hx-stage-meta">
					{card.since && <LiveTimer since={card.since} label="for" />}
					{card.meta.map((fact) => <span key={fact}>{fact}</span>)}
				</span>
			</span>
			<StageStatus status={card.status} bare justDone={justDone} />
		</span>
	);
}

function StageMark({ card, role, small }: { card: StepCard; role?: HarnessAgentRole; small?: boolean }) {
	if (card.kind === 'person') return <span className="hx-stage-mark person" aria-hidden="true"><User /></span>;
	if (card.kind === 'tests') return <span className="hx-stage-mark" aria-hidden="true"><FlaskConical /></span>;
	if (card.kind === 'handoff') return <span className="hx-stage-mark" aria-hidden="true"><GitPullRequestDraft /></span>;
	// A step that has no work yet shows its agent asleep, in grey.
	return <AgentFace status={card.status} tone={restingStatuses.includes(card.status) || !role ? 'var(--muted)' : roleTone(role)} size={small ? 'xs' : 'sm'} />;
}

function StageStatus({ status, bare = false, justDone }: { status: HxStatus; bare?: boolean; justDone: boolean }) {
	const meta = hxStatuses[status];
	const Icon = meta.icon;
	return (
		<span className={bare ? 'hx-stage-status bare' : 'hx-stage-status'}>
			<Icon aria-hidden="true" strokeWidth={2.5} key={status} className={justDone ? 'hx-check-draw' : undefined} />
			<span className={bare ? 'sr-only' : undefined}>{meta.label}</span>
		</span>
	);
}

function RoundPips({ rounds, done }: { rounds: StepRounds; done: boolean }) {
	const text = `${rounds.unit} ${rounds.now} of ${rounds.of}`;
	return (
		<span className="hx-pips" role="img" aria-label={text} title={text}>
			{Array.from({ length: rounds.of }, (_, at) => <i key={at} className={at + 1 < rounds.now || (at + 1 === rounds.now && done) ? 'on' : at + 1 === rounds.now ? 'now' : undefined} />)}
		</span>
	);
}

/** A run in one line, one part for each group of steps. It stands where the whole stream has no room. */
export function StreamRail({ model }: { model: PipelineModel }) {
	// Start is a person's press, and the run has it behind it once there is a run to draw.
	const groups = model.groups.filter((group) => group.id !== 'start');
	return (
		<span className="hx-stream-rail" aria-hidden="true">
			{groups.map((group) => <i key={group.id} className={railPart(group)} />)}
		</span>
	);
}

function railPart(group: StepGroup): string | undefined {
	if (group.cards.some((card) => card.status === 'waiting')) return 'wait';
	if (group.cards.some((card) => card.status === 'working' || card.status === 'starting')) return 'now';
	if (group.cards.some((card) => card.status === 'failed')) return 'failed';
	const status = groupStatus(group);
	return status === 'done' ? 'done' : status === 'active' ? 'begun' : undefined;
}

export function stepHint(card: StepCard): string {
	return `${card.hint ?? hxSteps[card.step].explain} ${statusSentence(card.status)}`;
}

function statusSentence(status: HxStatus): string {
	switch (status) {
		case 'working': return 'It is running now.';
		case 'waiting': return 'It is waiting for a person to decide.';
		case 'done': return 'It is done.';
		case 'needs_fix': return 'It found something to fix, so it runs again.';
		case 'failed': return "It didn't pass.";
		case 'stopped': return 'It was stopped.';
		case 'skipped': return 'It was not needed this time.';
		case 'manual': return 'A person did it by hand.';
		default: return 'It has not started yet.';
	}
}

export function StepperLegend({ hint }: { hint?: string }) {
	const items: HxStatus[] = ['done', 'working', 'waiting', 'stopped', 'not_started', 'manual'];
	return (
		<div className="hx-legend" aria-label="Legend">
			{items.map((status) => (
				<span key={status}><i className={`hx-swatch hx-tone-${hxStatuses[status].tone} ${status === 'not_started' || status === 'manual' ? 'outline' : ''}`} aria-hidden="true" />{hxStatuses[status].label}</span>
			))}
			{hint && <span className="hx-legend-hint">{hint}</span>}
		</div>
	);
}
