

export type WorkspaceDetailTab = 'overview' | 'health' | 'integrations' | 'agents';

export const detailTabs: WorkspaceDetailTab[] = ['overview', 'health', 'integrations', 'agents'];
export const detailTabLabels: Record<WorkspaceDetailTab, string> = { overview: 'Overview', health: 'Health', integrations: 'Integrations', agents: 'AI and headless' };
export type WorkspaceEditSection = 'general' | 'sources' | '';
export type OverviewSectionKey = 'general' | 'sources';
