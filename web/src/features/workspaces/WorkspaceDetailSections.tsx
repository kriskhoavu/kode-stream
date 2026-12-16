import { ExternalLink, Pencil, SlidersHorizontal } from 'lucide-react';
import { SectionIconButton } from './workspaceFields';
import type { SourceSurface, WorkspaceConfig } from '../../lib/types';
import { sourcePaths, sourceSurfaces, workspaceSources } from '../../lib/sources';
import { HarnessSettingsSection } from '../workstream/HarnessSettingsSection';
import { BranchField, JiraConnectionFields, KnowledgeRoots, KnowledgeSettingsFields, RuntimeSettingsFields, SourcesField } from './workspaceFields';
import { integrationSaveLabel, isIntegrationEditSection } from './workspaceDetailTabs';
import type { useWorkspaceEdit } from './useWorkspaceEdit';

type WorkspaceEdit = ReturnType<typeof useWorkspaceEdit>;

export const sourceSurfaceLabels: Record<SourceSurface, string> = { workstream: 'Workstream', knowledge: 'Knowledge' };

// canReveal opens the folder on the server's machine, which only the person at that machine uses.
export function WorkspaceGeneralSection({ repo, edit, busy, canReveal, onReveal }: { repo: WorkspaceConfig; edit: WorkspaceEdit; busy: boolean; canReveal: boolean; onReveal: (path: string) => void }) {
  return (
    <>
      {edit.editingId === repo.id && edit.editingSection === 'general' ? <>
        <div className="repo-edit-form">
          <label className="repo-field">Workspace Name<input value={edit.editDraft.name} onChange={(event) => edit.setEditDraft({ ...edit.editDraft, name: event.target.value })} /></label>
          <label className="repo-field">Local Path<input value={edit.editDraft.path} disabled={Boolean(repo.clonePathManaged)} onChange={(event) => edit.setEditDraft({ ...edit.editDraft, path: event.target.value })} />{repo.clonePathManaged && <small>Managed clone paths are immutable; remove and register the workspace again to use another checkout.</small>}</label>
          <BranchField value={edit.editDraft.baselineBranch} onChange={(value) => edit.setEditDraft({ ...edit.editDraft, baselineBranch: value })} />
        </div>
        <div className="repo-row-actions">
          <button className="secondary" type="button" onClick={edit.discardEdit} disabled={busy}>Cancel</button>
          <button className="primary" type="button" onClick={() => edit.saveEdit(repo)} disabled={busy}>Save general settings</button>
        </div>
      </> : <>
        <dl className="workspace-overview-grid">
          <div><dt>Location</dt><dd>{!canReveal ? repo.path : <button className="repo-path-link" type="button" onClick={() => onReveal(repo.path)} title={repo.path}>{repo.path}</button>}</dd></div>
          <div><dt>Base branch</dt><dd>{repo.baselineBranch}</dd></div>
          <div><dt>Registration</dt><dd>{repo.accessMode === 'hosted' ? 'Hosted' : repo.registrationMode === 'remote_clone' ? 'Remote clone' : repo.registrationMode === 'existing_workspace' ? 'Imported workspace' : 'Local folder'}</dd></div>
          {repo.remoteUrl && <div><dt>Remote URL</dt><dd>{repo.remoteUrl}</dd></div>}
          <div><dt>Created</dt><dd>{repo.createdAt ? new Date(repo.createdAt).toLocaleString() : 'Unknown'}</dd></div>
        </dl>
      </>}
    </>
  );
}

/** The General section's header buttons: reveal where the server's machine allows it, edit where the person may write. */
export function GeneralSectionActions({ repo, edit, canReveal, canWrite, onReveal }: { repo: WorkspaceConfig; edit: WorkspaceEdit; canReveal: boolean; canWrite: boolean; onReveal: (path: string) => void }) {
  if (edit.editingId === repo.id && edit.editingSection === 'general') return null;
  return <>
    {canReveal && <SectionIconButton label="Reveal folder" onClick={() => onReveal(repo.path)}><ExternalLink size={15} /></SectionIconButton>}
    {canWrite && <SectionIconButton label="Edit general" onClick={() => edit.startEdit(repo, 'general')}><Pencil size={15} /></SectionIconButton>}
  </>;
}

export function SourcesSectionActions({ repo, edit, canWrite }: { repo: WorkspaceConfig; edit: WorkspaceEdit; canWrite: boolean }) {
  if (edit.editingId === repo.id && edit.editingSection === 'sources') return null;
  return <SectionIconButton label="Edit sources" onClick={() => edit.startEdit(repo, 'sources')} disabled={!canWrite}><Pencil size={15} /></SectionIconButton>;
}

export function WorkspaceSourcesSection({ repo, edit, busy, canWrite, onShownIn, onConfigure }: { repo: WorkspaceConfig; edit: WorkspaceEdit; busy: boolean; canWrite: boolean; onShownIn: (path: string, surface: SourceSurface) => void; onConfigure: (path: string) => void }) {
  return (
    <>
      {edit.editingId === repo.id && edit.editingSection === 'sources' ? <>
        <SourcesField value={edit.editDraft.sources} onChange={(value) => edit.setEditDraft({ ...edit.editDraft, sources: value })} />
        <div className="repo-row-actions"><button className="secondary" type="button" onClick={edit.discardEdit}>Cancel</button><button className="primary" type="button" onClick={() => edit.saveEdit(repo)}>Save sources</button></div>
      </> : <>
        <div className="workspace-source-list">
          {workspaceSources(repo).map((source) => <div className="workspace-source-row" key={source.path}>
            <div><strong>{source.path}</strong><span>Workspace source directory</span></div>
            <fieldset className="workspace-source-shown-in" aria-label={`Shown in for ${source.path}`}>
              <legend>Shown in</legend>
              {sourceSurfaces.map((surface) => <label key={surface}>
                <input type="checkbox" checked={source.shownIn.includes(surface)} disabled={!canWrite || busy || (source.shownIn.length === 1 && source.shownIn[0] === surface)} onChange={() => onShownIn(source.path, surface)} />
                {sourceSurfaceLabels[surface]}
              </label>)}
            </fieldset>
            <button className="secondary" type="button" onClick={() => onConfigure(source.path)} disabled={!canWrite}><SlidersHorizontal size={15} /> Configure structure</button>
          </div>)}
          {sourcePaths(repo).length === 0 && <div className="empty-inline">No sources configured.</div>}
        </div>
      </>}
    </>
  );
}

export function WorkspaceIntegrations({ repo, edit, busy }: { repo: WorkspaceConfig; edit: WorkspaceEdit; busy: boolean }) {
  return (
    <>
      {edit.editingId === repo.id && isIntegrationEditSection(edit.editingSection) ? <>
        {edit.editingSection === 'jira' && <JiraConnectionFields value={edit.editDraft.jira} onChange={(value) => edit.setEditDraft({ ...edit.editDraft, jira: value })} workspaceId={repo.id} />}
        {edit.editingSection === 'knowledge' && <KnowledgeSettingsFields value={edit.editDraft.knowledge} onChange={(value) => edit.setEditDraft({ ...edit.editDraft, knowledge: value })} />}
        {edit.editingSection === 'runtime' && <RuntimeSettingsFields value={edit.editDraft.runtime} onChange={(value) => edit.setEditDraft({ ...edit.editDraft, runtime: value })} />}
        <div className="repo-row-actions"><button className="secondary" type="button" onClick={edit.discardEdit} disabled={busy}>Cancel</button><button className="primary" type="button" onClick={() => edit.saveEdit(repo)} disabled={busy}>{integrationSaveLabel(edit.editingSection)}</button></div>
      </> : <><div className="workspace-integration-card">
        <div><strong>Jira</strong><span>{repo.jira ? `${repo.jira.projectKey} · ${repo.jira.deploymentType === 'cloud' ? 'Cloud' : 'Server / Data Center'}` : 'Not configured'}</span></div>
        <button className="secondary" type="button" onClick={() => edit.startEdit(repo, 'jira')}>{repo.jira ? 'Configure' : 'Connect Jira'}</button>
      </div><div className="workspace-integration-card"><div><strong>Knowledge</strong><span>{repo.knowledge?.enabled === false ? 'Disabled' : repo.knowledge?.enrichExecutable ? `Enabled · ${repo.knowledge.enrichExecutable}` : 'Enabled · Enrichment not configured'}</span><KnowledgeRoots workspaceId={repo.id} enabled={repo.knowledge?.enabled !== false} /></div><button className="secondary" type="button" onClick={() => edit.startEdit(repo, 'knowledge')}>Configure</button></div><div className="workspace-integration-card"><div><strong>Runtime and verification</strong><span>{repo.runtime ? `${repo.runtime.type} · ${repo.runtime.rebuildPolicy ?? 'changed-only'}` : 'Not configured'}</span></div><button className="secondary" type="button" onClick={() => edit.startEdit(repo, 'runtime')}>{repo.runtime ? 'Configure' : 'Set runtime'}</button></div>
      </>}
    </>
  );
}

/** Where Headless finds this workspace's tasks: Jira, a tracker, or a local task folder. */
export function WorkspaceTaskSources({ repo, settingsKey }: { repo: WorkspaceConfig; settingsKey: string }) {
  return <div className="workspace-task-sources"><HarnessSettingsSection key={settingsKey} workspaceId={repo.id} part="sources" /></div>;
}
