import type { ItemStatus, VerificationJob } from '../../lib/types';
import type { HxStatus } from '../harness/vocabulary';
import { plural } from '../harness/vocabulary';
import type { PipelineModel, StepCard, StepGroup, StepKind } from '../harness/pipeline';
import type { PhasesState } from './usePhases';

const statusWords: Record<ItemStatus, string> = { unsorted: 'unsorted', draft: 'a draft', in_progress: 'in progress', review: 'in review', done: 'done' };
const verifyStatus: Record<VerificationJob['status'], HxStatus> = { queued: 'starting', running: 'working', passed: 'done', failed: 'failed' };
const active: HxStatus[] = ['starting', 'working', 'waiting'];

// itemPipeline turns what the board knows about a plan into the headless steps' shape, so an interactive agent's plan
// shows as an Agent Stream too: Plan from the implementation plan, Build from its ticks and a live agent, Check from the
// page's latest verify, and Done from plan.yaml.
export function itemPipeline({ phases, agent, verification, status }: {
	phases: PhasesState;
	/** The live agent's label, when one works on the plan now. */
	agent?: string;
	verification?: VerificationJob | null;
	status: ItemStatus;
}): PipelineModel {
	const read = phases.state === 'read' ? phases.phases : [];
	const checked = read.filter((phase) => phase.total > 0);
	const done = checked.reduce((sum, phase) => sum + phase.done, 0);
	const total = checked.reduce((sum, phase) => sum + phase.total, 0);
	const built = checked.length > 0 && checked.every((phase) => phase.status === 'done');

	const plan = card('plan', 'plan', 'Plan', 'The implementation plan splits the work into phases, each with checkboxes.',
		read.length ? 'done' : 'not_started',
		read.length ? [plural(read.length, 'phase')] : [phases.state === 'loading' ? 'reading the plan' : phases.state === 'error' ? phases.message : 'no implementation plan yet']);

	let buildStatus: HxStatus = 'not_started';
	if (built) buildStatus = 'done';
	else if (agent) buildStatus = 'working';
	else if (done > 0) buildStatus = 'idle';
	const build = card('build', 'build', 'Build', 'An interactive or terminal agent works through the phases and ticks each checkbox it finishes.',
		buildStatus,
		[...(agent && !built ? [agent] : []), ...(total ? [`${done} of ${total} checks`] : [])]);

	const check = card('check', 'code_check', 'Check', "The workspace's verify runs from Quality on this page.",
		verification ? verifyStatus[verification.status] : 'not_started',
		verification ? [`${verification.profile} verify`] : ['not run on this page'],
		verification?.status === 'running' ? verification.startedAt : undefined, 'tests');

	const finish = card('done', 'draft_pr', 'Done', 'A person marks the plan done in plan.yaml once its work is merged.',
		status === 'done' ? 'done' : status === 'review' ? 'waiting' : 'not_started',
		[`plan is ${statusWords[status]}`], undefined, 'person');

	const groups: StepGroup[] = [
		{ id: 'plan', label: 'Write the plan', cards: [plan] },
		{ id: 'build', label: 'Work the phases', cards: [build] },
		{ id: 'check', label: 'Verify', cards: [check] },
		{ id: 'done', label: 'Close', cards: [finish] },
	];
	const cards = groups.flatMap((group) => group.cards);
	const current = cards.find((step) => active.includes(step.status)) ?? cards.find((step) => step.status !== 'done');
	if (current) current.current = true;
	// Only a step at work draws its connector flowing, as a headless run does.
	return { groups, current, activeGroup: current && (current.status === 'working' || current.status === 'starting') ? groups.findIndex((group) => group.cards.includes(current)) : -1 };
}

function card(id: string, step: StepCard['step'], label: string, hint: string, status: HxStatus, meta: string[], since?: string, kind?: StepKind): StepCard {
	return { id, step, label, hint, status, meta, since, kind, current: false };
}
