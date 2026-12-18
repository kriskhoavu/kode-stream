import { type WorkspaceSourceLike } from './common';
import { type ScanResult } from './item';
import { type JiraConnection } from './jira';
import { type KnowledgeSettings } from './knowledge';
import { type WorkspaceRuntimeConfig } from './runtime';

export interface WorkspaceConfig {
  id: string;
  name: string;
  path: string;
  location?: WorkspaceLocation;
  accessMode?: WorkspaceAccessMode;
  baselineBranch: string;
  registrationMode?: WorkspaceRegistrationMode;
  remoteUrl?: string;
  clonePathManaged?: boolean;
  managedCloneRoot?: string;
  managedCloneId?: string;
  managedCloneVerified?: boolean;
  lastSelectedBranch?: string;
  sources: WorkspaceSourceLike[];
  createdAt: string;
  lastScannedAt?: string;
  jira?: JiraConnection;
  knowledge?: KnowledgeSettings;
  runtime?: WorkspaceRuntimeConfig;
}

export interface WorkspaceInput {
  name: string;
  path?: string;
  baselineBranch: string;
  sources: WorkspaceSourceLike[];
  registrationMode?: WorkspaceRegistrationMode;
  remoteUrl?: string;
  cloneRoot?: string;
  jira?: JiraConnection;
  knowledge?: KnowledgeSettings;
  runtime?: WorkspaceRuntimeConfig;
}

export type WorkspaceRegistrationMode = 'local_path' | 'remote_clone' | 'existing_workspace';
export type WorkspaceLocation = 'local_path';
export type WorkspaceAccessMode = 'hosted';
export type Role = 'admin' | 'editor' | 'viewer';
export type Capability = 'read' | 'write' | 'workspace_registration' | 'git' | 'system' | 'terminal' | 'ai' | 'host' | 'verification' | 'harness';

export interface User {
  id: string;
  email?: string;
  name?: string;
  role: Role;
  subject?: string;
}

// What the server lets this person do. A server nobody signs in to names no user.
export interface RuntimeContext {
  user?: User;
  role?: Role;
  capabilities: Record<Capability, boolean>;
}

export interface WorkspaceImportIssue {
  field: string;
  code: string;
  message: string;
}

export type WorkspaceImportCandidateStatus = 'valid' | 'invalid' | 'duplicate' | 'already_registered';
export type WorkspaceImportResultStatus = 'indexed' | 'scan_failed' | 'skipped' | 'failed';

export interface WorkspaceImportCandidate {
  candidateKey: string;
  position: number;
  workspace: WorkspaceInput;
  status: WorkspaceImportCandidateStatus;
  issues: WorkspaceImportIssue[];
  selected: boolean;
}

export interface WorkspaceImportSummary {
  valid: number;
  invalid: number;
  duplicate: number;
  alreadyRegistered: number;
}

export interface WorkspaceImportPreview {
  sourcePath: string;
  destinationPath: string;
  sourceFingerprint: string;
  candidates: WorkspaceImportCandidate[];
  summary: WorkspaceImportSummary;
}

export interface WorkspaceImportRequest {
  sourcePath: string;
  sourceFingerprint: string;
  candidateKeys: string[];
}

export interface WorkspaceImportResult {
  candidateKey: string;
  workspace?: WorkspaceConfig;
  status: WorkspaceImportResultStatus;
  scan?: ScanResult;
  message?: string;
}

export interface WorkspaceCreateResult {
  workspace: WorkspaceConfig;
  operationLog?: string;
}

// A hosted workspace as the server holds it: one its workspaces file declares, or one an admin added from the allowed remotes.
export interface HostedWorkspaceEntry {
  id: string;
  name: string;
  remoteUrl: string;
  defaultBranch?: string;
  declared: boolean;
  state: 'ready' | 'cloning' | 'failed';
  error?: string;
}

// A Jira connection of the workspaces file. An added workspace reuses one for its own project, or has none.
export interface HostedJiraConnection {
  // The declared workspace that holds the connection.
  from: string;
  name: string;
  host: string;
  deploymentType: 'cloud' | 'server';
  projectKey: string;
}

export interface HostedWorkspaces {
  allowedRemotes: string[];
  jiraConnections: HostedJiraConnection[];
  workspaces: HostedWorkspaceEntry[];
}

export interface HostedWorkspaceInput {
  remoteUrl: string;
  id?: string;
  name?: string;
  defaultBranch?: string;
  folders?: { path: string }[];
  // The declared workspace whose Jira connection the new workspace reuses, and the new workspace's project.
  jiraFrom?: string;
  jiraProjectKey?: string;
}
