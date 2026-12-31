import { describe, expect, it } from 'vitest';
import type { HarnessSettings, HarnessSourceSettings, JiraConnection, WorkspaceConfig, WorkspaceRuntimeConfig } from '../../lib/types';
import { defaultRuntimeConfig } from '../workspaces/workspaceDraft';
import {
	activeSources, addFolder, cardState, changedDocuments, disconnectJira, disconnectRepository, draftOf, folderNameProblem, localFolders, notSaved, notSent,
	opensUnfolded, patchFolder, patchSource, picksByLabels, rebased, removeFolder, setJiraIntake, systemCards, toldSources, withDraftSources, type IntegrationsDraft
} from './integrationsDraft';

const jira: JiraConnection = { deploymentType: 'cloud', baseUrl: 'https://example.atlassian.net', projectKey: 'DI', accountEmail: 'a@example.com', tokenEnvVar: 'JIRA_TOKEN' };
const source = (kind: HarnessSourceSettings['kind'], patch: Partial<HarnessSourceSettings> = {}): HarnessSourceSettings => ({ workspaceId: 'ws', kind, enabled: true, query: '', ...patch });
const knowledge = { enabled: true, enrichExecutable: '', enrichArgs: [] };
const draft = (patch: Partial<IntegrationsDraft> = {}): IntegrationsDraft => ({ workspaceId: 'ws', jira: null, knowledge, runtime: null, sources: [], ...patch });
const workspace = (connection?: JiraConnection, own: Partial<WorkspaceConfig> = {}) => ({ id: 'ws', name: 'Sandbox', jira: connection, ...own } as WorkspaceConfig);
const runtime: WorkspaceRuntimeConfig = { ...defaultRuntimeConfig(), type: 'makefile' };

describe('the cards of a workspace', () => {
	it('are Jira, GitHub and Local folder, and Bitbucket only with a Bitbucket source', () => {
		expect(systemCards(draft()).map((card) => card.system)).toEqual(['jira', 'github', 'local']);
		expect(systemCards(draft({ sources: [source('bitbucket', { query: 'team/repo' })] })).map((card) => card.system)).toEqual(['jira', 'github', 'bitbucket', 'local']);
	});

	it('take only the sources of their workspace', () => {
		const built = draftOf(workspace(jira), [source('jira'), { ...source('github'), workspaceId: 'other' }]);
		expect(built.sources.map((item) => item.kind)).toEqual(['jira']);
		expect(built.jira).toEqual(jira);
		expect(built.knowledge).toEqual(knowledge);
		expect(built.runtime).toBeNull();
	});

	it('give a workspace with no folder one row, the default folder, off', () => {
		expect(localFolders(draft())).toEqual([{ workspaceId: 'ws', kind: 'local', enabled: false, query: '.harness/tasks' }]);
	});
});

describe('the state of a card', () => {
	const stateOf = (value: IntegrationsDraft, system: string) => cardState(systemCards(value).find((card) => card.system === system)!);

	it('is Connected for Jira with a site and a project, and Not connected without', () => {
		expect(stateOf(draft({ jira }), 'jira')).toBe('connected');
		expect(stateOf(draft(), 'jira')).toBe('not_connected');
		expect(stateOf(draft({ jira: { ...jira, projectKey: ' ' } }), 'jira')).toBe('not_connected');
	});

	it('is Connected for GitHub when its source has a repository', () => {
		expect(stateOf(draft({ sources: [source('github', { query: 'owner/name' })] }), 'github')).toBe('connected');
		expect(stateOf(draft({ sources: [source('github')] }), 'github')).toBe('not_connected');
	});

	it('is On for Local folder when a folder is on, and Off when none is', () => {
		expect(stateOf(draft({ sources: [source('local', { enabled: false }), source('local', { name: 'ops' })] }), 'local')).toBe('on');
		expect(stateOf(draft({ sources: [source('local', { enabled: false })] }), 'local')).toBe('off');
	});

	it('is Needs attention when the last look of a source that is on failed', () => {
		expect(stateOf(draft({ jira, sources: [source('jira', { lastError: 'HTTP 401' })] }), 'jira')).toBe('attention');
		expect(stateOf(draft({ jira, sources: [source('jira', { enabled: false, lastError: 'HTTP 401' })] }), 'jira')).toBe('connected');
		expect(stateOf(draft({ sources: [source('local', { lastError: 'no such folder' })] }), 'local')).toBe('attention');
	});

	it('unfolds Jira, and another card only when it is connected or on', () => {
		const cards = systemCards(draft({ sources: [source('local', { enabled: false })] }));
		expect(cards.map(opensUnfolded)).toEqual([true, false, false]);
		expect(systemCards(draft({ sources: [source('github', { query: 'owner/name', enabled: false }), source('local')] })).map(opensUnfolded)).toEqual([true, true, true]);
	});
});

describe('the task intake of Jira', () => {
	it('makes the source on the first turn, with the default search of the project', () => {
		const next = setJiraIntake(draft({ jira }), true);
		expect(next.sources).toEqual([{ workspaceId: 'ws', kind: 'jira', enabled: true, query: 'project = DI AND sprint in openSprints() AND statusCategory != Done ORDER BY updated DESC' }]);
	});

	it('keeps the source, its search and its ready rule when it goes off', () => {
		const stored = source('jira', { query: 'project = DI', checkReady: true, readyStatuses: ['Ready'] });
		const off = setJiraIntake(draft({ jira, sources: [stored] }), false);
		expect(off.sources).toEqual([{ ...stored, enabled: false }]);
		expect(setJiraIntake(off, true).sources).toEqual([stored]);
	});

	it('makes no source when a workspace without one turns it off', () => {
		expect(setJiraIntake(draft({ jira }), false).sources).toEqual([]);
	});

	it('goes off and keeps its search when Jira is disconnected', () => {
		const next = disconnectJira(draft({ jira, sources: [source('jira', { query: 'project = DI' })] }));
		expect(next.jira).toBeNull();
		expect(next.sources).toEqual([source('jira', { query: 'project = DI', enabled: false })]);
	});
});

describe('a repository', () => {
	it('gets its GitHub source, off, from the first change of a field', () => {
		expect(patchSource(draft(), 'github', { query: 'owner/name' }).sources).toEqual([{ workspaceId: 'ws', kind: 'github', enabled: false, query: 'owner/name', tokenEnvVar: 'GITHUB_TOKEN' }]);
	});

	it('gets no Bitbucket source from the browser', () => {
		expect(patchSource(draft(), 'bitbucket', { query: 'team/repo' }).sources).toEqual([]);
	});

	it('picks tasks by labels on GitHub only, because the server keeps none for Bitbucket', () => {
		expect(picksByLabels('github')).toBe(true);
		expect(picksByLabels('bitbucket')).toBe(false);
	});

	it('loses its source when it is disconnected', () => {
		const next = disconnectRepository(draft({ sources: [source('github', { query: 'owner/name' }), source('local')] }), 'github');
		expect(next.sources.map((item) => item.kind)).toEqual(['local']);
	});
});

describe('the local folders', () => {
	it('make the source of the first row when it changes', () => {
		expect(patchFolder(draft(), 0, { enabled: true }).sources).toEqual([{ workspaceId: 'ws', kind: 'local', enabled: true, query: '.harness/tasks' }]);
	});

	it('add another row under a name no folder holds, and keep the other kinds first', () => {
		const next = addFolder(addFolder(draft({ sources: [source('local', { query: '.harness/tasks' }), source('github', { query: 'owner/name' })] })));
		expect(next.sources.map((item) => [item.kind, item.name])).toEqual([['github', undefined], ['local', undefined], ['local', 'tasks2'], ['local', 'tasks3']]);
	});

	it('remove a row that is not the only one', () => {
		const two = draft({ sources: [source('local'), source('local', { name: 'ops' })] });
		expect(removeFolder(two, 0).sources).toEqual([source('local', { name: 'ops' })]);
		expect(removeFolder(draft({ sources: [source('local')] }), 0).sources).toEqual([source('local')]);
	});

	it('ask for a name that fits and that no earlier folder holds', () => {
		expect(folderNameProblem([source('local'), source('local')], 1)).toBe('Another folder has no name. Name this one.');
		expect(folderNameProblem([source('local', { name: 'ops' }), source('local', { name: 'OPS' })], 1)).toBe('Another folder has this name.');
		expect(folderNameProblem([source('local', { name: '2x' })], 0)).toBe('Start with a letter. Use letters, digits, _ and -, at most 32.');
		expect(folderNameProblem([source('local'), source('local', { name: 'ops' })], 1)).toBe('');
	});
});

describe('the first line', () => {
	it('lists the sources that are on, in the order of the cards', () => {
		const value = draft({ sources: [source('local', { name: 'ops' }), source('github', { enabled: false }), source('jira')] });
		expect(activeSources(value).map((item) => item.system)).toEqual(['jira', 'local']);
	});
});

describe('the save', () => {
	it('sends only the documents that changed, the workspace before Headless', () => {
		const saved = draft({ jira, sources: [source('jira')] });
		expect(changedDocuments(saved, saved)).toEqual([]);
		expect(changedDocuments(saved, { ...saved, jira: { ...jira, projectKey: 'OPS' } })).toEqual(['workspace']);
		expect(changedDocuments(saved, setJiraIntake(saved, false))).toEqual(['headless']);
		expect(changedDocuments(saved, disconnectJira(saved))).toEqual(['workspace', 'headless']);
	});

	it('sends Knowledge with the workspace, and Runtime after it and before Headless', () => {
		const saved = draft({ jira, sources: [source('jira')] });
		const enriched = { ...knowledge, enrichExecutable: 'wiki-enrich' };
		expect(changedDocuments(saved, { ...saved, knowledge: enriched })).toEqual(['workspace']);
		expect(changedDocuments(saved, { ...saved, runtime })).toEqual(['runtime']);
		expect(changedDocuments(saved, { ...setJiraIntake(saved, false), knowledge: enriched, runtime })).toEqual(['workspace', 'runtime', 'headless']);
	});

	it('names what a failed save left by the parts that changed', () => {
		const saved = draft({ jira });
		const moved = { ...saved, jira: { ...jira, projectKey: 'OPS' } };
		const enriched = { ...saved, knowledge: { ...knowledge, enabled: false } };
		expect(notSaved('workspace', saved, moved)).toBe('The connection of Jira was not saved.');
		expect(notSaved('workspace', saved, enriched)).toBe('Knowledge was not saved.');
		expect(notSaved('workspace', saved, { ...moved, knowledge: enriched.knowledge })).toBe('The connection of Jira and Knowledge were not saved.');
		expect(notSaved('runtime', saved, { ...saved, runtime })).toBe('Runtime and verification was not saved.');
		expect(notSaved('headless', saved, setJiraIntake(saved, true))).toBe('Task intake was not saved.');
	});

	it('names the changed documents after the one that failed, which it did not send', () => {
		const saved = draft({ jira });
		const all = { ...setJiraIntake(saved, true), jira: { ...jira, projectKey: 'OPS' }, runtime };
		expect(notSent('workspace', saved, all)).toBe('Runtime and verification and Task intake were not sent.');
		expect(notSent('runtime', saved, all)).toBe('Task intake was not sent.');
		expect(notSent('headless', saved, all)).toBe('');
		expect(notSent('workspace', saved, { ...saved, jira: { ...jira, projectKey: 'OPS' } })).toBe('');
	});

	it('sends the sources of the other workspaces as they are', () => {
		const other = { ...source('github'), workspaceId: 'other' };
		const settings = { revision: 4, sources: [source('jira'), other] } as HarnessSettings;
		expect(withDraftSources(settings, draft({ sources: [source('local')] })).sources).toEqual([other, source('local')]);
	});

	it('follows the workspace where a person changed nothing, and keeps a change', () => {
		const saved = draft({ jira });
		const moved = { ...jira, projectKey: 'OPS' };
		expect(rebased(saved, saved, workspace(moved))).toEqual({ saved: draft({ jira: moved }), draft: draft({ jira: moved }) });
		const edited = draft({ jira: { ...jira, baseUrl: 'https://other.example.com' } });
		expect(rebased(saved, edited, workspace(moved))).toEqual({ saved: draft({ jira: moved }), draft: edited });
		expect(rebased(saved, edited, workspace(jira)).saved).toBe(saved);
	});

	it('follows Knowledge and Runtime of the workspace part by part', () => {
		const saved = draft({ jira });
		const edited = { ...saved, knowledge: { ...knowledge, enabled: false } };
		const now = workspace(jira, { knowledge: { enabled: true, enrichExecutable: ' wiki-enrich ' }, runtime });
		const next = rebased(saved, edited, now);
		expect(next.saved).toMatchObject({ knowledge: { ...knowledge, enrichExecutable: 'wiki-enrich' }, runtime: { type: 'makefile' } });
		expect(next.draft.knowledge).toEqual(edited.knowledge);
		expect(next.draft.runtime).toMatchObject({ type: 'makefile' });
	});
});

describe('a change that says nothing', () => {
	const github = { workspaceId: 'ws', kind: 'github', enabled: true, query: 'owner/name', tokenEnvVar: 'GITHUB_TOKEN' } as HarnessSourceSettings;
	const defaultRow = { workspaceId: 'ws', kind: 'local', enabled: false, query: '.harness/tasks' } as HarnessSourceSettings;

	it('is a label that a person adds and removes: the server omits an empty list', () => {
		const saved = draft({ sources: [github] });
		const added = patchSource(saved, 'github', { labels: ['harness'] });
		expect(changedDocuments(saved, added)).toEqual(['headless']);
		expect(changedDocuments(saved, patchSource(added, 'github', { labels: undefined }))).toEqual([]);
	});

	it('is the default folder that goes on and off again', () => {
		const saved = draft();
		const on = patchFolder(saved, 0, { enabled: true });
		expect(changedDocuments(saved, on)).toEqual(['headless']);
		expect(changedDocuments(saved, patchFolder(on, 0, { enabled: false }))).toEqual([]);
		// A workspace that holds the default folder as a source has no change either.
		const held = draft({ sources: [defaultRow] });
		expect(changedDocuments(held, patchFolder(patchFolder(held, 0, { enabled: true }), 0, { enabled: false }))).toEqual([]);
	});

	it('is a source that Headless looked at: the last look is the server\'s record, not a setting', () => {
		const looked = { ...defaultRow, lastCheckedAt: '2027-01-01T00:00:00Z', lastFound: 0 } as HarnessSourceSettings;
		expect(toldSources(draft({ sources: [looked] }))).toEqual([]);
		const idleGithub = { workspaceId: 'ws', kind: 'github', enabled: false, query: '', tokenEnvVar: 'GITHUB_TOKEN', lastError: 'no repository' } as HarnessSourceSettings;
		expect(toldSources(draft({ sources: [idleGithub] }))).toEqual([]);
		// A source that says something keeps its look, so the tab still shows it.
		expect(toldSources(draft({ sources: [{ ...github, lastCheckedAt: '2027-01-01T00:00:00Z' }] }))).toHaveLength(1);
	});

	it('is another folder that a person adds and removes', () => {
		const saved = draft();
		expect(changedDocuments(saved, removeFolder(addFolder(saved), 1))).toEqual([]);
	});

	it('is a GitHub repository that a person types and clears', () => {
		const saved = draft();
		const typed = patchSource(saved, 'github', { query: 'o' });
		expect(changedDocuments(saved, typed)).toEqual(['headless']);
		expect(changedDocuments(saved, patchSource(typed, 'github', { query: '' }))).toEqual([]);
	});

	it('is the task intake of Jira that goes on and off again with the default search', () => {
		const saved = draft({ jira });
		expect(changedDocuments(saved, setJiraIntake(setJiraIntake(saved, true), false))).toEqual([]);
		// A search that a person wrote stays, so it is a change.
		const written = patchSource(setJiraIntake(saved, true), 'jira', { query: 'project = DI' });
		expect(changedDocuments(saved, setJiraIntake(written, false))).toEqual(['headless']);
	});

	it('keeps the default folder beside another folder, where it is a row of its own', () => {
		const two = draft({ sources: [defaultRow, { ...defaultRow, enabled: true, query: 'ops/tasks', name: 'ops' }] });
		expect(toldSources(two)).toHaveLength(2);
	});

	it('is not sent to the server', () => {
		const settings = { revision: 1, sources: [], workspaces: [] } as unknown as HarnessSettings;
		const made = patchSource(patchFolder(setJiraIntake(setJiraIntake(draft({ jira }), true), false), 0, { enabled: true }), 'github', { tokenEnvVar: 'GITHUB_TOKEN' });
		expect(made.sources.map((item) => item.kind)).toEqual(['jira', 'local', 'github']);
		expect(withDraftSources(settings, made).sources).toEqual([{ workspaceId: 'ws', kind: 'local', enabled: true, query: '.harness/tasks' }]);
	});
});
