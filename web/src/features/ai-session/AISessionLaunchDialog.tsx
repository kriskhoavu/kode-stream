import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { Bot, ChevronDown, ChevronRight, FolderTree, Globe2, Search, Ticket, X } from 'lucide-react';
import { api } from '../../shared/api';
import type {
	AICapability,
	AICapabilityDescriptor,
	AIPlanPreset,
	AIProviderCapabilityCatalog,
	AISessionEligibility,
	AISettings,
	AISessionLaunchInput,
	AISessionLaunchResult,
	AISessionSurface,
	Chat,
	EmbeddedAISessionLaunchInput,
	EmbeddedAISessionResult,
	E2ERunbook
} from '../../lib/types';
import { providerFor } from '../../lib/types';
import { appendJiraDescriptionPrompt, removeJiraDescriptionPrompt } from './jiraPrompt';
import { useModalDialog } from '../../components/overlay';
import { startCardChat } from '../chat/chatSessions';
import { toolLabel as label } from './providerDisplay';
import { ModalLayer } from '../../components/ModalLayer';

type EmbeddedLaunchGuards = Pick<EmbeddedAISessionLaunchInput, 'expectedWorkspaceId' | 'expectedBranch' | 'observedCommit' | 'idempotencyKey'>;

export function AISessionLaunchDialog({ itemId, workspaceTarget, e2eRunbook, preference, embeddedLaunchGuards, onClose, onLaunched, onChatStarted }: { itemId?: string; workspaceTarget?: { workspaceId: string; contextPath?: string }; e2eRunbook?: E2ERunbook; preference?: AISessionLaunchInput | null; embeddedLaunchGuards?: EmbeddedLaunchGuards; onClose: () => void; onLaunched: (result: AISessionLaunchResult | EmbeddedAISessionResult, input: AISessionLaunchInput) => void; /** Offers a chat with Claude Code on the item. */ onChatStarted?: (chat: Chat, input: AISessionLaunchInput) => void }) {
	const e2eMode = Boolean(workspaceTarget && e2eRunbook);
	const workspaceMode = Boolean(workspaceTarget && !itemId);
	const [settings, setSettings] = useState<AISettings | null>(null);
	const [capabilities, setCapabilities] = useState<AICapability[]>([]);
	const [presets, setPresets] = useState<AIPlanPreset[]>([]);
	const [eligibility, setEligibility] = useState<AISessionEligibility | null>(null);
	const [providerCatalog, setProviderCatalog] = useState<AIProviderCapabilityCatalog | null>(null);
	const [providerCatalogError, setProviderCatalogError] = useState('');
	const [provider, setProvider] = useState('');
	const [terminal, setTerminal] = useState('');
	const [contextMode, setContextMode] = useState<AISessionLaunchInput['contextMode']>('card_context');
	const [presetId, setPresetId] = useState('');
	const [promptDraft, setPromptDraft] = useState('');
	const [promptDirty, setPromptDirty] = useState(false);
	const [includeJiraDescription, setIncludeJiraDescription] = useState(false);
	const [jiraPromptLoading, setJiraPromptLoading] = useState(false);
	const [jiraPromptError, setJiraPromptError] = useState('');
	const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
	const [selectedAgents, setSelectedAgents] = useState<string[]>([]);
	const [pickedSurface, setSurface] = useState<AISessionSurface>('external');
	const [loading, setLoading] = useState(true);
	const [launching, setLaunching] = useState(false);
	const [error, setError] = useState('');
	const dialog = useModalDialog(onClose, !launching);

	const chatOffered = Boolean(onChatStarted && itemId && !workspaceMode && provider === 'claude');
	// A chat is Claude Code's. Another provider takes the terminal in the same window.
	const surface = pickedSurface === 'chat' && !chatOffered ? 'embedded' : pickedSurface;
	// A chat starts with a message, and a free prompt without a card gives it none.
	const chatNeedsText = surface === 'chat' && contextMode === 'workspace_only' && promptDraft.trim() === '' && selectedSkills.length + selectedAgents.length === 0;
	const providers = toolOptions(settings?.providers, capabilities, 'provider');
	const terminals = toolOptions(settings?.terminals, capabilities, 'terminal');
	const requiredE2ESkill = e2eMode ? findE2ETestingSkill(providerCatalog?.skills ?? []) : undefined;
	const e2eReady = !e2eMode || Boolean(e2eRunbook?.resultPath.trim() && requiredE2ESkill);
	const canLaunch = !loading && !launching && (!e2eMode || providerCatalog !== null) && e2eReady && (workspaceMode || contextMode === 'workspace_only' || eligibility?.cardContextAvailable) && providers.some((item) => item.id === provider) && !chatNeedsText && (surface !== 'external' || terminals.some((item) => item.id === terminal));

	useEffect(() => {
		let active = true;
		const controller = new AbortController();
		Promise.all([api.aiSettings(controller.signal), api.aiCapabilities(controller.signal), api.aiPresets(controller.signal), itemId ? api.aiSessionEligibility(itemId, controller.signal) : Promise.resolve({ editable: true, cardContextAvailable: true, missing: [] })]).then(([nextSettings, nextCapabilities, nextPresets, nextEligibility]) => {
			if (!active) return;
			const nextProvider = preference?.provider ?? providerFor(nextSettings, workspaceTarget?.workspaceId ?? embeddedLaunchGuards?.expectedWorkspaceId);
			// A saved preset the server no longer offers gives way to the first one.
			const savedPresetId = preference?.presetId;
			const nextPresetId = savedPresetId !== undefined && (savedPresetId === '' || nextPresets.some((preset) => preset.id === savedPresetId)) ? savedPresetId : nextPresets[0]?.id ?? '';
			const presetPrompt = nextPresets.find((preset) => preset.id === nextPresetId)?.prompt ?? '';
			const nextPromptDraft = e2eMode ? `Execute the E2E runbook at ${workspaceTarget!.contextPath}. Use the e2e-testing skill, request missing runtime inputs, and record the result at ${e2eRunbook!.resultPath}.` : preference?.promptDraft ?? preference?.customPrompt ?? presetPrompt;
			setSettings(nextSettings);
			setCapabilities(nextCapabilities);
			setPresets(nextPresets);
			setEligibility(nextEligibility);
			setProvider(nextProvider);
			setTerminal(preference?.terminal ?? nextSettings.defaultTerminal);
			setContextMode(e2eMode || workspaceMode ? 'workspace_only' : preference?.contextMode ?? 'card_context');
			setPresetId(nextPresetId);
			setPromptDraft(nextPromptDraft);
			setPromptDirty(Boolean(preference?.promptDraft ?? preference?.customPrompt) && nextPromptDraft.trim() !== presetPrompt.trim());
			setIncludeJiraDescription(preference?.includeJiraDescription === true);
			setJiraPromptError('');
			setSelectedSkills([]);
			setSelectedAgents([]);
			setSurface(preference?.surface ?? 'external');
		}).catch((caught) => active && setError(caught instanceof Error ? caught.message : 'AI session options are unavailable.')).finally(() => active && setLoading(false));
		return () => { active = false; controller.abort(); };
	}, [itemId, preference, e2eMode, e2eRunbook?.resultPath, workspaceMode, workspaceTarget?.contextPath]);

	useEffect(() => {
		if (!provider) return;
		let active = true;
		const controller = new AbortController();
		setProviderCatalog(null);
		setProviderCatalogError('');
		api.aiProviderCapabilities(provider, workspaceMode ? { workspaceId: workspaceTarget!.workspaceId, signal: controller.signal } : { itemId, signal: controller.signal }).then((catalog) => {
			if (!active) return;
			const e2eSkill = findE2ETestingSkill(catalog.skills);
			setProviderCatalog(catalog);
			setSelectedSkills((current) => e2eMode ? (e2eSkill ? [e2eSkill.id] : []) : current.filter((item) => catalog.skills.some((skill) => skill.id === item)));
			setSelectedAgents((current) => current.filter((item) => catalog.agents.some((agent) => agent.id === item)));
		}).catch((caught) => {
			if (!active) return;
			setProviderCatalog({ provider, skills: [], agents: [], supportsNativeSelection: false, supportsPromptFallback: false });
			setProviderCatalogError(caught instanceof Error ? caught.message : 'Provider capabilities are unavailable.');
			setSelectedSkills([]);
			setSelectedAgents([]);
		});
		return () => { active = false; controller.abort(); };
	}, [provider, itemId, workspaceMode, workspaceTarget?.workspaceId]);

	useEffect(() => {
		if (e2eMode || !includeJiraDescription || !itemId) {
			setPromptDraft((current) => removeJiraDescriptionPrompt(current));
			setJiraPromptError('');
			setJiraPromptLoading(false);
			return;
		}
		let active = true;
		const controller = new AbortController();
		setJiraPromptLoading(true);
		setJiraPromptError('');
		api.jiraIssue(itemId, controller.signal).then((state) => {
			if (!active) return;
			const issue = state.issue;
			if (state.state !== 'available' || !issue) {
				setJiraPromptError(state.message || 'Jira ticket description is unavailable for this item.');
				return;
			}
			if (!issue.description.trim()) {
				setJiraPromptError('The Jira ticket does not have a description.');
				return;
			}
			setPromptDraft((current) => appendJiraDescriptionPrompt(current, issue));
			setPromptDirty(true);
		}).catch((caught) => {
			if (!active || controller.signal.aborted) return;
			setJiraPromptError(caught instanceof Error ? caught.message : 'Jira ticket description is unavailable.');
		}).finally(() => active && setJiraPromptLoading(false));
		return () => { active = false; controller.abort(); };
	}, [includeJiraDescription, itemId, presetId, e2eMode]);

	const handlePresetChange = (nextPresetId: string) => {
		const nextPreset = presets.find((preset) => preset.id === nextPresetId);
		setPresetId(nextPresetId);
		// A free prompt starts empty: nothing a preset or Jira wrote stays in it.
		if (!nextPresetId) {
			setPromptDraft('');
			setPromptDirty(false);
			setIncludeJiraDescription(false);
			return;
		}
		if (!promptDirty || promptDraft.trim() === '' || !presetId) {
			setPromptDraft(nextPreset?.prompt ?? '');
			setPromptDirty(false);
		}
	};

	const toggleSelection = (setCurrent: Dispatch<SetStateAction<string[]>>, id: string) => {
		setCurrent((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
	};

	const selectCapabilities = (setCurrent: Dispatch<SetStateAction<string[]>>, ids: string[]) => {
		setCurrent((current) => Array.from(new Set([...current, ...ids])));
	};

	const clearCapabilities = (setCurrent: Dispatch<SetStateAction<string[]>>, ids: string[]) => {
		const idSet = new Set(ids);
		setCurrent((current) => current.filter((item) => !idSet.has(item)));
	};

	const launch = async () => {
		setLaunching(true);
		setError('');
		try {
			const input: AISessionLaunchInput = {
				provider,
				terminal,
				contextMode,
				surface,
				presetId: presetId || undefined,
				promptDraft: promptDraft.trim() || undefined,
				selectedSkills: e2eMode ? [requiredE2ESkill!.id] : selectedSkills.length > 0 ? selectedSkills : undefined,
				selectedAgents: selectedAgents.length > 0 ? selectedAgents : undefined,
				includeJiraDescription: includeJiraDescription || undefined
			};
			if (surface === 'chat') {
				onChatStarted!(await startCardChat(itemId!, { provider, contextMode, presetId: input.presetId, promptDraft: input.promptDraft, selectedSkills: input.selectedSkills, selectedAgents: input.selectedAgents, columns: 80, rows: 24, ...embeddedLaunchGuards }), input);
				onClose();
				return;
			}
			const result = workspaceMode
				? surface === 'embedded'
					? await api.startEmbeddedWorkspaceAISession(workspaceTarget!.workspaceId, { provider, contextMode: 'workspace_only', contextPath: workspaceTarget!.contextPath ?? '', presetId: input.presetId, promptDraft: input.promptDraft, selectedSkills: input.selectedSkills, selectedAgents: input.selectedAgents, columns: 80, rows: 24, ...embeddedLaunchGuards })
					: await api.launchWorkspaceAISession(workspaceTarget!.workspaceId, { ...input, contextMode: 'workspace_only', contextPath: workspaceTarget!.contextPath ?? '' })
				: surface === 'embedded'
					? await api.startEmbeddedAISession(itemId!, { provider, contextMode, presetId: input.presetId, promptDraft: input.promptDraft, selectedSkills: input.selectedSkills, selectedAgents: input.selectedAgents, columns: 80, rows: 24, ...embeddedLaunchGuards })
					: await api.launchAISession(itemId!, input);
			onLaunched(result, input);
			onClose();
		} catch (caught) {
			setError(caught instanceof Error ? caught.message : 'AI session launch failed.');
		} finally {
			setLaunching(false);
		}
	};

	return (
		<ModalLayer><div className="modal-backdrop ai-launch-backdrop" role="presentation">
			<section ref={dialog.ref} className="modal-panel ai-launch-dialog" role="dialog" aria-modal="true" aria-labelledby="ai-launch-title">
				<header><div><h2 id="ai-launch-title"><Bot size={19} /> {e2eMode ? 'Run E2E test' : 'Open AI session'}</h2><span>{e2eMode ? `Runbook: ${e2eRunbook!.title}` : workspaceMode ? 'Start an interactive CLI at this workspace root.' : 'Start an interactive CLI with this workspace and item context.'}</span></div><button data-autofocus className="icon-button" type="button" aria-label="Close AI session dialog" disabled={launching} onClick={onClose}><X size={18} /></button></header>
				{loading && <p role="status">Loading available tools...</p>}
				{error && <p className="error" role="alert">{error}</p>}
				{settings && eligibility && <div className="ai-launch-fields">
					<label>AI provider<select value={provider} onChange={(event) => setProvider(event.target.value)}>{providers.map((item) => <option key={item.id} value={item.id}>{label(item.id)}</option>)}</select></label>
					<fieldset><legend>Session surface</legend>{chatOffered && <label><input type="radio" name="ai-surface" checked={surface === 'chat'} onChange={() => setSurface('chat')} /> Chat — Claude asks you before each edit</label>}<label><input type="radio" name="ai-surface" checked={surface === 'external'} onChange={() => setSurface('external')} /> Integrated terminal</label><label><input type="radio" name="ai-surface" checked={surface === 'embedded'} onChange={() => setSurface('embedded')} /> Embedded terminal</label></fieldset>
					{chatNeedsText && <p className="eligibility-blocked">A chat starts with a message. Write one in the prompt.</p>}
					{surface === 'external' && <label>Terminal<select value={terminal} onChange={(event) => setTerminal(event.target.value)}>{terminals.map((item) => <option key={item.id} value={item.id}>{label(item.id)}</option>)}</select></label>}
					{!workspaceMode && <fieldset><legend>Session context</legend><label><input type="radio" name="ai-context" checked={contextMode === 'workspace_only'} onChange={() => setContextMode('workspace_only')} /> Workspace only — start with a free prompt</label><label><input type="radio" name="ai-context" checked={contextMode === 'card_context'} disabled={!eligibility.cardContextAvailable} aria-describedby="card-context-readiness" onChange={() => setContextMode('card_context')} /> Selected card — provide its path and related documents</label></fieldset>}
					{contextMode === 'workspace_only' && <p className="eligibility-ready">No card context will be injected. The AI opens at the workspace root so you can manually reference any relevant file or directory.</p>}
					{contextMode === 'card_context' && <p id="card-context-readiness" className={eligibility.cardContextAvailable ? 'eligibility-ready' : 'eligibility-blocked'}>{eligibility.cardContextAvailable ? 'The selected card path will be provided as context. The AI will read relevant documents from that path and wait for your request.' : `Card context unavailable: ${eligibility.missing.join(', ') || 'the card is not available in the working tree'}.`}</p>}
					{!e2eMode && <label>Prompt preset<select aria-label="AI prompt" value={presetId} onChange={(event) => handlePresetChange(event.target.value)}>
						{presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
						<option value="">Free prompt</option>
					</select></label>}
					<div className="ai-launch-prompt-field">
						<div className="ai-launch-prompt-heading"><span>Prompt</span>{!e2eMode && <label className="ai-launch-check"><input type="checkbox" checked={includeJiraDescription} onChange={(event) => setIncludeJiraDescription(event.target.checked)} /> <span><Ticket size={14} /> Fetch Jira ticket description into prompt</span></label>}</div>
						<textarea aria-label="Prompt" rows={4} value={promptDraft} disabled={e2eMode} onChange={(event) => { setPromptDraft(event.target.value); setPromptDirty(true); }} placeholder="Tell the AI what to do with this item." />
					</div>
					{jiraPromptLoading && <p className="eligibility-ready" role="status">Fetching Jira ticket description...</p>}
					{jiraPromptError && <p className="eligibility-blocked">{jiraPromptError}</p>}
					{providerCatalogError && <p className="eligibility-blocked">{providerCatalogError}</p>}
					{e2eMode ? requiredE2ESkill
						? <p className="eligibility-ready">Required skill ready: <code>{requiredE2ESkill.name}</code></p>
						: providerCatalog && <p className="eligibility-blocked">This provider does not expose the required <code>e2e-testing</code> skill for this workspace. Add or enable it in the provider configuration before launching.</p>
						: <CapabilitySection title="Skills" items={providerCatalog?.skills ?? []} selected={selectedSkills} onToggle={(id) => toggleSelection(setSelectedSkills, id)} onSelect={(ids) => selectCapabilities(setSelectedSkills, ids)} onClear={(ids) => clearCapabilities(setSelectedSkills, ids)} />}
					<CapabilitySection title="Agents" items={providerCatalog?.agents ?? []} selected={selectedAgents} onToggle={(id) => toggleSelection(setSelectedAgents, id)} onSelect={(ids) => selectCapabilities(setSelectedAgents, ids)} onClear={(ids) => clearCapabilities(setSelectedAgents, ids)} />
					{!e2eMode && providerCatalog && providerCatalog.skills.length === 0 && providerCatalog.agents.length === 0 && <p className="eligibility-ready">No {label(provider)} workspace or global skills/agents were discovered for this item. Launch will continue without capability injection.</p>}
					{e2eMode && !e2eRunbook?.resultPath.trim() && <p className="eligibility-blocked">The runbook response does not include a safe result destination. Refresh coverage after the workspace is rescanned.</p>}
					{!eligibility.editable && contextMode !== 'workspace_only' && <p className="error">Card context requires an editable working-tree item.</p>}
					{(providers.length === 0 || (surface === 'external' && terminals.length === 0)) && <p className="error">Enable and detect the tools required for this session in Settings.</p>}
				</div>}
				<footer className="modal-actions"><button className="ghost" type="button" disabled={launching} onClick={onClose}>Cancel</button><button className="primary" type="button" disabled={!canLaunch} onClick={() => void launch()}>{launching ? 'Opening...' : 'Open session'}</button></footer>
			</section>
		</div></ModalLayer>
	);
}

function findE2ETestingSkill(skills: AICapabilityDescriptor[]): AICapabilityDescriptor | undefined {
	return skills.find((skill) => {
		const normalizedName = skill.name.trim().toLowerCase().replace(/[\s_]+/g, '-');
		const normalizedID = skill.id.trim().toLowerCase().replace(/[\s_]+/g, '-');
		const sourcePath = skill.sourcePath.trim().toLowerCase().replaceAll('\\', '/');
		return normalizedName === 'e2e-testing' || normalizedID === 'e2e-testing' || /(^|\/)e2e-testing(?:\/|\.|$)/.test(sourcePath);
	});
}

function CapabilitySection({ title, items, selected, onToggle, onSelect, onClear }: { title: string; items: AICapabilityDescriptor[]; selected: string[]; onToggle: (id: string) => void; onSelect: (ids: string[]) => void; onClear: (ids: string[]) => void }) {
	const [query, setQuery] = useState('');
	const [collapsed, setCollapsed] = useState(true);
	const [activeScope, setActiveScope] = useState<'workspace' | 'global'>('workspace');
	const normalizedQuery = query.trim().toLowerCase();
	const filteredItems = useMemo(() => items.filter((item) => {
		if (normalizedQuery === '') return true;
		const haystack = `${item.name} ${item.sourcePath} ${item.scope} ${item.provider}`.toLowerCase();
		return haystack.includes(normalizedQuery);
	}), [items, normalizedQuery]);
	const selectedVisible = filteredItems.filter((item) => selected.includes(item.id)).length;
	if (items.length === 0) return null;
	const workspaceItems = filteredItems.filter((item) => item.scope === 'workspace');
	const globalItems = filteredItems.filter((item) => item.scope !== 'workspace');
	const selectedItems = items.filter((item) => selected.includes(item.id));
	const scopeTabs: Array<{ id: 'workspace' | 'global'; title: string; icon: ReactNode; count: number; items: AICapabilityDescriptor[] }> = [
		{ id: 'workspace', title: 'Workspace', icon: <FolderTree size={14} />, count: workspaceItems.length, items: workspaceItems },
		{ id: 'global', title: 'Global', icon: <Globe2 size={14} />, count: globalItems.length, items: globalItems }
	];
	const currentScope = scopeTabs.find((tab) => tab.id === activeScope) ?? scopeTabs[0];
	return <fieldset className={`ai-launch-capabilities${collapsed ? ' collapsed' : ''}`}><legend>{title}</legend>
		<div className="ai-launch-capability-heading">
			<button className="ai-launch-capability-toggle" type="button" aria-expanded={!collapsed} aria-controls={`ai-launch-capabilities-${title.toLowerCase()}`} onClick={() => setCollapsed((current) => !current)}>
				<span>{collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}{title}</span>
			</button>
			{selectedItems.length > 0 && <div className="ai-launch-selected-badges" aria-label={`Selected ${title.toLowerCase()}`}>{selectedItems.map((item) => <button key={item.id} className="ai-launch-selected-badge" type="button" title={`Remove ${item.name}`} aria-label={`Remove ${item.name}`} onClick={() => onToggle(item.id)}>{item.name}<X size={12} /></button>)}</div>}
		</div>
		{!collapsed && <div id={`ai-launch-capabilities-${title.toLowerCase()}`} className="ai-launch-capability-body">
			<div className="ai-launch-capability-tabs" role="tablist" aria-label={`${title} source scope`}>
				{scopeTabs.map((tab) => <button key={tab.id} type="button" role="tab" aria-selected={activeScope === tab.id} className={activeScope === tab.id ? 'active' : ''} onClick={() => setActiveScope(tab.id)}><span>{tab.icon}{tab.title}</span><small>{tab.count}</small></button>)}
			</div>
			<CapabilityScopeGroup title={currentScope.title} capabilityTitle={title} items={currentScope.items} selected={selected} onToggle={onToggle} onSelect={onSelect} onClear={onClear} query={query} onQueryChange={setQuery} filterStatus={normalizedQuery !== '' ? `${selectedVisible} of ${filteredItems.length} matching ${title.toLowerCase()} selected` : ''} />
		</div>}
	</fieldset>;
}

function CapabilityScopeGroup({ title, capabilityTitle, items, selected, onToggle, onSelect, onClear, query, onQueryChange, filterStatus }: { title: string; capabilityTitle: string; items: AICapabilityDescriptor[]; selected: string[]; onToggle: (id: string) => void; onSelect: (ids: string[]) => void; onClear: (ids: string[]) => void; query: string; onQueryChange: (value: string) => void; filterStatus: string }) {
	const [expanded, setExpanded] = useState(false);
	const defaultVisibleCount = 6;
	const visibleItems = expanded ? items : items.slice(0, defaultVisibleCount);
	const hiddenCount = Math.max(0, items.length - visibleItems.length);
	const hasOverflow = items.length > defaultVisibleCount;
	const selectedIds = items.filter((item) => selected.includes(item.id)).map((item) => item.id);
	const allSelected = items.length > 0 && selectedIds.length === items.length;
	const someSelected = selectedIds.length > 0 && !allSelected;
	if (items.length === 0) return <section className="ai-launch-capability-group ai-launch-capability-group-empty"><div className="ai-launch-capability-actions"><label className="ai-launch-capability-search"><Search size={14} /><input type="search" value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder={`Filter ${capabilityTitle.toLowerCase()} by name or path`} aria-label={`Filter ${capabilityTitle.toLowerCase()}`} /></label><button className="ghost" type="button" disabled>Select all</button><button className="ghost" type="button" disabled>Clear</button></div>{filterStatus && <p className="ai-launch-capability-filter-status">{filterStatus}</p>}<p>No {title.toLowerCase()} entries found.</p></section>;
	return <section className="ai-launch-capability-group"><div className="ai-launch-capability-actions"><label className="ai-launch-capability-search"><Search size={14} /><input type="search" value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder={`Filter ${capabilityTitle.toLowerCase()} by name or path`} aria-label={`Filter ${capabilityTitle.toLowerCase()}`} /></label><button className="ghost" type="button" disabled={allSelected} onClick={() => onSelect(items.map((item) => item.id))}>Select all</button><button className="ghost" type="button" disabled={!someSelected && !allSelected} onClick={() => onClear(selectedIds)}>Clear</button></div>{filterStatus && <p className="ai-launch-capability-filter-status">{filterStatus}</p>}<div className="ai-launch-capability-list">{visibleItems.map((item) => {
		const isSelected = selected.includes(item.id);
		return <label key={item.id} className={`ai-launch-capability-item${isSelected ? ' selected' : ''}`}><input type="checkbox" aria-label={item.name} checked={isSelected} onChange={() => onToggle(item.id)} /><span><span className="ai-launch-capability-topline"><strong title={item.name}>{item.name}</strong></span><code title={item.sourcePath}>{item.sourcePath}</code></span></label>;
	})}</div>{hasOverflow && <button className="ai-launch-capability-expand" type="button" onClick={() => setExpanded((current) => !current)}>{expanded ? 'Show less' : `Show ${hiddenCount} more`}</button>}</section>;
}

function toolOptions(templates: Record<string, { enabled: boolean }> | undefined, capabilities: AICapability[], kind: 'provider' | 'terminal') {
	return Object.keys(templates ?? {}).filter((id) => templates?.[id].enabled && capabilities.some((item) => item.kind === kind && item.id === id && item.detected)).map((id) => ({ id }));
}
