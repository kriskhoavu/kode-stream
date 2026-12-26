import type { HarnessSettings } from '../../lib/types';

// A workspace's own value, then the one for every task, as the server decides it. Undefined until the settings are read.
export function workspaceSetting(settings: HarnessSettings | undefined, workspaceId: string | undefined, name: 'askQuestions' | 'requireReview'): boolean | undefined {
	return settings?.workspaces.find((candidate) => candidate.workspaceId === workspaceId)?.[name] ?? settings?.[name];
}
