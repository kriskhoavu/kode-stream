import { useEffect, useState } from 'react';
import type { HarnessAgentRole, HarnessRoleHealth, HarnessRoleId, HarnessRoleModel, HarnessSettings as Settings, HarnessStatus, HarnessWorkspaceSettings } from '../../lib/types';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import type { HarnessClient } from './harnessClient';
import { plainError } from './useHarness';
import { engineLabel, plural, roleLabels, roleOrder } from './vocabulary';
import { Override, Toggle, EngineSelect, ModelInput, ProfileSelect, profileStateLabels } from './settingsFields';
import { useToast } from '../../components/Toasts';
import { defaultRunsAtOnce, effectiveRoleModel, mostRunsAtOnce, ownSettings, withOwnSettings, withRoleSkill } from './settingsDraft';

// The Builder also fixes a failed test: the server gives the fixer the Builder's tool, profile, model and skill.
const policyRows: { role: HarnessAgentRole; name: string; does: string }[] = [
	{ role: 'planner', name: 'Planner', does: 'Writes the plan' },
	{ role: 'plan_reviewer', name: 'Checker', does: 'Checks the plan' },
	{ role: 'coder', name: 'Builder', does: 'Writes and fixes the code' },
	{ role: 'code_reviewer', name: 'Checker', does: 'Checks the code' }
];

const pauseConsequence: Record<HarnessRoleId, string> = {
	scout: 'Paused: no new tasks are found. The Task Queue keeps what it has.',
	sorter: 'Paused: the Task Queue keeps its current order.',
	planner: 'Paused: no new plans start. A plan already being written finishes.',
	coder: 'Paused: no new code is written. Work already running finishes.',
	reviewer: 'Paused: plans and code wait for their check.',
	qa: 'Paused: finished work waits before its tests run.'
};

export function HarnessSettings({ client, status, workspaceId, onPause, onResume, onSaved }: {
	client: HarnessClient;
	status?: HarnessStatus;
	workspaceId?: string;
	onPause: (role: HarnessRoleId) => Promise<void>;
	onResume: (role: HarnessRoleId) => Promise<void>;
	onSaved: () => void;
}) {
	const [saved, setSaved] = useState<Settings | undefined>();
	const [draft, setDraft] = useState<Settings | undefined>();
	const [error, setError] = useState('');
	const toast = useToast();
	const [saving, setSaving] = useState(false);
	const [confirmPause, setConfirmPause] = useState<HarnessRoleHealth | undefined>();

	const load = () => {
		setError('');
		client.settings().then((settings) => { setSaved(settings); setDraft(settings); }).catch((caught) => setError(plainError(caught, 'Headless settings could not be loaded.')));
	};
	useEffect(load, [client]);

	if (!draft || !saved) {
		return error
			? <section className="hx-card hx-state" role="alert"><p>{error}</p><button type="button" className="primary" onClick={load}>Try again</button></section>
			: <section className="hx-card hx-state" aria-busy="true">Loading Headless settings…</section>;
	}

	const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
	const update = (patch: Partial<Settings>) => setDraft({ ...draft, ...patch });
	const engines = status?.engines ?? [];
	const profiles = status?.profiles ?? [];
	const roles = new Map((status?.roles ?? []).map((role) => [role.role, role]));
	const own = ownSettings(draft, workspaceId);
	const updateOwn = (patch: Partial<HarnessWorkspaceSettings>) => update({ workspaces: withOwnSettings(draft, own, patch) });
	const roleModel = (role: HarnessAgentRole) => effectiveRoleModel(draft, own, role);
	const updateModel = (role: HarnessAgentRole, patch: Partial<HarnessRoleModel>) => {
		updateOwn({ models: { ...own.models, [role]: { ...roleModel(role), ...patch } } });
	};
	const updateSkill = (role: HarnessAgentRole, patch: Partial<{ skill: string; track: string }>) => updateOwn({ procedure: withRoleSkill(own.procedure, role, patch) });
	const save = async () => {
		setSaving(true);
		setError('');
		try {
			const next = await client.saveSettings(draft);
			setSaved(next);
			setDraft(next);
			toast({ tone: 'success', title: 'Headless settings saved.' });
			onSaved();
		} catch (caught) {
			setError(plainError(caught, 'The settings were not saved.'));
		} finally {
			setSaving(false);
		}
	};

	const togglePause = (role: HarnessRoleId, paused: boolean) => {
		const health = roles.get(role);
		if (!paused && health && health.working > 0) {
			setConfirmPause(health);
			return;
		}
		void (paused ? onResume(role) : onPause(role));
	};

	return (
		<div className="settings-page hx-settings">
			{!workspaceId && <>
			<section className="settings-section">
				<header><div><span className="settings-group-label">Headless</span><h2>Headless</h2><p>What runs on its own, and what waits for a person.</p></div></header>
				<div className="settings-toggle-list">
					<Toggle label="Turn Headless on" hint="When off, nothing is found, planned or built." checked={draft.enabled} onChange={(enabled) => update({ enabled })} />
					<Toggle label="Start tasks on their own" hint="When off, a person approves each task before the Planner starts." checked={draft.autoStart} onChange={(autoStart) => update({ autoStart })} />
					<Toggle label="Review before hand-off" hint="When on, a person tries each change in a session of their own once its tests pass, then hands it off or sends it back to Build or Plan. When off, the draft pull request opens at once." checked={draft.requireReview} onChange={(requireReview) => update({ requireReview })} />
					<Toggle label="Let an agent stop and ask you" hint="When on, an agent that cannot decide alone stops its round and waits for your answer. When off, it takes the best option itself, and its choices show at plan approval and at Review. A workspace or a task can say otherwise." checked={draft.askQuestions} onChange={(askQuestions) => update({ askQuestions })} />
				</div>
				<p className="hx-muted">Every workspace starts from these. A workspace's own choices, models, tests and role skills are on its page under Workspaces, in Harness. Where its tasks come from is in Integrations.</p>
			</section>

			{profiles.length > 0 && (
			<section className="settings-section">
				<header><div><span className="settings-group-label">Provider profiles</span><h2>How each tool reaches its model</h2><p>The providers file gives each profile its values. Settings show which fields it gives, never a value. A role names a profile, or runs on the one configured profile of its tool.</p></div></header>
				<div className="hx-table-card">
					<table className="hx-table hx-profiles">
						<thead><tr><th scope="col">Profile</th><th scope="col">Tool</th><th scope="col">Billing</th><th scope="col">State</th><th scope="col">Fields</th></tr></thead>
						<tbody>
							{profiles.map((profile) => (
								<tr key={profile.id} data-profile-state={profile.state}>
									<th scope="row"><b>{profile.id}</b><br /><small className="hx-muted">{profile.title}</small></th>
									<td>{engineLabel(profile.engine)}</td>
									<td>{profile.billing === 'billed' ? 'Billed' : 'Subscription estimate'}</td>
									<td title={profile.problem}>{profileStateLabels[profile.state]}</td>
									<td>{profile.fields.map((field) => `${field.name}${field.found ? '' : field.required ? ' (missing)' : ' (optional)'}`).join(', ')}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			</section>
			)}

			</>}

			{workspaceId && (
			<section className="settings-section">
				<header><div><span className="settings-group-label">Headless</span><h2>Headless in this workspace</h2><p>Each switch follows the defaults until you set it here.</p></div></header>
				<div className="settings-toggle-list">
					<Override label="Run Headless here" hint="Off: the Finder skips this workspace and none of its tasks start." value={own.enabled} fallback={draft.enabled} onChange={(enabled) => updateOwn({ enabled })} />
					<Override label="Start tasks on their own" hint="Off: a person approves each task before the Planner starts." value={own.autoStart} fallback={draft.autoStart} onChange={(autoStart) => updateOwn({ autoStart })} />
					<Override label="Review before hand-off" hint="On: a person tries each change once its tests pass, then hands it off or sends it back." value={own.requireReview} fallback={draft.requireReview} onChange={(requireReview) => updateOwn({ requireReview })} />
					<Override label="Let an agent stop and ask you" hint="Off: an agent takes the best option itself, and its choices show at plan approval and at Review." value={own.askQuestions} fallback={draft.askQuestions} onChange={(askQuestions) => updateOwn({ askQuestions })} />
					<label className="settings-toggle-row">
						<span><strong>Runs at once</strong><small>How many tasks run here together, 3 unless you set it. A run keeps its place while it waits for you. The agents of all workspaces share the limits of their roles, under Settings, and tests run one at a time.</small></span>
						<select className="hx-select" aria-label="Runs at once" value={own.maxConcurrentRuns ?? defaultRunsAtOnce} onChange={(event) => updateOwn({ maxConcurrentRuns: Number(event.target.value) })}>
							{Array.from({ length: mostRunsAtOnce }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
						</select>
					</label>
					<label className="settings-toggle-row">
						<span><strong>Test command</strong><small>Runs in the task's working copy after each build. Empty: the Test step runs nothing and succeeds.</small></span>
						<input className="hx-select" aria-label="Test command" placeholder="None" value={own.verificationCommands.join(' && ')} onChange={(event) => updateOwn({ verificationCommands: event.target.value.trim() ? [event.target.value] : [] })} />
					</label>
					<label className="settings-toggle-row">
						<span><strong>Paths the Builder may change</strong><small>Comma separated. Empty: any path that is not protected.</small></span>
						<input className="hx-select" aria-label="Scope" placeholder="Any path" value={own.scope.join(', ')} onChange={(event) => updateOwn({ scope: event.target.value.split(',').map((path) => path.trim()).filter(Boolean) })} />
					</label>
				</div>
			</section>
			)}

			{workspaceId && <section className="settings-section hx-settings-policy">
				<header><div><span className="settings-group-label">Roles</span><h2>Who does what here</h2><p>Each role runs a coding tool already on this machine. A role given a skill follows that skill of the repository, and the track of it when one is named. Without a skill it keeps the headless run's own instructions. These are this workspace's own: a new workspace starts from Kode Stream's defaults, and changing them here changes no other workspace. The Tester runs the project's own tests and uses no model.</p></div></header>
				<div className="hx-table-card">
					<table className="hx-table">
						<thead><tr><th scope="col">Role</th><th scope="col">Tool</th><th scope="col">Profile</th><th scope="col">Model</th><th scope="col">Most turns</th><th scope="col">Skill</th><th scope="col">Track</th></tr></thead>
						<tbody>
							{policyRows.map((row) => {
								const model = roleModel(row.role);
								return (
									<tr key={row.role}>
										<th scope="row"><b>{row.name}</b><br /><small className="hx-muted">{row.does}</small></th>
										<td><EngineSelect value={model.engine} engines={engines} label={`${row.name} tool for “${row.does}”`} onChange={(engine) => updateModel(row.role, { engine, profile: '' })} /></td>
										<td><ProfileSelect value={model.profile} engine={model.engine} profiles={profiles} label={`${row.name} profile for “${row.does}”`} onChange={(profile) => updateModel(row.role, { profile })} /></td>
										<td>
											{row.role === 'coder' ? (
												<div className="hx-model-pair">
													<ModelInput label="Easy" hint="Builds every plan the Planner rates easy: a few files, no change to how two parts talk to each other. It also fixes a failed test." value={model.model} onChange={(value) => updateModel(row.role, { model: value })} />
													<ModelInput label="Hard" hint="Builds every plan the Planner rates hard: it touches many files, changes how two parts talk to each other, or its check found must-fix items twice. Blank keeps hard work on the Easy model." value={model.highDifficultyModel} placeholder="Same as Easy" onChange={(value) => updateModel(row.role, { highDifficultyModel: value })} />
												</div>
											) : <ModelInput label={`${row.name} model for “${row.does}”`} hideLabel value={model.model} onChange={(value) => updateModel(row.role, { model: value })} />}
										</td>
										<td><input className="hx-number" type="number" min={1} max={200} aria-label={`Most turns for “${row.does}”`} value={model.maxTurns} onChange={(event) => updateModel(row.role, { maxTurns: Math.max(1, Number(event.target.value) || 1) })} /></td>
										<td><input className="hx-select hx-skill-input" aria-label={`Skill for “${row.does}”`} placeholder="Built-in" value={own.procedure[row.role]?.skill ?? ''} onChange={(event) => updateSkill(row.role, { skill: event.target.value.trim() })} /></td>
										<td><input className="hx-select hx-skill-input" aria-label={`Track for “${row.does}”`} placeholder="Whole skill" value={own.procedure[row.role]?.track ?? ''} onChange={(event) => updateSkill(row.role, { track: event.target.value })} /></td>
									</tr>
								);
							})}
							<tr><th scope="row"><b>Tester</b><br /><small className="hx-muted">Runs the tests twice</small></th><td colSpan={6} className="hx-muted">No model.</td></tr>
						</tbody>
					</table>
				</div>
				{engines.some((engine) => !engine.available || engine.limits?.length) && (
					<ul className="hx-engine-notes">
						{engines.filter((engine) => !engine.available || engine.limits?.length).map((engine) => (
							<li key={engine.id}><b>{engineLabel(engine.id)}</b>{engine.available ? '' : ' is not installed on this machine.'} {engine.limits?.join(' ')}</li>
						))}
					</ul>
				)}
			</section>}

			{!workspaceId && <section className="settings-section">
				<header><div><span className="settings-group-label">Roles</span><h2>Pause a role</h2><p>A paused role starts nothing new. Pausing takes effect at once.</p></div></header>
				<div className="settings-toggle-list hx-role-list">
					{roleOrder.map((role) => {
						const health = roles.get(role);
						const paused = Boolean(health?.paused ?? draft.paused[role]);
						return (
							<div className="settings-toggle-row hx-role-row" key={role}>
								<label className="hx-role-switch">
									<input type="checkbox" role="switch" checked={!paused} onChange={() => togglePause(role, paused)} />
									<span><strong>{roleLabels[role]}</strong><small>{paused ? `${pauseConsequence[role]}${health?.pausedBy ? ` Paused by ${health.pausedBy}.` : ''}` : health && health.working > 0 ? `${health.working} working now.` : 'Running.'}</small></span>
								</label>
								<label className="hx-slots">
									<span>At once</span>
									<input className="hx-number" type="number" min={0} max={8} value={draft.slots[role]} onChange={(event) => update({ slots: { ...draft.slots, [role]: Math.max(0, Number(event.target.value) || 0) } })} />
								</label>
							</div>
						);
					})}
				</div>
			</section>}

			<div className="settings-actions hx-settings-actions">
				<button type="button" className="primary" disabled={!dirty || saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</button>
				<button type="button" className="secondary" disabled={!dirty || saving} onClick={() => { setDraft(saved); setError(''); }}>Undo changes</button>
				{error && <p className="hx-banner" role="alert">{error} <button type="button" className="hx-link" onClick={load}>Reload</button></p>}
			</div>

			{confirmPause && (
				<ConfirmDialog
					title={`Pause the ${roleLabels[confirmPause.role]}?`}
					message={`${plural(confirmPause.working, 'task')} ${confirmPause.working === 1 ? 'is' : 'are'} with the ${roleLabels[confirmPause.role]} now. ${confirmPause.working === 1 ? 'It finishes' : 'They finish'}; nothing new starts until you turn it back on.`}
					confirmLabel="Pause"
					onCancel={() => setConfirmPause(undefined)}
					onConfirm={() => { const role = confirmPause.role; setConfirmPause(undefined); void onPause(role); }}
				/>
			)}
		</div>
	);
}
