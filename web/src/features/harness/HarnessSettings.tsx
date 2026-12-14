import { useEffect, useState } from 'react';
import type { HarnessAgentRole, HarnessRoleHealth, HarnessRoleId, HarnessRoleModel, HarnessSettings as Settings, HarnessSourceKind, HarnessSourceSettings, HarnessStatus, HarnessWorkspaceSettings } from '../../lib/types';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import type { HarnessClient, HarnessWorkspaceOption } from './harnessClient';
import { plainError } from './useHarness';
import { useNow } from './useNow';
import { engineLabel, plural, roleLabels, roleOrder, sourceLabels } from './vocabulary';
import { Override, Toggle, EngineSelect, ModelInput, ProfileSelect, profileStateLabels } from './settingsFields';
import { SourceRow, defaultSourceQuery, nextFolderName } from './settingsSources';
import { useToast } from '../../components/Toasts';
import { effectiveRoleModel, ownSettings, withOwnSettings, withRoleSkill } from './settingsDraft';

// Bitbucket Server has no issue tracker, so its work comes in through Jira.
const addableKinds: HarnessSourceKind[] = ['jira', 'github', 'local'];

const policyRows: { role: HarnessAgentRole; name: string; does: string }[] = [
	{ role: 'planner', name: 'Planner', does: 'Writes the plan' },
	{ role: 'plan_reviewer', name: 'Checker', does: 'Checks the plan' },
	{ role: 'coder', name: 'Builder', does: 'Writes the code' },
	{ role: 'code_reviewer', name: 'Checker', does: 'Checks the code' },
	{ role: 'qa_fixer', name: 'Builder', does: 'Fixes a failed test' }
];

const pauseConsequence: Record<HarnessRoleId, string> = {
	scout: 'Paused: no new tasks are found. The Task Queue keeps what it has.',
	sorter: 'Paused: the Task Queue keeps its current order.',
	planner: 'Paused: no new plans start. A plan already being written finishes.',
	coder: 'Paused: no new code is written. Work already running finishes.',
	reviewer: 'Paused: plans and code wait for their check.',
	qa: 'Paused: finished work waits before its tests run.'
};

export type HarnessSettingsView = 'choices' | 'models';

export function HarnessSettings({ client, status, workspaceId, part = 'workspace', view, onPause, onResume, onSaved }: {
	client: HarnessClient;
	status?: HarnessStatus;
	workspaceId?: string;
	part?: 'workspace' | 'sources';
	view?: HarnessSettingsView;
	onPause: (role: HarnessRoleId) => Promise<void>;
	onResume: (role: HarnessRoleId) => Promise<void>;
	onSaved: () => void;
}) {
	const [saved, setSaved] = useState<Settings | undefined>();
	const [draft, setDraft] = useState<Settings | undefined>();
	const [error, setError] = useState('');
	const [notice, setNotice] = useState('');
	const toast = useToast();
	const [saving, setSaving] = useState(false);
	const [confirmPause, setConfirmPause] = useState<HarnessRoleHealth | undefined>();
	const [confirmClear, setConfirmClear] = useState<string | undefined>();
	const [clearing, setClearing] = useState(false);
	const [workspaces, setWorkspaces] = useState<HarnessWorkspaceOption[]>([]);
	const [addKind, setAddKind] = useState<HarnessSourceKind>('jira');
	const [addWorkspace, setAddWorkspace] = useState('');
	const now = useNow(60_000);

	const load = () => {
		setError('');
		client.settings().then((settings) => { setSaved(settings); setDraft(settings); }).catch((caught) => setError(plainError(caught, 'Headless settings could not be loaded.')));
	};
	useEffect(load, [client]);
	useEffect(() => {
		if (!client.workspaces) return;
		const controller = new AbortController();
		client.workspaces(controller.signal).then((list) => { setWorkspaces(list); setAddWorkspace((current) => current || list[0]?.id || ''); }).catch(() => setWorkspaces([]));
		return () => controller.abort();
	}, [client]);

	if (!draft || !saved) {
		return error
			? <section className="hx-card hx-state" role="alert"><p>{error}</p><button type="button" className="primary" onClick={load}>Try again</button></section>
			: <section className="hx-card hx-state" aria-busy="true">Loading Headless settings…</section>;
	}

	const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
	const update = (patch: Partial<Settings>) => { setDraft({ ...draft, ...patch }); setNotice(''); };
	const updateSource = (index: number, patch: Partial<HarnessSourceSettings>) => update({ sources: draft.sources.map((source, position) => position === index ? { ...source, ...patch } : source) });
	const removeSource = (index: number) => update({ sources: draft.sources.filter((_, position) => position !== index) });
	const clearQueue = async (workspaceId: string) => {
		setConfirmClear(undefined);
		setClearing(true);
		setError('');
		try {
			const { removed } = await client.clearQueue(workspaceId);
			toast(removed === 0 ? { title: 'The Task Queue had nothing to clear.' } : { tone: 'success', title: `Cleared ${plural(removed, 'task')} from the Task Queue.`, description: 'The Finder adds back what it still finds.' });
			onSaved();
		} catch (caught) {
			setError(plainError(caught, 'The Task Queue could not be cleared.'));
		} finally {
			setClearing(false);
		}
	};
	const engines = status?.engines ?? [];
	const profiles = status?.profiles ?? [];
	const roles = new Map((status?.roles ?? []).map((role) => [role.role, role]));
	const workspaceNames = new Map(workspaces.map((workspace) => [workspace.id, workspace.name]));
	const addTarget = workspaces.find((workspace) => workspace.id === (workspaceId ?? addWorkspace));
	const addWorkspaceId = workspaceId ?? addTarget?.id ?? addWorkspace.trim();
	const own = ownSettings(draft, workspaceId);
	const updateOwn = (patch: Partial<HarnessWorkspaceSettings>) => update({ workspaces: withOwnSettings(draft, own, patch) });
	const roleModel = (role: HarnessAgentRole) => effectiveRoleModel(draft, own, role);
	const updateModel = (role: HarnessAgentRole, patch: Partial<HarnessRoleModel>) => {
		updateOwn({ models: { ...own.models, [role]: { ...roleModel(role), ...patch } } });
	};
	const updateSkill = (role: HarnessAgentRole, patch: Partial<{ skill: string; track: string }>) => updateOwn({ procedure: withRoleSkill(own.procedure, role, patch) });
	const shownSources = draft.sources.map((source, index) => ({ source, index })).filter(({ source }) => !workspaceId || source.workspaceId === workspaceId);
	const sameKind = draft.sources.filter((source) => source.workspaceId === addWorkspaceId && source.kind === addKind);
	const duplicateSource = addKind !== 'local' && sameKind.length > 0;
	const addSource = () => {
		if (!addWorkspaceId || duplicateSource) return;
		const source: HarnessSourceSettings = { workspaceId: addWorkspaceId, kind: addKind, enabled: true, query: sameKind.length ? '' : defaultSourceQuery(addKind, addTarget) };
		if (addKind === 'local' && sameKind.length) source.name = nextFolderName(sameKind);
		if (addKind === 'github') { source.labels = []; source.tokenEnvVar = 'GITHUB_TOKEN'; }
		update({ sources: [...draft.sources, source] });
		setNotice(source.query ? 'Added. Save to let the Finder look there.' : addKind === 'local' ? 'Added. Fill in the folder under Advanced, then save.' : 'Added. Fill in the repository under Advanced, then save.');
	};

	const save = async () => {
		setSaving(true);
		setError('');
		try {
			const next = await client.saveSettings(draft);
			setSaved(next);
			setDraft(next);
			setNotice('');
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
				<p className="hx-muted">Every workspace starts from these. A workspace's own choices, models, tests and role skills are on its page under Workspaces, in AI and headless. Its sources are in Integrations.</p>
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

			{workspaceId && part === 'workspace' && view !== 'models' && (
			<section className="settings-section">
				<header><div><span className="settings-group-label">Headless</span><h2>Headless in this workspace</h2><p>Each choice follows the defaults until you set it here.</p></div></header>
				<div className="settings-toggle-list">
					<Override label="Run Headless here" hint="Off: the Finder skips this workspace and none of its tasks start." value={own.enabled} fallback={draft.enabled} onChange={(enabled) => updateOwn({ enabled })} />
					<Override label="Start tasks on their own" hint="Off: a person approves each task before the Planner starts." value={own.autoStart} fallback={draft.autoStart} onChange={(autoStart) => updateOwn({ autoStart })} />
					<Override label="Review before hand-off" hint="On: a person tries each change once its tests pass, then hands it off or sends it back." value={own.requireReview} fallback={draft.requireReview} onChange={(requireReview) => updateOwn({ requireReview })} />
					<Override label="Let an agent stop and ask you" hint="Off: an agent takes the best option itself, and its choices show at plan approval and at Review." value={own.askQuestions} fallback={draft.askQuestions} onChange={(askQuestions) => updateOwn({ askQuestions })} />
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

			{workspaceId && part === 'workspace' && view !== 'choices' && <>
			<section className="settings-section hx-settings-policy">
				<header><div><span className="settings-group-label">Models</span><h2>Who does what here</h2><p>Each role runs a coding tool already on this machine. These are this workspace's own: a new workspace starts from Kode Stream's defaults, and changing them here changes no other workspace. The Tester runs the project's own tests and uses no model.</p></div></header>
				<div className="hx-table-card">
					<table className="hx-table">
						<thead><tr><th scope="col">Role</th><th scope="col">Tool</th><th scope="col">Profile</th><th scope="col">Model</th><th scope="col">Most turns</th></tr></thead>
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
													<ModelInput label="Easy" hint="Builds every plan the Planner rates easy: a few files, no change to how two parts talk to each other." value={model.model} onChange={(value) => updateModel(row.role, { model: value })} />
													<ModelInput label="Hard" hint="Builds every plan the Planner rates hard: it touches many files, changes how two parts talk to each other, or its check found must-fix items twice. Blank keeps hard work on the Easy model." value={model.highDifficultyModel} placeholder="Same as Easy" onChange={(value) => updateModel(row.role, { highDifficultyModel: value })} />
												</div>
											) : <ModelInput label={`${row.name} model for “${row.does}”`} hideLabel value={model.model} onChange={(value) => updateModel(row.role, { model: value })} />}
										</td>
										<td><input className="hx-number" type="number" min={1} max={200} aria-label={`Most turns for “${row.does}”`} value={model.maxTurns} onChange={(event) => updateModel(row.role, { maxTurns: Math.max(1, Number(event.target.value) || 1) })} /></td>
									</tr>
								);
							})}
							<tr><th scope="row"><b>Tester</b><br /><small className="hx-muted">Runs the tests twice</small></th><td colSpan={4} className="hx-muted">No model.</td></tr>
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
			</section>

			<section className="settings-section">
				<header><div><span className="settings-group-label">Role skills</span><h2>The repository's own procedure</h2><p>A role given a skill follows that skill of the repository, and the track of it when one is named. A role without one keeps the headless run's own instructions.</p></div></header>
				<div className="hx-table-card">
					<table className="hx-table">
						<thead><tr><th scope="col">Role</th><th scope="col">Skill</th><th scope="col">Track</th></tr></thead>
						<tbody>
							{policyRows.map((row) => (
								<tr key={row.role}>
									<th scope="row"><b>{row.name}</b><br /><small className="hx-muted">{row.does}</small></th>
									<td><input className="hx-select hx-skill-input" aria-label={`Skill for “${row.does}”`} placeholder="Built-in instructions" value={own.procedure[row.role]?.skill ?? ''} onChange={(event) => updateSkill(row.role, { skill: event.target.value.trim() })} /></td>
									<td><input className="hx-select hx-skill-input" aria-label={`Track for “${row.does}”`} placeholder="Whole skill" value={own.procedure[row.role]?.track ?? ''} onChange={(event) => updateSkill(row.role, { track: event.target.value })} /></td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			</section>
			</>}

			{workspaceId && part === 'sources' && <>
			<section className="settings-section">
				<header><div><span className="settings-group-label">Sources</span><h2>Where work comes from</h2></div></header>
				<div className="hx-sources">
					{shownSources.length === 0 && <p className="hx-muted">No sources yet. Add one below.</p>}
					{shownSources.map(({ source, index }) => (
						<SourceRow key={`${source.workspaceId}-${source.kind}-${index}`} folderNames={source.kind === 'local' ? draft.sources.filter((other, position) => position < index && other.workspaceId === source.workspaceId && other.kind === 'local').map((other) => (other.name ?? '').toLowerCase()) : undefined} source={source} workspaceName={workspaceNames.get(source.workspaceId)} now={now} onChange={(patch) => updateSource(index, patch)} onRemove={() => removeSource(index)} onClear={() => setConfirmClear(source.workspaceId)} clearing={clearing} />
					))}
				</div>
				<form className="hx-add-source" aria-label="Add a source" onSubmit={(event) => { event.preventDefault(); addSource(); }}>
					<label className="hx-field"><span>Look in</span>
						<select value={addKind} onChange={(event) => setAddKind(event.target.value as HarnessSourceKind)}>{addableKinds.map((kind) => <option key={kind} value={kind}>{sourceLabels[kind]}</option>)}</select>
					</label>
					<button type="submit" className="secondary" disabled={!addWorkspaceId || duplicateSource}>Add source</button>
					{duplicateSource && <span className="hx-muted">{sourceLabels[addKind]} is already set for this workspace.</span>}
					{!duplicateSource && addKind === 'jira' && addTarget && !addTarget.jiraProjectKey && <span className="hx-muted">This workspace has no Jira connection yet. Connect Jira above, or type a search under Advanced after adding.</span>}
				</form>
			</section>
			</>}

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
				<span role="status" className="hx-muted">{notice}</span>
				{error && <p className="hx-banner" role="alert">{error} <button type="button" className="hx-link" onClick={load}>Reload</button></p>}
			</div>

			{confirmClear !== undefined && (
				<ConfirmDialog
					title={`Clear the Task Queue for ${workspaceNames.get(confirmClear) ?? confirmClear}?`}
					message="Every task that has not started yet is deleted from the Task Queue, including stale and dismissed ones. Work that is running, waiting on you or done stays. The Finder adds back whatever its search still returns on its next look."
					confirmLabel="Clear the Task Queue"
					onCancel={() => setConfirmClear(undefined)}
					onConfirm={() => void clearQueue(confirmClear)}
				/>
			)}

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
