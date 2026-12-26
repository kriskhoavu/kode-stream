import { useState } from 'react';
import { Play, SquareTerminal } from 'lucide-react';
import { api } from '../../shared/api';
import type { AISessionLaunchInput, Chat, AISessionLaunchResult, EmbeddedAISessionResult } from '../../lib/types';
import { AISessionLaunchDialog } from './AISessionLaunchDialog';
import { AgentModeTile, agentModeHints } from './AgentModeTile';
import { appendJiraDescriptionPrompt } from './jiraPrompt';
import { readAISessionPreference, saveAISessionPreference } from './preferences';
import { startCardChat } from '../chat/chatSessions';
import { chatRecordId, openEmbeddedSession, showChatWindow } from './terminalSessions';
import { toolLabel as label } from './providerDisplay';
import { useCapability } from '../../app/runtimeCapabilities';

// AISessionLaunchControl is the interactive mode's tile. The tile opens the dialog, so a person reads the settings before
// a session starts. Once a choice is saved, a button at the tile's edge starts a session with it in one click.
export function AISessionLaunchControl({ itemId, disabled, onLaunched, onError, onOpened, buttonLabel = 'Open AI session' }: { itemId: string; disabled?: boolean; onLaunched: (message: string) => void; onError: (error: unknown) => void; /** Called with the id of the session once it is open in the window. */ onOpened?: (sessionId: string) => void; buttonLabel?: string }) {
  const aiAllowed = useCapability('ai');
  const chatAllowed = useCapability('chat');
  const [preference, setPreference] = useState<AISessionLaunchInput | null>(readAISessionPreference);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [launching, setLaunching] = useState(false);
  const savedChoice = preference ? preferenceLabel(preference) : '';

  const embeddedLaunched = (result: EmbeddedAISessionResult, provider: string) => {
    openEmbeddedSession(result);
    onOpened?.(result.session.id);
    onLaunched(`${label(provider)} opened in its window.`);
  };
  const chatStarted = ({ id }: Chat) => {
    showChatWindow(id, false);
    onOpened?.(chatRecordId(id));
    onLaunched('A chat with Claude opened in its window.');
  };

  const quickLaunch = async () => {
    if (!preference) return;
    // The server serves no chat now, so the person picks another session.
    if (preference.surface === 'chat' && !chatAllowed) { setDialogOpen(true); return; }
    setLaunching(true);
	try {
		const launchPreference = preference.includeJiraDescription ? await withCurrentJiraDescription(itemId, preference) : preference;
		const embeddedInput = { provider: launchPreference.provider, contextMode: launchPreference.contextMode, presetId: launchPreference.presetId, promptDraft: launchPreference.promptDraft, customPrompt: launchPreference.customPrompt, selectedSkills: undefined, selectedAgents: undefined, columns: 80, rows: 24 };
		if (preference.surface === 'chat') {
			chatStarted(await startCardChat(itemId, embeddedInput));
		} else if (preference.surface === 'embedded') {
			embeddedLaunched(await api.startEmbeddedAISession(itemId, embeddedInput), preference.provider);
		} else {
			const result = await api.launchAISession(itemId, { provider: launchPreference.provider, terminal: launchPreference.terminal, contextMode: launchPreference.contextMode, presetId: launchPreference.presetId, promptDraft: launchPreference.promptDraft, customPrompt: launchPreference.customPrompt, selectedSkills: undefined, selectedAgents: undefined });
			onLaunched(launchMessage(result));
		}
    } catch (caught) {
      onError(caught);
      setDialogOpen(true);
    } finally {
      setLaunching(false);
    }
  };

  const remember = (input: AISessionLaunchInput) => {
		const next = { provider: input.provider, terminal: input.terminal, contextMode: input.contextMode, surface: input.surface ?? 'external', presetId: input.presetId, promptDraft: input.promptDraft, customPrompt: input.customPrompt, includeJiraDescription: input.includeJiraDescription };
    saveAISessionPreference(next);
    setPreference(next);
  };
  const rememberLaunch = (result: AISessionLaunchResult | EmbeddedAISessionResult, input: AISessionLaunchInput) => {
		remember(input);
		if ('session' in result) embeddedLaunched(result, input.provider);
		else onLaunched(launchMessage(result));
  };

  if (!aiAllowed) return null;
  const busy = disabled || launching;
  const mainLabel = launching ? 'Opening...' : buttonLabel;
  return <>
    <AgentModeTile icon={SquareTerminal} label={mainLabel} hint={agentModeHints.interactive} name="Open AI session" title="Review the settings, then start" disabled={busy} onClick={() => setDialogOpen(true)}
      shortcut={preference && <button className="agent-mode-shortcut" type="button" disabled={busy} aria-label={`Start now using saved choice: ${savedChoice}`} title={`Start now with the saved choice: ${savedChoice}`} onClick={() => void quickLaunch()}><Play size={14} /></button>} />
    {dialogOpen && <AISessionLaunchDialog itemId={itemId} preference={preference} onClose={() => setDialogOpen(false)} onLaunched={rememberLaunch} onChatStarted={chatAllowed ? (chat, input) => { remember(input); chatStarted(chat); } : undefined} />}
  </>;
}

function launchMessage(result: AISessionLaunchResult) {
  return `${label(result.provider)} opened in ${label(result.terminal)} with ${result.contextMode === 'card_context' ? 'card context' : 'workspace context'}.`;
}

function preferenceLabel(preference: AISessionLaunchInput) {
	const context = preference.contextMode === 'card_context' ? 'selected card' : 'workspace only';
	const surface = preference.surface === 'chat' ? 'Chat' : preference.surface === 'embedded' ? 'Embedded' : label(preference.terminal);
	const prompt = preference.presetId ? ` · ${preference.presetId}` : preference.promptDraft || preference.customPrompt ? ' · free prompt' : '';
	const jira = preference.includeJiraDescription ? ' · Jira description' : '';
	return `${label(preference.provider)} · ${surface} · ${context}${prompt}${jira}`;
}

async function withCurrentJiraDescription(itemId: string, preference: AISessionLaunchInput): Promise<AISessionLaunchInput> {
	const state = await api.jiraIssue(itemId);
	if (state.state !== 'available' || !state.issue?.description.trim()) return preference;
	return { ...preference, promptDraft: appendJiraDescriptionPrompt(preference.promptDraft ?? preference.customPrompt ?? '', state.issue), customPrompt: undefined };
}
