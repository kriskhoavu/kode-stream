import { useEffect, useState } from 'react';
import type { HarnessAgentRole, HarnessSettings, HarnessTask, ItemSummary, WorkspaceConfig } from '../../lib/types';
import { useModalDialog } from '../../components/overlay';
import type { HarnessController } from '../harness/useHarness';
import { plainError } from '../harness/useHarness';
import { agentRoleLabels, workerLabel } from '../harness/vocabulary';
import { ModalLayer } from '../../components/ModalLayer';
import { Bot, Clock3, GitBranch, Play, UserCheck } from 'lucide-react';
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
// `task` starts one that is already in the Task Queue.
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
	const asks = askQuestions ?? queued?.askQuestions ?? settings?.askQuestions ?? true;
	const submit = async () => {
		setBusy(true);
		setError('');
		try {
			if (queued) {
				if (settings && asks !== (queued.askQuestions ?? settings.askQuestions)) await harness.setQuestions(queued, asks);
				await harness.start(queued);
				onStarted(queued);
				return;
			}
			if (!item) return;
			const task = await harness.createTask({ workspaceId: item.workspaceId, key, title: item.title, body: item.description ?? '', startNow });
			if (settings && asks !== settings.askQuestions) await harness.setQuestions(task, asks);
			onStarted(task);
		} catch (caught) {
			setError(plainError(caught, queued ? 'Headless could not start this task.' : 'Headless could not take this card.'));
			setBusy(false);
		}
	};
	const baseline = workspace?.baselineBranch || 'the baseline';
	const personStep = (step: 'plan' | 'handoff') => step === 'plan'
		? { title: 'You approve the plan', note: 'Always, before any code is written.' }
		: settings?.requireReview === false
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
									const policy = settings?.modelPolicy[step.role];
									return (
										<li key={index} className="rwh-step">
											<span className="rwh-dot" aria-hidden="true" />
											<span className="rwh-step-text">
												<strong>{step.does}</strong>
												<small><span className="rwh-role">{agentRoleLabels[step.role]}</span>{settings ? <> · {workerLabel(policy?.engine, policy?.model)}{step.role === 'coder' && policy?.hardModel ? <>, {workerLabel(policy.engine, policy.hardModel)} when the plan is hard</> : null}</> : ' · Loading…'}</small>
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
								<small>From <code>{baseline}</code>. Headless never pushes to it.</small>
							</section>
							<label className="rwh-card rwh-switch">
								<span className="rwh-switch-text"><strong>Questions</strong><small>The agents may stop and ask me when they cannot decide alone</small></span>
								<input type="checkbox" role="switch" checked={asks} onChange={(event) => setAskQuestions(event.target.checked)} />
							</label>
							{!queued && <fieldset className="rwh-when">
								<legend className="rwh-label">When</legend>
								<label className={startNow ? 'rwh-choice on' : 'rwh-choice'}>
									<input type="radio" name="run-when" checked={startNow} onChange={() => setStartNow(true)} />
									<Play size={15} aria-hidden="true" />
									<span><strong>Start now</strong><small>The next free Planner takes it</small></span>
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
						<small className="hx-muted">Models and approvals are set for every task in Settings, Headless.</small>
						<span className="rwh-actions">
							<button className="ghost" type="button" onClick={onClose}>Cancel</button>
							<button className="primary" type="submit" disabled={busy || !key}><Bot size={15} aria-hidden="true" /> {busy ? (queued ? 'Starting…' : 'Handing over…') : queued || startNow ? 'Run headless' : 'Add to the Task Queue'}</button>
						</span>
					</footer>
				</form>
			</section>
		</div></ModalLayer>
	);
}
