import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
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

export type PhasesState = { state: 'loading' } | { state: 'missing' } | { state: 'error'; message: string } | { state: 'read'; phases: PlanPhase[] };

// usePhases reads the plan's implementation plan once per source key. `load` returns undefined when the plan has none.
export function usePhases(key: string | undefined, load: (signal: AbortSignal) => Promise<string | undefined>): PhasesState {
	const [state, setState] = useState<PhasesState>({ state: 'loading' });
	useEffect(() => {
		if (!key) { setState({ state: 'missing' }); return; }
		const controller = new AbortController();
		setState({ state: 'loading' });
		load(controller.signal)
			.then((markdown) => { if (!controller.signal.aborted) setState(markdown === undefined ? { state: 'missing' } : { state: 'read', phases: readPhases(markdown) }); })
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

// PlanFlow draws a plan as its work moves: the plan, its phases from the implementation plan, and the agents and
// checks that work through them. Open phases are outlined in the accent colour, the way the numbered steps are.
export function PlanFlow({ planKey, subtitle, source, phases, agents, checks }: {
	planKey: string;
	subtitle: string;
	/** Where the work comes from, such as the ticket. */
	source?: string;
	phases: PhasesState;
	agents: FlowAgent[];
	checks: string;
}) {
	const read = phases.state === 'read' ? phases.phases : [];
	const closed = read.filter((phase) => phase.status === 'done');
	const open = read.filter((phase) => phase.status !== 'done');
	const shown = agents.slice(0, 3);
	return <div className="plan-flow-frame"><section className="plan-flow" aria-label={`Flow of ${planKey}`}>
		<div className="plan-flow-top">
			{source && <span className="plan-flow-source">{source}<i aria-hidden="true" /></span>}
			<div className="plan-flow-box"><strong>{planKey}</strong><span>{subtitle}</span></div>
		</div>
		<FlowStep className="plan-flow-down" label="1. Write the plan" />
		<div className="plan-flow-middle">
			<div className="plan-flow-rail" aria-hidden="true"><span>2. Hand to an agent</span></div>
			<div className="plan-flow-panel">
				<header><strong>Phases</strong><span>implementation-plan.md</span></header>
				{phases.state === 'loading' && <p className="plan-flow-note">Reading the plan…</p>}
				{phases.state === 'missing' && <p className="plan-flow-note">This plan has no implementation-plan.md, so it has no phases to show.</p>}
				{phases.state === 'error' && <p className="plan-flow-note" role="alert">{phases.message}</p>}
				{phases.state === 'read' && read.length === 0 && <p className="plan-flow-note">implementation-plan.md names no phases.</p>}
				{read.length > 0 && <table className="plan-flow-phases">
					<thead><tr><th scope="col">Wave</th><th scope="col">Phase</th><th scope="col">Checks</th><th scope="col">Status</th></tr></thead>
					<tbody className="plan-flow-closed">{closed.map((phase) => <PhaseRow key={phase.id} phase={phase} />)}</tbody>
					{open.length > 0 && <tbody className="plan-flow-open" aria-label="Open phases">{open.map((phase) => <PhaseRow key={phase.id} phase={phase} />)}</tbody>}
				</table>}
			</div>
		</div>
		<div className="plan-flow-links">
			<FlowStep className="plan-flow-down" label="3. Read open phases" />
			<FlowStep className="plan-flow-up" label="6. Mark done" />
		</div>
		<div className="plan-flow-loop">
			<div className="plan-flow-box">
				<strong>Agent</strong>
				{shown.length === 0
					? <span>No agent yet</span>
					: <ul aria-label="Agents on this plan">{shown.map((agent) => <li key={agent.id} className={agent.live ? 'live' : ''}>{agent.label}</li>)}{agents.length > shown.length && <li>{`and ${agents.length - shown.length} more`}</li>}</ul>}
			</div>
			<div className="plan-flow-across" aria-hidden="true">
				<span className="plan-flow-right">4. Verify</span>
				<span className="plan-flow-left">5. Report back</span>
			</div>
			<div className="plan-flow-box"><strong>Checks</strong><span>{checks}</span></div>
		</div>
	</section></div>;
}

function PhaseRow({ phase }: { phase: PlanPhase }) {
	return <tr className={`plan-flow-phase status-${phase.status}`}>
		<td>{phase.wave ?? '—'}</td>
		<td><span className="plan-flow-phase-id">{phase.id}</span> {phase.title}</td>
		<td>{phase.total ? `${phase.done} of ${phase.total}` : '—'}</td>
		<td>{statusLabels[phase.status]}</td>
	</tr>;
}

function FlowStep({ className, label }: { className: string; label: ReactNode }) {
	return <div className={`plan-flow-step ${className}`}><i aria-hidden="true" /><span>{label}</span></div>;
}
