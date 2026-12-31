import type { HarnessSettings, HarnessSourceKind, HarnessSourceSettings, JiraConnection, KnowledgeSettings, WorkspaceConfig, WorkspaceRuntimeConfig } from '../../lib/types';
import { cloneRuntimeConfig, normalizeKnowledgeSettings } from '../workspaces/workspaceDraft';

/**
 * What the tab edits. The connection of Jira and Knowledge are of the workspace's settings, Runtime is a document of
 * its own, and this workspace's sources are of the settings of Headless.
 */
export interface IntegrationsDraft {
	workspaceId: string;
	jira: JiraConnection | null;
	knowledge: KnowledgeSettings;
	runtime: WorkspaceRuntimeConfig | null;
	sources: HarnessSourceSettings[];
}

export type SystemId = 'jira' | 'github' | 'bitbucket' | 'local';
export type RepositoryKind = 'github' | 'bitbucket';
export type CardState = 'connected' | 'not_connected' | 'on' | 'off' | 'attention';
/** A document the tab saves, in the order of the save. */
export type SavedDocument = 'workspace' | 'runtime' | 'headless';

export type SystemCard =
	| { system: 'jira'; connection: JiraConnection | null; connected: boolean; source?: HarnessSourceSettings }
	| { system: RepositoryKind; connected: boolean; source?: HarnessSourceSettings }
	/** A workspace with no folder has one row, the default folder, off. */
	| { system: 'local'; folders: HarnessSourceSettings[] };

export interface ActiveSource {
	system: SystemId;
	source: HarnessSourceSettings;
}

const systemOrder: SystemId[] = ['jira', 'github', 'bitbucket', 'local'];
const folderNamePattern = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

/** The parts of the draft that the workspace holds, as the workspace has them now. */
function ownParts(workspace: WorkspaceConfig): Pick<IntegrationsDraft, 'jira' | 'knowledge' | 'runtime'> {
	return { jira: workspace.jira ? { ...workspace.jira } : null, knowledge: normalizeKnowledgeSettings(workspace.knowledge ?? {}), runtime: cloneRuntimeConfig(workspace.runtime) };
}

export function draftOf(workspace: WorkspaceConfig, sources: HarnessSourceSettings[]): IntegrationsDraft {
	return { workspaceId: workspace.id, ...ownParts(workspace), sources: sources.filter((source) => source.workspaceId === workspace.id) };
}

/** The row that the tab shows for a workspace with no folder. */
const defaultFolder = (workspaceId: string): HarnessSourceSettings => ({ workspaceId, kind: 'local', enabled: false, query: defaultSourceQuery('local') });
/** The source that the first change of a GitHub field makes. */
const emptyRepository = (workspaceId: string): HarnessSourceSettings => ({ workspaceId, kind: 'github', enabled: false, query: '', tokenEnvVar: 'GITHUB_TOKEN' });
/** The source that the first turn of the Jira switch makes, off again. */
const idleJiraIntake = (draft: IntegrationsDraft): HarnessSourceSettings => ({ workspaceId: draft.workspaceId, kind: 'jira', enabled: false, query: defaultSourceQuery('jira', draft.jira?.projectKey.trim()) });

/**
 * The sources that say something. For a workspace with no source the tab shows an empty GitHub connection, a Jira
 * switch that is off and one default folder that is off. A source that only repeats one of them is no change, so the
 * tab neither compares nor sends it. The default folder says nothing only while it is the only folder. What Headless
 * found at its last look is the server's record and no setting, so a source that was looked at can say nothing too.
 */
export function toldSources(draft: IntegrationsDraft): HarnessSourceSettings[] {
	const onlyFolder = draft.sources.filter((source) => source.kind === 'local').length === 1;
	const nothing = [emptyRepository(draft.workspaceId), idleJiraIntake(draft), ...(onlyFolder ? [defaultFolder(draft.workspaceId)] : [])];
	return draft.sources.filter((source) => !nothing.some((made) => same(withoutLook(source), made)));
}

/** A source as a person set it, without the record of the server's last look. */
function withoutLook(source: HarnessSourceSettings): HarnessSourceSettings {
	const set = { ...source };
	delete set.lastCheckedAt;
	delete set.lastFound;
	delete set.lastError;
	return set;
}

/** The whole settings of Headless, with the sources of this workspace that say something, as the draft has them. */
export function withDraftSources(settings: HarnessSettings, draft: IntegrationsDraft): HarnessSettings {
	return { ...settings, sources: [...settings.sources.filter((source) => source.workspaceId !== draft.workspaceId), ...toldSources(draft)] };
}

export function jiraConnected(jira: JiraConnection | null): boolean {
	return Boolean(jira && jira.baseUrl.trim() && jira.projectKey.trim());
}

/** One card for each system, in the order of the tab. Bitbucket has a card only with a source, because the browser cannot add one. */
export function systemCards(draft: IntegrationsDraft): SystemCard[] {
	const of = (kind: HarnessSourceKind) => draft.sources.find((source) => source.kind === kind);
	const repository = (system: RepositoryKind, source?: HarnessSourceSettings): SystemCard => ({ system, connected: Boolean(source?.query.trim()), source });
	const bitbucket = of('bitbucket');
	return [
		{ system: 'jira', connection: draft.jira, connected: jiraConnected(draft.jira), source: of('jira') },
		repository('github', of('github')),
		...(bitbucket ? [repository('bitbucket', bitbucket)] : []),
		{ system: 'local', folders: localFolders(draft) }
	];
}

/** A failed look counts only for a source that is on. */
export function cardState(card: SystemCard): CardState {
	if (card.system === 'local') {
		const on = card.folders.filter((folder) => folder.enabled);
		if (on.some((folder) => folder.lastError)) return 'attention';
		return on.length ? 'on' : 'off';
	}
	if (card.source?.enabled && card.source.lastError) return 'attention';
	return card.connected ? 'connected' : 'not_connected';
}

/** Jira is unfolded when the tab opens. Another card is unfolded when it is connected or on. */
export function opensUnfolded(card: SystemCard): boolean {
	const state = cardState(card);
	return card.system === 'jira' || (state !== 'not_connected' && state !== 'off');
}

/** The sources that are on, for the first line of the tab. */
export function activeSources(draft: IntegrationsDraft): ActiveSource[] {
	return systemOrder.flatMap((system) => draft.sources.filter((source) => source.kind === system && source.enabled).map((source) => ({ system, source })));
}

/** The documents a draft changed, in the order of the save: a connection before the source that needs it. */
export function changedDocuments(saved: IntegrationsDraft, draft: IntegrationsDraft): SavedDocument[] {
	const documents: SavedDocument[] = [];
	if (!same(saved.jira, draft.jira) || !same(saved.knowledge, draft.knowledge)) documents.push('workspace');
	if (!same(saved.runtime, draft.runtime)) documents.push('runtime');
	if (!same(toldSources(saved), toldSources(draft))) documents.push('headless');
	return documents;
}

/** The sentence that names what a failed save left: the parts of the document that the draft changed. */
export function notSaved(document: SavedDocument, saved: IntegrationsDraft, draft: IntegrationsDraft): string {
	if (document === 'runtime') return 'Runtime and verification was not saved.';
	if (document === 'headless') return 'Task intake was not saved.';
	if (same(saved.knowledge, draft.knowledge)) return 'The connection of Jira was not saved.';
	if (same(saved.jira, draft.jira)) return 'Knowledge was not saved.';
	return 'The connection of Jira and Knowledge were not saved.';
}

const documentNames: Record<Exclude<SavedDocument, 'workspace'>, string> = { runtime: 'Runtime and verification', headless: 'Task intake' };

/** The sentence that names the changed documents after the one that failed. The save stops at a failure, so it did not send them. */
export function notSent(document: SavedDocument, saved: IntegrationsDraft, draft: IntegrationsDraft): string {
	const changed = changedDocuments(saved, draft);
	const later = changed.slice(changed.indexOf(document) + 1).filter((next) => next !== 'workspace').map((next) => documentNames[next]);
	if (!later.length) return '';
	return `${later.join(' and ')} ${later.length > 1 ? 'were' : 'was'} not sent.`;
}

/** What the workspace holds now becomes the saved state. A part of the draft that a person did not change follows it. */
export function rebased(saved: IntegrationsDraft, draft: IntegrationsDraft, workspace: WorkspaceConfig): { saved: IntegrationsDraft; draft: IntegrationsDraft } {
	const now = ownParts(workspace);
	const next = { saved, draft };
	for (const part of ['jira', 'knowledge', 'runtime'] as const) {
		if (same(saved[part], now[part])) continue;
		if (same(draft[part], saved[part])) next.draft = { ...next.draft, [part]: now[part] };
		next.saved = { ...next.saved, [part]: now[part] };
	}
	return next;
}

export function defaultSourceQuery(kind: HarnessSourceKind, jiraProjectKey?: string): string {
	if (kind === 'jira' && jiraProjectKey) {
		return `project = ${jiraProjectKey} AND sprint in openSprints() AND statusCategory != Done ORDER BY updated DESC`;
	}
	if (kind === 'local') return '.harness/tasks';
	return '';
}

/** The first turn makes the source, with the default search of the project. Off keeps the source, so its search and its ready rule stay. */
export function setJiraIntake(draft: IntegrationsDraft, on: boolean): IntegrationsDraft {
	if (draft.sources.some((source) => source.kind === 'jira')) return patchSource(draft, 'jira', { enabled: on });
	if (!on) return draft;
	return { ...draft, sources: [...draft.sources, { workspaceId: draft.workspaceId, kind: 'jira', enabled: true, query: defaultSourceQuery('jira', draft.jira?.projectKey.trim()) }] };
}

/** Removes the connection and turns the task intake off. The search stays. */
export function disconnectJira(draft: IntegrationsDraft): IntegrationsDraft {
	return { ...patchSource(draft, 'jira', { enabled: false }), jira: null };
}

/** Changes the one source of a kind. The first change of a GitHub field makes its source, off. */
export function patchSource(draft: IntegrationsDraft, kind: 'jira' | RepositoryKind, patch: Partial<HarnessSourceSettings>): IntegrationsDraft {
	if (draft.sources.some((source) => source.kind === kind)) return { ...draft, sources: draft.sources.map((source) => source.kind === kind ? { ...source, ...patch } : source) };
	if (kind !== 'github') return draft;
	return { ...draft, sources: [...draft.sources, { ...emptyRepository(draft.workspaceId), ...patch }] };
}

/** The connection of a repository is its source, so a disconnect removes the source. */
export function disconnectRepository(draft: IntegrationsDraft, kind: RepositoryKind): IntegrationsDraft {
	return { ...draft, sources: draft.sources.filter((source) => source.kind !== kind) };
}

/** GitHub picks issues by their labels. The server keeps no labels for a Bitbucket source, so its card has no such field. */
export function picksByLabels(kind: RepositoryKind): boolean {
	return kind === 'github';
}

export function localFolders(draft: IntegrationsDraft): HarnessSourceSettings[] {
	const folders = draft.sources.filter((source) => source.kind === 'local');
	return folders.length ? folders : [defaultFolder(draft.workspaceId)];
}

const withFolders = (draft: IntegrationsDraft, folders: HarnessSourceSettings[]): IntegrationsDraft => ({ ...draft, sources: [...draft.sources.filter((source) => source.kind !== 'local'), ...folders] });

/** Changes one row. A change of the row of a workspace with no folder makes its source. */
export function patchFolder(draft: IntegrationsDraft, index: number, patch: Partial<HarnessSourceSettings>): IntegrationsDraft {
	return withFolders(draft, localFolders(draft).map((folder, position) => position === index ? { ...folder, ...patch } : folder));
}

/** The first free name "tasks2", "tasks3"… for another local folder of the same workspace. */
export function nextFolderName(folders: HarnessSourceSettings[]): string {
	const taken = new Set(folders.map((folder) => (folder.name ?? '').toLowerCase()));
	let index = folders.length + 1;
	while (taken.has(`tasks${index}`)) index += 1;
	return `tasks${index}`;
}

/** Another row, on, under a name no other folder holds. Its folder is for the person to fill in. */
export function addFolder(draft: IntegrationsDraft): IntegrationsDraft {
	const folders = localFolders(draft);
	return withFolders(draft, [...folders, { workspaceId: draft.workspaceId, kind: 'local', enabled: true, query: '', name: nextFolderName(folders) }]);
}

/** A row that is not the only one can be removed. */
export function removeFolder(draft: IntegrationsDraft, index: number): IntegrationsDraft {
	const folders = localFolders(draft);
	return folders.length > 1 ? withFolders(draft, folders.filter((_, position) => position !== index)) : draft;
}

/** Why a folder cannot keep its name, or nothing. At most one folder has no name. */
export function folderNameProblem(folders: HarnessSourceSettings[], index: number): string {
	const name = folders[index]?.name ?? '';
	if (name && !folderNamePattern.test(name)) return 'Start with a letter. Use letters, digits, _ and -, at most 32.';
	const earlier = folders.slice(0, index).map((folder) => (folder.name ?? '').toLowerCase());
	if (!earlier.includes(name.toLowerCase())) return '';
	return name ? 'Another folder has this name.' : 'Another folder has no name. Name this one.';
}
