import { useEffect } from 'react';
import { api } from '../../shared/api';
import type { ItemSummary } from '../../lib/types';
import { PipelineStepper } from '../harness/PipelineStepper';
import { pipelineModel } from '../harness/pipeline';
import type { HarnessController } from '../harness/useHarness';
import type { CardWork } from '../workstream/harnessJoin';
import type { ItemAgents } from '../workstream/useItemSessions';
import { providerLabel } from '../ai-session/providerDisplay';
import { FlowModeSwitch, PlanFlow, useFlowMode, usePhases } from './PlanFlow';
import type { FlowAgent } from './PlanFlow';
import { implementationPlanFile } from './planPhases';

// ItemFlowView is the item page's Flow tab: the plan drawn as its work moves, or, when Headless runs the plan, the
// run's pipeline. The person's choice holds for every plan.
export function ItemFlowView({ plan, agents, work, harness }: { plan: ItemSummary; agents?: ItemAgents; work?: CardWork; harness: HarnessController }) {
	const [chosen, setMode] = useFlowMode();
	const run = work?.run;
	const detail = run ? harness.state.details[run.id] : undefined;
	useEffect(() => { if (run) void harness.loadRun(run.id); }, [harness.loadRun, run?.id, run?.revision]); // eslint-disable-line react-hooks/exhaustive-deps
	const mode = run ? chosen : 'flow';
	const phases = usePhases(`${plan.id}:${plan.commit ?? ''}`, async (signal) => {
		const files = await api.files(plan.id, undefined, signal);
		const file = files.find((candidate) => candidate.path === implementationPlanFile);
		return file ? (await api.file(plan.id, file.id, undefined, signal)).content : undefined;
	});
	const flowAgents: FlowAgent[] = [
		...(run ? [{ id: run.id, label: `Headless · ${run.state === 'running' ? 'working' : run.state}`, live: run.state === 'running' }] : []),
		...(agents?.live ?? []).map((record) => ({ id: record.id, label: `Interactive · ${providerLabel(record.provider)}`, live: true })),
		...(agents?.transcripts ?? []).map((transcript) => ({ id: transcript.sessionId, label: `Terminal · ${transcript.topic || 'Claude Code'}`, live: false })),
		...(agents?.ended ?? []).map((record) => ({ id: record.id, label: `Interactive · ${providerLabel(record.provider)}`, live: false })),
	];
	return <section className="plan-flow-view" aria-label="Flow">
		<header>
			<p>{mode === 'flow' ? 'Each phase is done when every checkbox under it in implementation-plan.md is ticked.' : 'The steps of the latest headless run. Open Agents to see what a step made.'}</p>
			{run && <FlowModeSwitch mode={mode} onChange={setMode} />}
		</header>
		{mode === 'flow'
			? <PlanFlow planKey={plan.identifier} subtitle={['Plan', plan.scope, plan.status.replaceAll('_', ' ')].filter(Boolean).join(' · ')} source={plan.identifier ? `Ticket ${plan.identifier}` : undefined} phases={phases} agents={flowAgents} checks={run ? 'Code check and test' : 'Tester and reviewer'} />
			: detail
				? <div className="hx"><PipelineStepper model={pipelineModel(detail)} label={`Steps of ${plan.identifier}`} legend={false} hint="" /></div>
				: <p className="plan-flow-note">Reading the run…</p>}
	</section>;
}
