import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Bot, Check, ChevronRight, Circle } from 'lucide-react';
import { api } from '../../shared/api';
import { readPreference, writePreference } from '../../shared/preferences/store';
import type { PhaseStatus, PlanPhase } from './planPhases';
import { implementationPlanFile, readPhases } from './planPhases';
import './planFlow.css';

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
// why it cannot be read.
export function usePhases(key: string | undefined, load: (signal: AbortSignal) => Promise<string | { missing: string } | undefined>): PhasesState {
	const [state, setState] = useState<PhasesState>({ state: 'loading' });
	useEffect(() => {
		if (!key) { setState({ state: 'missing' }); return; }
		const controller = new AbortController();
		setState({ state: 'loading' });
		load(controller.signal)
			.then((markdown) => { if (!controller.signal.aborted) setState(markdown === undefined ? { state: 'missing' } : typeof markdown === 'string' ? { state: 'read', phases: readPhases(markdown) } : { state: 'missing', message: markdown.missing }); })
			.catch((caught) => { if (!controller.signal.aborted) setState({ state: 'error', message: caught instanceof Error ? caught.message : 'The plan could not be read.' }); });
		return () => controller.abort();
		// `load` is rebuilt on every render. The key names what it reads.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [key]);
	return state;
}

// useItemPhases reads the phases of a plan item's implementation-plan.md at its commit.
export function useItemPhases(itemId: string | undefined, commit?: string): PhasesState {
	return usePhases(itemId && `${itemId}:${commit ?? ''}`, async (signal) => {
		const files = await api.files(itemId!, undefined, signal);
		const file = files.find((candidate) => candidate.path === implementationPlanFile);
		return file ? (await api.file(itemId!, file.id, undefined, signal)).content : undefined;
	});
}

// useFlowMode remembers the person's choice between Pipeline and Flow on every headless run. Pipeline comes first.
export function useFlowMode(): [FlowMode, (mode: FlowMode) => void] {
	const [mode, setMode] = useState<FlowMode>(() => readPreference<FlowMode>(modeKey, (value) => value === 'pipeline' ? 'pipeline' : value === 'flow' ? 'flow' : undefined, 'pipeline'));
	return [mode, (next) => { setMode(next); writePreference(modeKey, next); }];
}

// FlowModeSwitch is the headless run's choice between its steps and its plan's flow.
export function FlowModeSwitch({ mode, onChange }: { mode: FlowMode; onChange: (mode: FlowMode) => void }) {
	return <div className="segmented-control segmented-control-compact plan-flow-switch" role="tablist" aria-label="Plan view">
		<button type="button" role="tab" className={mode === 'pipeline' ? 'active' : ''} aria-selected={mode === 'pipeline'} onClick={() => onChange('pipeline')}>Pipeline</button>
		<button type="button" role="tab" className={mode === 'flow' ? 'active' : ''} aria-selected={mode === 'flow'} onClick={() => onChange('flow')}>Flow</button>
	</div>;
}

// PlanFlow draws a plan as its work moves: the planner that wrote it, its phases from the implementation plan, and the
// agents and checks that work through them. Open phases are outlined in the accent colour, the way the numbered steps
// are. A phase opens to its checkboxes, and each box opens what it names when the view can show it.
export function PlanFlow({ planKey, subtitle, phases, agents, checks, planners, checkers, onOpenPlan, onSelectAgent, onOpenChecks }: {
	planKey: string;
	subtitle: string;
	phases: PhasesState;
	agents: FlowAgent[];
	checks: string;
	/** The planner's own rounds, when the view knows them. */
	planners?: FlowAgent[];
	/** The checker's own rounds, when the view knows them. */
	checkers?: FlowAgent[];
	/** Opens the plan the planner wrote. */
	onOpenPlan?: () => void;
	onSelectAgent?: (id: string) => void;
	onOpenChecks?: () => void;
}) {
	const [opened, setOpened] = useState<string>();
	const read = phases.state === 'read' ? phases.phases : [];
	const closed = read.filter((phase) => phase.status === 'done');
	const open = read.filter((phase) => phase.status !== 'done');
	const row = (phase: PlanPhase) => <PhaseRow key={phase.id} phase={phase} open={opened === phase.id} onToggle={() => setOpened((current) => current === phase.id ? undefined : phase.id)} />;
	// The planner and its phases fill the left; the agents that work through the phases stand beside them, so a long plan
	// grows down without pushing the agents out of sight.
	return <div className="plan-flow-frame"><section className="plan-flow" aria-label={`Flow of ${planKey}`}>
		<div className="plan-flow-top">
			<FlowBox title={<><Bot size={15} aria-hidden="true" /> Agent Planner</>} label={`Open the plan of ${planKey}`} onClick={planners?.length ? undefined : onOpenPlan}>
				<span>{`${planKey} · ${subtitle}`}</span>
				{planners && planners.length > 0 && <AgentList label="Planner rounds" agents={planners} onSelect={onSelectAgent} />}
			</FlowBox>
		</div>
		<FlowStep className="plan-flow-down plan-flow-write" label="1. Write the plan" />
		<div className="plan-flow-panel">
			<header><strong>Phases</strong><span>implementation-plan.md</span></header>
			{phases.state === 'loading' && <p className="plan-flow-note">Reading the plan…</p>}
			{phases.state === 'missing' && <p className="plan-flow-note">{phases.message ?? 'This plan has no implementation-plan.md, so it has no phases to show.'}</p>}
			{phases.state === 'error' && <p className="plan-flow-note" role="alert">{phases.message}</p>}
			{phases.state === 'read' && read.length === 0 && <p className="plan-flow-note">implementation-plan.md names no phases.</p>}
			{read.length > 0 && <table className="plan-flow-phases">
				<thead><tr><th scope="col">Wave</th><th scope="col">Phase</th><th scope="col">Checks</th><th scope="col">Status</th></tr></thead>
				<tbody className="plan-flow-closed">{closed.map(row)}</tbody>
				{open.length > 0 && <tbody className="plan-flow-open" aria-label="Open phases">{open.map(row)}</tbody>}
			</table>}
		</div>
		<div className="plan-flow-side">
			<div className="plan-flow-stacked" aria-hidden="true">
				<FlowStep className="plan-flow-down" label="3. Read open phases" />
				<FlowStep className="plan-flow-up" label="6. Mark done" />
			</div>
			<div className="plan-flow-across" aria-hidden="true">
				<span className="plan-flow-right">3. Read open phases</span>
				<span className="plan-flow-left">6. Mark done</span>
			</div>
			<div className="plan-flow-box">
				<strong><Bot size={15} aria-hidden="true" /> Agent Implementer</strong>
				{agents.length === 0 ? <span>No agent yet</span> : <AgentList label="Agents on this plan" agents={agents} onSelect={onSelectAgent} />}
			</div>
			<div className="plan-flow-checks">
				<FlowStep className="plan-flow-down" label="4. Verify" />
				<FlowStep className="plan-flow-up" label="5. Report back" />
			</div>
			<FlowBox title={<><Bot size={15} aria-hidden="true" /> Agent Checker</>} label={`Open the checks of ${planKey}`} onClick={checkers?.length ? undefined : onOpenChecks}>
				<span>{checks}</span>
				{checkers && checkers.length > 0 && <AgentList label="Checker rounds" agents={checkers} onSelect={onSelectAgent} />}
			</FlowBox>
		</div>
	</section></div>;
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
function FlowBox({ title, label, onClick, children }: { title: ReactNode; label: string; onClick?: () => void; children: ReactNode }) {
	const body = <><strong>{title}</strong>{children}</>;
	return onClick ? <button type="button" className="plan-flow-box plan-flow-box-action" aria-label={label} onClick={onClick}>{body}</button> : <div className="plan-flow-box">{body}</div>;
}

function PhaseRow({ phase, open, onToggle }: { phase: PlanPhase; open: boolean; onToggle: () => void }) {
	const openable = phase.items.length > 0;
	return <>
		<tr className={`plan-flow-phase status-${phase.status}${openable ? ' openable' : ''}${open ? ' opened' : ''}`} onClick={openable ? onToggle : undefined}>
			<td>{phase.wave ?? '—'}</td>
			<td>{openable
				? <button type="button" className="plan-flow-phase-toggle" aria-expanded={open} onClick={(event) => { event.stopPropagation(); onToggle(); }}><ChevronRight size={13} aria-hidden="true" /><span className="plan-flow-phase-id">{phase.id}</span> {phase.title}</button>
				: <><span className="plan-flow-phase-id">{phase.id}</span> {phase.title}</>}</td>
			<td>{phase.total ? `${phase.done} of ${phase.total}` : '—'}</td>
			<td>{statusLabels[phase.status]}</td>
		</tr>
		{open && <tr className="plan-flow-items"><td /><td colSpan={3}><ul aria-label={`Checkboxes of ${phase.id}`}>{phase.items.map((item, index) => <li key={index} className={item.done ? 'done' : ''}>{item.done ? <Check size={13} aria-label="Done" /> : <Circle size={13} aria-label="Open" />}<span>{inlineCode(item.text)}</span></li>)}</ul></td></tr>}
	</>;
}

function FlowStep({ className, label }: { className: string; label: ReactNode }) {
	return <div className={`plan-flow-step ${className}`}><i aria-hidden="true" /><span>{label}</span></div>;
}

// inlineCode shows a checkbox's `code` spans as code, the way the plan renders them.
function inlineCode(text: string): ReactNode[] {
	return text.split(/(`[^`]+`)/).filter(Boolean).map((part, index) => part.startsWith('`') && part.endsWith('`') && part.length > 2 ? <code key={index}>{part.slice(1, -1)}</code> : part);
}
