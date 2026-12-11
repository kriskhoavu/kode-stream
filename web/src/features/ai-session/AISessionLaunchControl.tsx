import { useState } from 'react';
import { Bot, Settings2, SquareTerminal } from 'lucide-react';
import { api } from '../../shared/api';
import type { AISessionLaunchInput, AISessionLaunchResult, EmbeddedAISessionResult } from '../../lib/types';
import { AISessionLaunchDialog } from './AISessionLaunchDialog';
import { AgentModeTile } from './AgentModeTile';
import { appendJiraDescriptionPrompt } from './jiraPrompt';
import { readAISessionPreference, saveAISessionPreference } from './preferences';
import { openEmbeddedSession } from './terminalSessions';
import { toolLabel as label } from './providerDisplay';
import { useCapability } from '../../app/runtimeCapabilities';

// AISessionLaunchControl starts an interactive session with the saved choice, or opens the dialog that makes one. It is
// a split button, or with `modeHint` a mode tile that sits level with the other ways to start an agent.
export function AISessionLaunchControl({ itemId, disabled, onLaunched, onError, onEmbeddedLaunched, buttonLabel = 'Open AI session', modeHint }: { itemId: string; disabled?: boolean; onLaunched: (message: string) => void; onError: (error: unknown) => void; onEmbeddedLaunched?: (result: EmbeddedAISessionResult) => void; buttonLabel?: string; modeHint?: string }) {
  const aiAllowed = useCapability('ai');
  const showEmbedded = onEmbeddedLaunched ?? openEmbeddedSession;
  const [preference, setPreference] = useState<AISessionLaunchInput | null>(readAISessionPreference);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [launching, setLaunching] = useState(false);
  const savedChoice = preference ? preferenceLabel(preference) : '';

  const quickLaunch = async () => {
    if (!preference) {
      setDialogOpen(true);
      return;
    }
    setLaunching(true);
	try {
		const launchPreference = preference.includeJiraDescription ? await withCurrentJiraDescription(itemId, preference) : preference;
		if (preference.surface === 'embedded') {
			const result = await api.startEmbeddedAISession(itemId, { provider: launchPreference.provider, contextMode: launchPreference.contextMode, presetId: launchPreference.presetId, promptDraft: launchPreference.promptDraft, customPrompt: launchPreference.customPrompt, selectedSkills: undefined, selectedAgents: undefined, columns: 80, rows: 24 });
			showEmbedded(result); onLaunched(`${label(preference.provider)} opened in the embedded terminal.`);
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

  const rememberLaunch = (result: AISessionLaunchResult | EmbeddedAISessionResult, input: AISessionLaunchInput) => {
		const next = { provider: input.provider, terminal: input.terminal, contextMode: input.contextMode, surface: input.surface ?? 'external', presetId: input.presetId, promptDraft: input.promptDraft, customPrompt: input.customPrompt, includeJiraDescription: input.includeJiraDescription };
    saveAISessionPreference(next);
    setPreference(next);
		if ('session' in result) { showEmbedded(result); onLaunched(`${label(input.provider)} opened in the embedded terminal.`); }
		else onLaunched(launchMessage(result));
  };

  if (!aiAllowed) return null;
  const busy = disabled || launching;
  const mainName = preference ? `Open AI session using saved choice: ${savedChoice}` : 'Open AI session';
  const mainTitle = preference ? `Saved choice: ${savedChoice}` : 'Configure your first AI session';
  const mainLabel = launching ? 'Opening...' : buttonLabel;
  return <>
    {modeHint
      ? <AgentModeTile icon={SquareTerminal} label={mainLabel} hint={modeHint} name={mainName} title={mainTitle} disabled={busy} onClick={() => void quickLaunch()}
          options={<button className="agent-mode-options" type="button" disabled={busy} aria-label="Configure AI session" title="Configure AI session" onClick={() => setDialogOpen(true)}><Settings2 size={15} />{preference && <span className="agent-mode-saved" aria-hidden="true" />}</button>} />
      : <div className="ai-launch-split">
          <button className={`primary ai-launch-main${preference ? ' ai-launch-main-saved' : ''}`} type="button" disabled={busy} aria-label={mainName} title={mainTitle} onClick={() => void quickLaunch()}><Bot size={16} /> {mainLabel} {preference && <span className="ai-launch-saved-indicator" aria-hidden="true" />}</button>
          <button className="primary ai-launch-settings" type="button" disabled={busy} aria-label="Configure AI session" title="Configure AI session" onClick={() => setDialogOpen(true)}><Settings2 size={16} /></button>
        </div>}
    {dialogOpen && <AISessionLaunchDialog itemId={itemId} preference={preference} onClose={() => setDialogOpen(false)} onLaunched={rememberLaunch} />}
  </>;
}

function launchMessage(result: AISessionLaunchResult) {
  return `${label(result.provider)} opened in ${label(result.terminal)} with ${result.contextMode === 'card_context' ? 'card context' : 'workspace context'}.`;
}

function preferenceLabel(preference: AISessionLaunchInput) {
	const context = preference.contextMode === 'card_context' ? 'selected card' : 'workspace only';
	const surface = preference.surface === 'embedded' ? 'Embedded' : label(preference.terminal);
	const prompt = preference.presetId ? ` · ${preference.presetId}` : preference.promptDraft || preference.customPrompt ? ' · free prompt' : '';
	const jira = preference.includeJiraDescription ? ' · Jira description' : '';
	return `${label(preference.provider)} · ${surface} · ${context}${prompt}${jira}`;
}

async function withCurrentJiraDescription(itemId: string, preference: AISessionLaunchInput): Promise<AISessionLaunchInput> {
	const state = await api.jiraIssue(itemId);
	if (state.state !== 'available' || !state.issue?.description.trim()) return preference;
	return { ...preference, promptDraft: appendJiraDescriptionPrompt(preference.promptDraft ?? preference.customPrompt ?? '', state.issue), customPrompt: undefined };
}
