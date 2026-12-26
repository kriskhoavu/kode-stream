import { useEffect, useState } from 'react';
import type { HarnessAgentRole, HarnessSettings, HarnessTask, ItemSummary, WorkspaceConfig } from '../../lib/types';
import { useModalDialog } from '../../components/overlay';
import type { HarnessController } from '../harness/useHarness';
import { plainError } from '../harness/useHarness';
import { agentRoleLabels, workerLabel } from '../harness/vocabulary';
import { effectiveRoleModel, ownSettings } from '../harness/settingsDraft';
import { workspaceSetting } from '../harness/workspaceSetting';
import { ModalLayer } from '../../components/ModalLayer';
import { useCapability } from '../../app/runtimeCapabilities';
import { PlanProblem, planOnCheckout, useReadyPlan } from './useReadyPlan';
import { Bot, Clock3, FileCheck2, GitBranch, Play, UserCheck } from 'lucide-react';
import './runWithHarness.css';

// The run's steps in order: an agent's step names its role and model, a person's step what they decide.
type Step = { role: HarnessAgentRole; does: string } | { person: 'plan' | 'handoff' };
const steps: Step[] = [
	{ role: 'planner', does: 'Writes the plan' },
	{ role: 'plan_reviewer', does: 'Checks the plan' },
	{ person: 'plan' },
	{ role: 'coder', does: 'Writes the code' },
	{ role: 'code_reviewer', does: 'Checks the code' },
	{ person: 'handoff' }
];

// Matches the backend's branch name: `harness/<key>-<six of the run id>`.
export function harnessBranchFor(key: string): string {
	let slug = key.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
	if (slug.length > 40) slug = slug.slice(0, 40);
	return `harness/${slug || 'task'}-…`;
}

// RunWithHarnessDialog says how a headless run goes before one starts. It hands a card over as a new task, or with
// `task` starts one that is already in the Task Queue. A key with a plan on the checkout starts from that plan: the
// dialog commits the plan's folder first, when a file of it is not committed.
export function RunWithHarnessDialog({ item, task: queued, workspace, harness, onClose, onStarted }: ({ item: ItemSummary; task?: HarnessTask } | { item?: undefined; task: HarnessTask }) & {
	workspace?: WorkspaceConfig;
	harness: HarnessController;
	onClose: () => void;
	onStarted: (task: HarnessTask) => void;
}) {
	const dialog = useModalDialog(onClose);
	const [settings, setSettings] = useState<HarnessSettings | undefined>();
	const [askQuestions, setAskQuestions] = useState<boolean | undefined>();
	const [startNow, setStartNow] = useState(true);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');
	useEffect(() => {
		const controller = new AbortController();
		harness.client.settings(controller.signal)
			.then((loaded) => { if (!controller.signal.aborted) setSettings(loaded); })
			.catch(() => undefined);
		return () => controller.abort();
	}, [harness.client]);
	const key = (queued ? queued.source.key : item?.identifier ?? '').trim();
	const title = queued?.title ?? item?.title ?? '';
	const gitAllowed = useCapability('git');
	const planPath = planOnCheckout(item, key);
	const ready = useReadyPlan(item?.workspaceId ?? '', gitAllowed ? planPath : undefined);
	const [planMessage, setPlanMessage] = useState<string | undefined>();
	const message = planMessage ?? `${key}: Plan ${title}`;
	const uncommitted = ready.plan?.changes ?? [];
	const conflicted = uncommitted.some((change) => change.conflict);
	// Without a plan on the checkout, a queued task still starts from the plan it holds.
	const startsFrom = planPath ? ready.plan : queued?.plan;
	const adopts = Boolean(planPath || queued?.plan);
	const planBlocks = Boolean(planPath) && (!ready.plan || conflicted || (uncommitted.length > 0 && !message.trim()));
	// As the server decides it when the run starts: the task's own choice, then the workspace's, then the one for every task.
	const workspaceId = queued?.workspaceId ?? item?.workspaceId;
	const asks = askQuestions ?? queued?.askQuestions ?? workspaceSetting(settings, workspaceId, 'askQuestions') ?? true;
	const submit = async () => {
		setBusy(true);
		setError('');
		try {
			const plan = planPath ? await ready.commitPlan(message.trim()) : undefined;
			// Questions goes with the start, and only when the person touched it. So a start is one call: it takes all or nothing.
			if (queued) {
				await harness.startWith(queued, { plan, askQuestions });
				onStarted(queued);
				return;
			}
			if (!item) return;
			onStarted(await harness.createTask({ workspaceId: item.workspaceId, key, title: item.title, body: item.description ?? '', startNow, plan, askQuestions }));
		} catch (caught) {
			setError(caught instanceof PlanProblem ? caught.message : plainError(caught, queued ? 'Headless could not start this task.' : 'Headless could not take this card.'));
			setBusy(false);
		}
	};
	const baseline = workspace?.baselineBranch || 'the baseline';
	const personStep = (step: 'plan' | 'handoff') => step === 'plan'
		? { title: 'You approve the plan', note: adopts ? 'Only if the check sends the plan back.' : 'Always, before any code is written.' }
		: workspaceSetting(settings, workspaceId, 'requireReview') === false
			? { title: 'The draft pull request opens', note: 'Without asking, once the code passes its check.' }
			: { title: 'You try it, then hand it off', note: 'In a session of your own. You can send it back.' };
	return (
		<ModalLayer><div className="confirm-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
			<section ref={dialog.ref} className="confirm-dialog hx-dialog run-with-harness" role="dialog" aria-modal="true" aria-labelledby={dialog.titleId}>
				<header className="rwh-header">
					<div className="rwh-heading">
						<span className="rwh-eyebrow"><Bot size={14} aria-hidden="true" /> Headless agent</span>
						<h2 id={dialog.titleId}>Run {key} headless</h2>
						<p className="rwh-subtitle" title={title}>{title}</p>
					</div>
					<button className="icon-button" type="button" aria-label="Close dialog" onClick={onClose}>×</button>
				</header>
				<form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
					<div className="rwh-body">
						<section className="rwh-steps" aria-label="How the run goes">
							<h3 className="rwh-label">How it runs</h3>
							<ol>
								{steps.map((step, index) => {
									if ('person' in step) {
										const { title, note } = personStep(step.person);
										return <li key={index} className="rwh-step rwh-step-person"><span className="rwh-dot" aria-hidden="true"><UserCheck size={13} /></span><span className="rwh-step-text"><strong>{title}</strong><small>{note}</small></span></li>;
									}
									if (step.role === 'planner' && adopts) {
										return <li key={index} className="rwh-step rwh-step-skipped"><span className="rwh-dot" aria-hidden="true" /><span className="rwh-step-text"><strong>{step.does}</strong><small>Skipped · the plan is ready</small></span></li>;
									}
									const policy = settings && effectiveRoleModel(settings, ownSettings(settings, workspaceId), step.role);
									return (
										<li key={index} className="rwh-step">
											<span className="rwh-dot" aria-hidden="true" />
											<span className="rwh-step-text">
												<strong>{step.does}</strong>
												<small><span className="rwh-role">{agentRoleLabels[step.role]}</span>{settings ? <> · {workerLabel(policy?.engine, policy?.model)}{step.role === 'coder' && policy?.highDifficultyModel ? <>, {workerLabel(policy.engine, policy.highDifficultyModel)} when the plan is hard</> : null}</> : ' · Loading…'}</small>
											</span>
										</li>
									);
								})}
							</ol>
						</section>
						<div className="rwh-options">
							<section className="rwh-card" aria-label="Branch">
								<h3 className="rwh-label">Branch</h3>
								<p className="rwh-branch"><GitBranch size={14} aria-hidden="true" /><code>{harnessBranchFor(key)}</code></p>
								{!adopts
									? <small>From <code>{baseline}</code>. Headless never pushes to it.</small>
									: startsFrom
										? <small>From <code>{startsFrom.branch || 'a detached checkout'}</code> at <code>{startsFrom.commit.slice(0, 7)}</code>{uncommitted.length > 0 && ', after Start commits the plan'}. Headless never pushes to it.</small>
										: <small>From the commit that holds the plan.</small>}
							</section>
							{adopts && <section className="rwh-card" aria-label="Plan">
								<h3 className="rwh-label">Plan</h3>
								<p className="rwh-branch"><FileCheck2 size={14} aria-hidden="true" /><code>{planPath ?? queued?.plan?.path}</code></p>
								{planPath && !gitAllowed && <small>Git is off on this server, so Headless cannot start from this plan here. Commit <code>{planPath}</code> on your own machine.</small>}
								{planPath && gitAllowed && !ready.plan && !ready.problem && <small>Reading the plan from Git…</small>}
								{ready.problem && <small role="alert">{ready.problem}</small>}
								{uncommitted.length > 0 && <>
									<small>{conflicted ? 'A file of the plan has a conflict. Resolve it first.' : `Not committed yet. ${startNow || queued ? 'Start' : 'Queueing'} commits this folder alone:`}</small>
									<ul className="rwh-files" aria-label="Plan files not committed">
										{uncommitted.map((change) => <li key={`${change.status}-${change.path}`}><span>{change.status}</span><code title={change.path}>{planPath && change.path.startsWith(`${planPath}/`) ? change.path.slice(planPath.length + 1) : change.path}</code></li>)}
									</ul>
									<label className="rwh-message"><span>Commit message</span><input type="text" value={message} maxLength={200} onChange={(event) => setPlanMessage(event.target.value)} /></label>
								</>}
							</section>}
							<label className="rwh-card rwh-switch">
								<span className="rwh-switch-text"><strong>Questions</strong><small>The agents may stop and ask me when they cannot decide alone</small></span>
								<input type="checkbox" role="switch" checked={asks} onChange={(event) => setAskQuestions(event.target.checked)} />
							</label>
							{!queued && <fieldset className="rwh-when">
								<legend className="rwh-label">When</legend>
								<label className={startNow ? 'rwh-choice on' : 'rwh-choice'}>
									<input type="radio" name="run-when" checked={startNow} onChange={() => setStartNow(true)} />
									<Play size={15} aria-hidden="true" />
									<span><strong>Start now</strong><small>The next free {agentRoleLabels[adopts ? 'plan_reviewer' : 'planner']} takes it</small></span>
								</label>
								<label className={!startNow ? 'rwh-choice on' : 'rwh-choice'}>
									<input type="radio" name="run-when" checked={!startNow} onChange={() => setStartNow(false)} />
									<Clock3 size={15} aria-hidden="true" />
									<span><strong>Queue it</strong><small>The Sorter gives it a place in the Task Queue</small></span>
								</label>
							</fieldset>}
						</div>
					</div>
					{error && <p className="hx-field-error" role="alert">{error}</p>}
					<footer className="rwh-footer">
						<small className="hx-muted">Models and approvals come from Settings, Headless.</small>
						<span className="rwh-actions">
							<button className="ghost" type="button" onClick={onClose}>Cancel</button>
							<button className="primary" type="submit" disabled={busy || !key || planBlocks}><Bot size={15} aria-hidden="true" /> {busy ? (queued ? 'Starting…' : 'Handing over…') : queued || startNow ? 'Run headless' : 'Add to the Task Queue'}</button>
						</span>
					</footer>
				</form>
			</section>
		</div></ModalLayer>
	);
}
