import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Bot, Check, ChevronRight, Circle } from 'lucide-react';
import { api } from '../../shared/api';
import { readPreference, writePreference } from '../../shared/preferences/store';
import type { PhaseStatus, PlanPhase } from './planPhases';
import { implementationPlanFile, readPhases } from './planPhases';
import './planFlow.css';
import { SlidingGroup } from '../../components/SlidingMarker';

export type FlowMode = 'flow' | 'pipeline';

const modeKey = 'plan-flow-mode';
const statusLabels: Record<PhaseStatus, string> = { done: 'done', in_progress: 'in progress', pending: 'pending', no_checklist: 'no checklist' };

export interface FlowAgent {
	id: string;
	label: string;
	live: boolean;
}

export type PhasesState = { state: 'loading' } | { state: 'missing'; message?: string } | { state: 'error'; message: string } | { state: 'read'; phases: PlanPhase[] };

// usePhases reads the plan's implementation plan once per source key. `load` returns undefined when the plan has none, or
// why it cannot be read. With `pollMs` it reads again on that interval and changes the state only when the plan changed,
// so a checkbox an agent ticks shows without a commit.
export function usePhases(key: string | undefined, load: (signal: AbortSignal) => Promise<string | { missing: string } | undefined>, pollMs?: number): PhasesState {
	const [state, setState] = useState<PhasesState>({ state: 'loading' });
	// The interval may change while the key stays, so the loop reads it each time rather than starting over.
	const poll = useRef(pollMs);
	poll.current = pollMs;
	useEffect(() => {
		if (!key) { setState({ state: 'missing' }); return; }
		const controller = new AbortController();
		let last: string | undefined;
		const read = (first: boolean) => load(controller.signal)
			.then((markdown) => {
				if (controller.signal.aborted) return;
				const seen = typeof markdown === 'string' ? `read:${markdown}` : markdown === undefined ? 'missing' : `missing:${markdown.missing}`;
				if (seen === last) return;
				last = seen;
				setState(markdown === undefined ? { state: 'missing' } : typeof markdown === 'string' ? { state: 'read', phases: readPhases(markdown) } : { state: 'missing', message: markdown.missing });
			})
			.catch((caught) => { if (!controller.signal.aborted && first) setState({ state: 'error', message: caught instanceof Error ? caught.message : 'The plan could not be read.' }); });
		setState({ state: 'loading' });
		void read(true);
		let timer: number | undefined;
		const next = () => {
			if (!poll.current) return;
			timer = window.setTimeout(() => { void (document.hidden ? Promise.resolve() : read(false)).finally(() => { if (!controller.signal.aborted) next(); }); }, poll.current);
		};
		next();
		return () => { controller.abort(); window.clearTimeout(timer); };
		// `load` is rebuilt on every render. The key names what it reads.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [key, Boolean(pollMs)]);
	return state;
}

// useItemPhases reads the phases of a plan item's implementation-plan.md as the checkout holds it, again every `pollMs`
// while an agent works on it.
export function useItemPhases(itemId: string | undefined, commit?: string, pollMs?: number): PhasesState {
	return usePhases(itemId && `${itemId}:${commit ?? ''}`, async (signal) => {
		const files = await api.files(itemId!, undefined, signal);
		const file = files.find((candidate) => candidate.path === implementationPlanFile);
		return file ? (await api.file(itemId!, file.id, undefined, signal)).content : undefined;
	}, pollMs);
}

/** The box of the agent at work, and the step it is taking. */
export interface FlowWorking {
	box: 'planner' | 'implementer' | 'checker';
	step: 'write' | 'read' | 'verify' | 'report';
}

const handOffMs = 600;
const markMs = 1600;

function reducedMotion(): boolean {
	return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// useFlowMode remembers the person's choice between Pipeline and Flow on every headless run. Pipeline comes first.
export function useFlowMode(): [FlowMode, (mode: FlowMode) => void] {
	const [mode, setMode] = useState<FlowMode>(() => readPreference<FlowMode>(modeKey, (value) => value === 'pipeline' ? 'pipeline' : value === 'flow' ? 'flow' : undefined, 'pipeline'));
	return [mode, (next) => { setMode(next); writePreference(modeKey, next); }];
}

// FlowModeSwitch is the headless run's choice between its steps and its plan's flow.
export function FlowModeSwitch({ mode, onChange }: { mode: FlowMode; onChange: (mode: FlowMode) => void }) {
	return <SlidingGroup className="segmented-control segmented-control-compact plan-flow-switch" role="tablist" aria-label="Plan view">
		<button type="button" role="tab" className={mode === 'pipeline' ? 'active' : ''} aria-selected={mode === 'pipeline'} onClick={() => onChange('pipeline')}>Pipeline</button>
		<button type="button" role="tab" className={mode === 'flow' ? 'active' : ''} aria-selected={mode === 'flow'} onClick={() => onChange('flow')}>Flow</button>
	</SlidingGroup>;
}

// PlanFlow draws a plan as its work moves: the planner that wrote it, its phases from the implementation plan, and the
// agents and checks that work through them. Open phases are outlined in the accent colour, the way the numbered steps
// are. A phase opens to its checkboxes, and each box opens what it names when the view can show it.
export function PlanFlow({ planKey, subtitle, phases, agents, checks, builds, working, onOpenPlan, onSelectAgent, onOpenBuilds, onOpenChecks }: {
	planKey: string;
	subtitle: string;
	phases: PhasesState;
	agents: FlowAgent[];
	checks: string;
	/** What the implementer did, shown in place of its agents when the box opens its work. */
	builds?: string;
	/** The agent at work, whose box pulses and whose arrow moves. */
	working?: FlowWorking;
	/** Opens the plan the planner wrote. */
	onOpenPlan?: () => void;
	onSelectAgent?: (id: string) => void;
	/** Opens the implementer's work. */
	onOpenBuilds?: () => void;
	onOpenChecks?: () => void;
}) {
	const [opened, setOpened] = useState<string>();
	const read = phases.state === 'read' ? phases.phases : [];
	const closed = read.filter((phase) => phase.status === 'done');
	const open = read.filter((phase) => phase.status !== 'done');
	const motion = useFlowMotion(read, working);
	// While an agent builds or checks, the first open phase is the one it works on.
	const current = working && working.box !== 'planner' ? open[0]?.id : undefined;
	const row = (phase: PlanPhase) => <PhaseRow key={phase.id} phase={phase} current={phase.id === current} closing={motion.closing.has(phase.id)} open={opened === phase.id} onToggle={() => setOpened((now) => now === phase.id ? undefined : phase.id)} />;
	const box = (name: FlowWorking['box']) => working?.box === name ? 'working' : motion.handedOff === name ? 'handed-off' : undefined;
	const moving = (step: FlowWorking['step'] | 'mark') => step === 'mark' ? motion.marking : working?.step === step;
	// The planner and its phases fill the left; the agents that work through the phases stand beside them, so a long plan
	// grows down without pushing the agents out of sight.
	return <div className="plan-flow-frame"><section className="plan-flow" aria-label={`Flow of ${planKey}`}>
		<div className="plan-flow-top">
			<FlowBox state={box('planner')} title={<><Bot size={15} aria-hidden="true" /> Agent Planner</>} label={`Open the plan of ${planKey}`} onClick={onOpenPlan}><span>{`${planKey} · ${subtitle}`}</span></FlowBox>
		</div>
		<FlowStep className="plan-flow-down plan-flow-write" moving={moving('write')} label="1. Write the plan" />
		<div className="plan-flow-panel">
			<header><strong>Phases</strong><span>implementation-plan.md</span></header>
			{phases.state === 'loading' && <p className="plan-flow-note">Reading the plan…</p>}
			{phases.state === 'missing' && <p className="plan-flow-note">{phases.message ?? 'This plan has no implementation-plan.md, so it has no phases to show.'}</p>}
			{phases.state === 'error' && <p className="plan-flow-note" role="alert">{phases.message}</p>}
			{phases.state === 'read' && read.length === 0 && <p className="plan-flow-note">implementation-plan.md names no phases.</p>}
			{read.length > 0 && <table ref={motion.table} className="plan-flow-phases">
				<thead><tr><th scope="col">Wave</th><th scope="col">Phase</th><th scope="col">Checks</th><th scope="col">Status</th></tr></thead>
				<tbody className="plan-flow-closed">{closed.map(row)}</tbody>
				{open.length > 0 && <tbody className="plan-flow-open" aria-label="Open phases">{open.map(row)}</tbody>}
			</table>}
		</div>
		<div className="plan-flow-side">
			<div className="plan-flow-stacked" aria-hidden="true">
				<FlowStep className="plan-flow-down" moving={moving('read')} label="3. Read open phases" />
				<FlowStep className="plan-flow-up" moving={moving('mark')} label="6. Mark done" />
			</div>
			<div className="plan-flow-across" aria-hidden="true">
				<span className={`plan-flow-right${moving('read') ? ' moving' : ''}`}>3. Read open phases</span>
				<span className={`plan-flow-left${moving('mark') ? ' moving' : ''}`}>6. Mark done</span>
			</div>
			{onOpenBuilds
				? <FlowBox state={box('implementer')} title={<><Bot size={15} aria-hidden="true" /> Agent Implementer</>} label={`Open the build of ${planKey}`} onClick={onOpenBuilds}><span>{builds}</span></FlowBox>
				: <div className={boxClass('plan-flow-box', box('implementer'))}>
					<strong><Bot size={15} aria-hidden="true" /> Agent Implementer</strong>
					{agents.length === 0 ? <span>No agent yet</span> : <AgentList label="Agents on this plan" agents={agents} onSelect={onSelectAgent} />}
				</div>}
			<div className="plan-flow-checks">
				<FlowStep className="plan-flow-down" moving={moving('verify')} label="4. Verify" />
				<FlowStep className="plan-flow-up" moving={moving('report')} label="5. Report back" />
			</div>
			<FlowBox state={box('checker')} title={<><Bot size={15} aria-hidden="true" /> Agent Checker</>} label={`Open the checks of ${planKey}`} onClick={onOpenChecks}><span>{checks}</span></FlowBox>
		</div>
	</section></div>;
}

// useFlowMotion follows what changed between two reads: the box an agent just left glows once, and a phase that just
// closed draws its check, slides into the done group and moves step 6. The first read moves nothing.
function useFlowMotion(phases: PlanPhase[], working?: FlowWorking) {
	const table = useRef<HTMLTableElement>(null);
	const [handedOff, setHandedOff] = useState<FlowWorking['box']>();
	const [closing, setClosing] = useState<Set<string>>(new Set());
	const [marking, setMarking] = useState(false);
	const lastBox = useRef(working?.box);
	useEffect(() => {
		const left = lastBox.current;
		lastBox.current = working?.box;
		if (!left || left === working?.box) return;
		setHandedOff(left);
		const timer = window.setTimeout(() => setHandedOff(undefined), handOffMs);
		return () => window.clearTimeout(timer);
	}, [working?.box]);
	const lastDone = useRef<Set<string> | undefined>(undefined);
	const closedNow = phases.filter((phase) => phase.status === 'done').map((phase) => phase.id);
	const doneKey = closedNow.join(' ');
	useEffect(() => {
		const before = lastDone.current;
		lastDone.current = new Set(closedNow);
		if (!before) return;
		const fresh = closedNow.filter((id) => !before.has(id));
		if (fresh.length === 0) return;
		setClosing(new Set(fresh));
		setMarking(true);
		const timer = window.setTimeout(() => { setClosing(new Set()); setMarking(false); }, markMs);
		return () => window.clearTimeout(timer);
		// The joined ids name the closed set.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [doneKey]);
	// A closed row slides from where it stood among the open phases to its place in the done group.
	const tops = useRef(new Map<string, number>());
	useLayoutEffect(() => {
		const rows = table.current?.querySelectorAll<HTMLTableRowElement>('tr[data-phase]') ?? [];
		const next = new Map<string, number>();
		rows.forEach((row) => {
			const id = row.dataset.phase!;
			const top = row.getBoundingClientRect().top;
			next.set(id, top);
			const was = tops.current.get(id);
			if (closing.has(id) && was !== undefined && was !== top && typeof row.animate === 'function' && !reducedMotion()) {
				row.animate([{ transform: `translateY(${was - top}px)` }, { transform: 'none' }], { duration: 450, easing: 'cubic-bezier(.2, .8, .2, 1)' });
			}
		});
		tops.current = next;
	});
	return { table, handedOff, closing, marking };
}

function boxClass(base: string, state?: string): string {
	return state ? `${base} ${state}` : base;
}

// AgentList names a box's agents, the first three and the rest on request. A name opens its agent when the view can.
function AgentList({ label, agents, onSelect }: { label: string; agents: FlowAgent[]; onSelect?: (id: string) => void }) {
	const [all, setAll] = useState(false);
	const shown = all ? agents : agents.slice(0, 3);
	return <ul aria-label={label}>
		{shown.map((agent) => <li key={agent.id} className={agent.live ? 'live' : ''}>{onSelect ? <button type="button" className="plan-flow-link" onClick={() => onSelect(agent.id)}>{agent.label}</button> : agent.label}</li>)}
		{agents.length > 3 && <li><button type="button" className="plan-flow-link plan-flow-more" onClick={() => setAll((value) => !value)}>{all ? 'Show fewer' : `and ${agents.length - 3} more`}</button></li>}
	</ul>;
}

// FlowBox is a box of the flow, a button when it opens something.
function FlowBox({ title, label, state, onClick, children }: { title: ReactNode; label: string; state?: string; onClick?: () => void; children: ReactNode }) {
	const body = <><strong>{title}</strong>{children}</>;
	return onClick ? <button type="button" className={boxClass('plan-flow-box plan-flow-box-action', state)} aria-label={label} onClick={onClick}>{body}</button> : <div className={boxClass('plan-flow-box', state)}>{body}</div>;
}

function PhaseRow({ phase, current, closing, open, onToggle }: { phase: PlanPhase; current: boolean; closing: boolean; open: boolean; onToggle: () => void }) {
	const openable = phase.items.length > 0;
	// The count drops in when an agent ticks a box; the first read shows it still.
	const lastDone = useRef(phase.done);
	const [ticks, setTicks] = useState(0);
	useEffect(() => {
		if (lastDone.current === phase.done) return;
		lastDone.current = phase.done;
		setTicks((value) => value + 1);
	}, [phase.done]);
	const progress = phase.total && phase.status !== 'done' ? phase.done / phase.total : 0;
	return <>
		<tr data-phase={phase.id} className={`plan-flow-phase status-${phase.status}${openable ? ' openable' : ''}${open ? ' opened' : ''}${current ? ' current' : ''}${closing ? ' closing' : ''}`} onClick={openable ? onToggle : undefined}>
			<td>{phase.wave ?? '—'}</td>
			<td>{openable
				? <button type="button" className="plan-flow-phase-toggle" aria-expanded={open} onClick={(event) => { event.stopPropagation(); onToggle(); }}><ChevronRight size={13} aria-hidden="true" /><span className="plan-flow-phase-id">{phase.id}</span> {phase.title}</button>
				: <><span className="plan-flow-phase-id">{phase.id}</span> {phase.title}</>}</td>
			<td>
				<span key={ticks} className={ticks ? 'plan-flow-count ticked' : 'plan-flow-count'}>{phase.total ? `${phase.done} of ${phase.total}` : '—'}</span>
				{progress > 0 && <i className="plan-flow-progress" aria-hidden="true"><i style={{ width: `${Math.round(progress * 100)}%` }} /></i>}
			</td>
			<td>{closing && <Check size={13} className="plan-flow-closed-check" aria-hidden="true" />}{statusLabels[phase.status]}</td>
		</tr>
		{open && <tr className="plan-flow-items"><td /><td colSpan={3}><ul aria-label={`Checkboxes of ${phase.id}`}>{phase.items.map((item, index) => <li key={index} className={item.done ? 'done' : ''}>{item.done ? <Check size={13} aria-label="Done" /> : <Circle size={13} aria-label="Open" />}<span>{inlineCode(item.text)}</span></li>)}</ul></td></tr>}
	</>;
}

function FlowStep({ className, label, moving }: { className: string; label: ReactNode; moving?: boolean }) {
	return <div className={`plan-flow-step ${className}${moving ? ' moving' : ''}`}><i aria-hidden="true" /><span>{label}</span></div>;
}

// inlineCode shows a checkbox's `code` spans as code, the way the plan renders them.
function inlineCode(text: string): ReactNode[] {
	return text.split(/(`[^`]+`)/).filter(Boolean).map((part, index) => part.startsWith('`') && part.endsWith('`') && part.length > 2 ? <code key={index}>{part.slice(1, -1)}</code> : part);
}
