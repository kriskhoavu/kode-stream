import { type SafeSessionRecord } from './canvas';

export type AICapabilityKind = 'provider' | 'terminal';

export interface AICapability {
  id: string;
  kind: AICapabilityKind;
  detected: boolean;
  configured: boolean;
  executable: string;
  reason?: string;
}

export interface AICapabilityDescriptor {
  id: string;
  name: string;
  description?: string;
  kind: 'skill' | 'agent' | string;
  provider: string;
  scope: 'workspace' | 'global' | string;
  sourcePath: string;
}

export interface AIProviderCapabilityCatalog {
  provider: string;
  skills: AICapabilityDescriptor[];
  agents: AICapabilityDescriptor[];
  supportsNativeSelection: boolean;
  supportsPromptFallback: boolean;
}

export interface AILaunchTemplate {
  enabled: boolean;
  executable: string;
  args: string[];
  /** A provider profile of the tool's engine. Empty keeps the CLI's own sign-in. */
  profile?: string;
}

/** The engine of each AI provider that can run on a provider profile. */
export const providerEngines: Record<string, string> = { claude: 'claudecode', codex: 'codex', opencode: 'opencode' };

export interface AISettings {
  defaultProvider: string;
  defaultTerminal: string;
  providers: Record<string, AILaunchTemplate>;
  terminals: Record<string, AILaunchTemplate>;
  workspaceProviders?: Record<string, string>;
  chat?: AIChatSettings;
}

/** What every chat runs on. An empty model keeps Claude Code's own default. */
export interface AIChatSettings {
  model: string;
  turnsTogether: number;
}

export const workspaceDefaultProvider = 'claude';

export function providerFor(settings: Pick<AISettings, 'defaultProvider' | 'workspaceProviders'> & { providers?: AISettings['providers'] }, workspaceId?: string): string {
  if (!workspaceId) return settings.defaultProvider;
  return settings.workspaceProviders?.[workspaceId] || (settings.providers?.[workspaceDefaultProvider]?.enabled ? workspaceDefaultProvider : settings.defaultProvider);
}

export interface AIPlanPreset {
  id: string;
  name: string;
  prompt: string;
  contextMode: AISessionLaunchInput['contextMode'];
  provider?: string;
}

export interface AISessionEligibility {
  editable: boolean;
  cardContextAvailable: boolean;
  missing: string[];
}

export type AISessionSurface = 'external' | 'embedded' | 'chat';

export interface AISessionLaunchInput {
  provider: string;
  terminal: string;
  contextMode: 'workspace_only' | 'card_context';
	presetId?: string;
	promptDraft?: string;
	customPrompt?: string;
	selectedSkills?: string[];
	selectedAgents?: string[];
	/** A terminal of the machine, a terminal in the session window, or a chat. */
	surface?: AISessionSurface;
	includeJiraDescription?: boolean;
}

export interface AISessionLaunchResult extends AISessionLaunchInput {
  accepted: boolean;
  startedAt: string;
}

export type EmbeddedAISessionState = 'starting' | 'running' | 'exited' | 'cancelled' | 'failed';

export interface EmbeddedAISession {
	id: string;
	itemId: string;
	itemIdentifier?: string;
	itemTitle?: string;
	workspaceId: string;
	provider: string;
	intent: AISessionLaunchInput['contextMode'];
	state: EmbeddedAISessionState;
	startedAt: string;
	exitCode?: number;
}

export interface EmbeddedAISessionResult {
	session: EmbeddedAISession;
	grant: { sessionId: string; token: string; expiresAt: string };
	record?: SafeSessionRecord;
}

/** What a chat on a card starts with. The prompt is the text that a terminal of the same input gets. */
export interface CardPrompt { workspaceId: string; itemKey: string; /** The card's name for its chat. */ title?: string; prompt: string; }

export interface EmbeddedAISessionLaunchInput extends Pick<AISessionLaunchInput, 'provider' | 'contextMode' | 'presetId' | 'promptDraft' | 'customPrompt' | 'selectedSkills' | 'selectedAgents'> {
	contextPath?: string;
	expectedWorkspaceId?: string;
	expectedBranch?: string;
	observedCommit?: string;
	idempotencyKey?: string;
	resumeClaudeSessionId?: string;
	columns?: number;
	rows?: number;
}
