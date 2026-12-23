import type { AISettings, AILaunchTemplate, SystemConfigPaths, StorageStatus, HarnessRunDetail, HarnessSettings, HarnessTask } from '../../lib/types';

export function normalizeHarnessTask(task: HarnessTask): HarnessTask {
  return { ...task, scoreReasons: task.scoreReasons ?? [], dependsOn: task.dependsOn ?? [], source: { ...task.source, labels: task.source?.labels ?? [] } };
}

export function normalizeHarnessRunDetail(detail: HarnessRunDetail): HarnessRunDetail {
  return { ...detail, task: normalizeHarnessTask(detail.task), stages: detail.stages ?? [], agentRuns: detail.agentRuns ?? [], approvals: detail.approvals ?? [] };
}

export function knowledgeURL(workspaceId: string, root: string, resource: 'pages' | 'graph' | 'rescan'): string {
	return `/api/knowledge/wikis/${encodeURIComponent(workspaceId)}/${encodeURIComponent(root)}/${resource}`;
}

export function normalizeSystemConfigPaths(input: SystemConfigPaths): SystemConfigPaths {
  return {
    dataDir: input.dataDir ?? '',
    defaultDataDir: input.defaultDataDir ?? '',
    cloneRootDir: input.cloneRootDir ?? '',
		dataDirEnvironmentLocked: Boolean(input.dataDirEnvironmentLocked),
    restartRequired: Boolean(input.restartRequired)
  };
}

export function normalizeHarnessSettings(input: HarnessSettings): HarnessSettings {
  return {
    ...input,
    sources: input.sources ?? [],
    workspaces: (input.workspaces ?? []).map((workspace) => ({ ...workspace, verificationCommands: workspace.verificationCommands ?? [], scope: workspace.scope ?? [], models: workspace.models ?? {}, procedure: workspace.procedure ?? {} }))
  };
}

export function normalizeAISettings(input: AISettings): AISettings {
  return {
    defaultProvider: input.defaultProvider ?? '',
    defaultTerminal: input.defaultTerminal ?? '',
    providers: normalizeAILaunchTemplates(input.providers),
    terminals: normalizeAILaunchTemplates(input.terminals),
    workspaceProviders: input.workspaceProviders ?? {},
    chat: { model: input.chat?.model ?? '', turnsTogether: input.chat?.turnsTogether || 3 }
  };
}

export function normalizeAILaunchTemplates(input: Record<string, AILaunchTemplate> | null | undefined): Record<string, AILaunchTemplate> {
  return Object.fromEntries(Object.entries(input ?? {}).map(([id, template]) => [id, {
    enabled: Boolean(template?.enabled),
    executable: template?.executable ?? '',
    args: Array.isArray(template?.args) ? template.args : [],
    ...(template?.profile ? { profile: template.profile } : {})
  }]));
}

export function normalizeStorageStatus(input: StorageStatus): StorageStatus {
  return {
    path: input.path ?? '',
    bytes: Number(input.bytes) || 0,
    database: input.database ? {
      ...input.database,
      ok: Boolean(input.database.ok),
      migrationVersion: Number(input.database.migrationVersion) || 0
    } : undefined
  };
}
