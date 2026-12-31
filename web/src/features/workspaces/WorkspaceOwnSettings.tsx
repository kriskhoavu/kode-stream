import { Save } from 'lucide-react';
import type { AISettings, WorkspaceConfig } from '../../lib/types';
import { providerFor } from '../../lib/types';
import { useAISettings } from '../ai-settings/useAISettings';
import { HarnessSettingsSection } from '../workstream/HarnessSettingsSection';
import '../harness/harness.css';

// The workspace's provider, its harness choices, and its models and role skills, on one page.
export function WorkspaceOwnSettings({ workspace }: { workspace: WorkspaceConfig }) {
	const ai = useAISettings();
	return (
		<section className="settings-page workspace-own-settings">
			<section className="settings-section ai-settings-section">
				<header>
					<div>
						<span className="settings-group-label">Local AI tools</span>
						<h2>Provider in this workspace</h2>
						<p>The tool a new session in {workspace.name} starts with. Executables and terminals are set once for this machine, under Settings.</p>
					</div>
				</header>
				{ai.loading && !ai.settings && <p role="status">Loading the AI settings…</p>}
				{ai.settings && (
					<>
						<label className="settings-toggle-row">
							<span><strong>Provider here</strong><small>A workspace starts with Claude until you choose another.</small></span>
							<select aria-label="Provider here" value={providerFor(ai.settings, workspace.id)} onChange={(event) => {
								ai.setSettings({ ...(ai.settings as AISettings), workspaceProviders: { ...(ai.settings?.workspaceProviders ?? {}), [workspace.id]: event.target.value } });
							}}>
								{Object.entries(ai.settings.providers).filter(([id, template]) => template.enabled || id === providerFor(ai.settings as AISettings, workspace.id)).map(([id]) => <option key={id} value={id}>{id}</option>)}
							</select>
						</label>
						<div className="settings-actions">
							{ai.saved && <span role="status">Provider saved.</span>}
							<button className="primary" type="button" onClick={() => void ai.save()} disabled={ai.saving}>
								<Save size={15} /> {ai.saving ? 'Saving...' : 'Save provider'}
							</button>
						</div>
					</>
				)}
				{ai.error && <p className="settings-error" role="alert">{ai.error}</p>}
			</section>
			<HarnessSettingsSection workspaceId={workspace.id} />
		</section>
	);
}
