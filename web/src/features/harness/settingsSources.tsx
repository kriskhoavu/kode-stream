import { useState } from 'react';
import { Workflow } from 'lucide-react';
import type { HarnessSourceKind, HarnessSourceSettings } from '../../lib/types';
import type { HarnessWorkspaceOption } from './harnessClient';
import { formatAgo, sourceLabels } from './vocabulary';

export function defaultSourceQuery(kind: HarnessSourceKind, workspace?: HarnessWorkspaceOption): string {
	if (kind === 'jira' && workspace?.jiraProjectKey) {
		return `project = ${workspace.jiraProjectKey} AND sprint in openSprints() AND statusCategory != Done ORDER BY updated DESC`;
	}
	if (kind === 'local') return '.harness/tasks';
	return '';
}

/** The first free name "tasks2", "tasks3"… for another local folder of the same workspace. */
export function nextFolderName(folders: HarnessSourceSettings[]): string {
	const taken = new Set(folders.map((folder) => (folder.name ?? '').toLowerCase()));
	let index = folders.length + 1;
	while (taken.has(`tasks${index}`)) index += 1;
	return `tasks${index}`;
}

const folderNamePattern = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;

export function SourceRow({ source, folderNames, workspaceName, now, onChange, onRemove, onClear, clearing }: { source: HarnessSourceSettings; folderNames?: string[]; workspaceName?: string; now: number; onChange: (patch: Partial<HarnessSourceSettings>) => void; onRemove: () => void; onClear: () => void; clearing: boolean }) {
	const checked = source.lastCheckedAt ? `Looked ${formatAgo(source.lastCheckedAt, now)}${source.lastFound !== undefined ? ` · ${source.lastFound} new` : ''}` : 'Not looked yet';
	const name = source.name ?? '';
	const nameProblem = source.kind !== 'local' ? '' : name && !folderNamePattern.test(name) ? 'Start with a letter. Use letters, digits, _ and -, at most 32.' : folderNames?.includes(name.toLowerCase()) ? (name ? 'Another folder has this name.' : 'Another folder has no name. Name this one.') : '';
	const sourceName = source.kind === 'local' && name ? `${sourceLabels[source.kind]} ${name}` : sourceLabels[source.kind];
	const queryLabel = source.kind === 'jira' ? 'Jira search (JQL)' : source.kind === 'github' ? 'Repository (owner/name)' : source.kind === 'local' ? 'Task folder (inside the workspace, or a full path)' : 'Repository (workspace/name)';
	return (
		<div className="hx-source-row">
			<div className="hx-source-head">
				<span><Workflow size={14} aria-hidden="true" /> <b>{sourceLabels[source.kind]}</b>{source.kind === 'local' && name && <> <code className="hx-source-name">{name}</code></>} <span className="hx-muted">· {workspaceName ?? source.workspaceId}</span></span>
				<span className="hx-muted">{checked}</span>
				<label className="hx-inline-switch"><input type="checkbox" role="switch" checked={source.enabled} onChange={(event) => onChange({ enabled: event.target.checked })} /> Look here</label>
				<button type="button" className="ghost" disabled={clearing} onClick={onClear} aria-label={`Clear the Task Queue for ${workspaceName ?? source.workspaceId}`}>{clearing ? 'Clearing…' : 'Clear the Task Queue'}</button>
				<button type="button" className="ghost" onClick={onRemove} aria-label={`Remove ${sourceName} for ${workspaceName ?? source.workspaceId}`}>Remove</button>
			</div>
			{source.lastError && <p className="hx-banner" role="alert">{source.lastError}</p>}
			{source.kind === 'jira' && <ReadyCheckFields source={source} onChange={onChange} />}
			{source.kind === 'local' && <p className="hx-muted">One Markdown file per task: its name is the key{name ? <>, after <code>{name}.</code></> : ''}, its first heading the title. Hand-off pushes the branch and opens no pull request.</p>}
			{nameProblem && <p className="hx-banner" role="alert">{nameProblem}</p>}
			<details className="hx-advanced" open={source.query === '' || nameProblem ? true : undefined}>
				<summary>Advanced</summary>
				<div className="hx-advanced-fields">
					<label className="hx-field"><span>{queryLabel}</span><input value={source.query} onChange={(event) => onChange({ query: event.target.value })} /></label>
					{source.kind === 'local' && <label className="hx-field"><span>Name (starts each task key, empty for at most one folder)</span><input value={name} placeholder="No name" onChange={(event) => onChange({ name: event.target.value.trim() || undefined })} /></label>}
					{source.kind !== 'jira' && source.kind !== 'local' && <label className="hx-field"><span>Labels to pick up (comma separated)</span><input value={(source.labels ?? []).join(', ')} onChange={(event) => onChange({ labels: event.target.value.split(',').map((label) => label.trim()).filter(Boolean) })} /></label>}
					{source.kind !== 'jira' && source.kind !== 'local' && <label className="hx-field"><span>Name of the environment setting that holds the token</span><input value={source.tokenEnvVar ?? ''} onChange={(event) => onChange({ tokenEnvVar: event.target.value.trim() || undefined })} /></label>}
				</div>
			</details>
		</div>
	);
}

export function ReadyCheckFields({ source, onChange }: { source: HarnessSourceSettings; onChange: (patch: Partial<HarnessSourceSettings>) => void }) {
	const on = source.checkReady === true;
	const [text, setText] = useState((source.readyStatuses ?? []).join(', '));
	return (
		<div className="hx-ready-check">
			<label className="hx-inline-switch"><input type="checkbox" role="switch" checked={on} onChange={(event) => onChange({ checkReady: event.target.checked ? true : undefined })} /> Start ready tickets on their own</label>
			<label className="hx-field">
				<span>Ready statuses (comma separated)</span>
				<input value={text} placeholder="READY" disabled={!on} onChange={(event) => {
					setText(event.target.value);
					const statuses = event.target.value.split(',').map((status) => status.trim()).filter(Boolean);
					onChange({ readyStatuses: statuses.length ? statuses : undefined });
				}} />
			</label>
			<p className="hx-muted">A ticket in one of these statuses starts without Start. The Planner first checks that the ticket says enough to plan from. If it does not, the task waits for the ticket's reporter, with a comment you can post to ask them, and a reply on the ticket sends the Planner on. Nothing is built before you approve the plan.</p>
		</div>
	);
}
