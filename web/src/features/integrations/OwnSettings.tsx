import { useState } from 'react';
import { KnowledgeRoots, KnowledgeSettingsFields, RuntimeSettingsFields } from '../workspaces/workspaceFields';
import type { IntegrationsDraft } from './integrationsDraft';
import { OwnSettingRow } from './OwnSettingRow';

type Row = 'knowledge' | 'runtime';

/** The group This workspace: Knowledge and Runtime, each a row that unfolds its fields in place. */
export function OwnSettings({ draft, onChange }: { draft: IntegrationsDraft; onChange: (change: (draft: IntegrationsDraft) => IntegrationsDraft) => void }) {
	const [open, setOpen] = useState<Partial<Record<Row, boolean>>>({});
	const toggle = (row: Row) => setOpen((current) => ({ ...current, [row]: !current[row] }));
	const { knowledge, runtime } = draft;
	const detects = knowledge.enabled !== false;
	return (
		<div className="ig-own">
			<OwnSettingRow name="Knowledge" open={Boolean(open.knowledge)} onToggle={() => toggle('knowledge')} facts={<>
				<span>{!detects ? 'Disabled' : knowledge.enrichExecutable?.trim() ? `Enabled · ${knowledge.enrichExecutable.trim()}` : 'Enabled · Enrichment not configured'}</span>
				<KnowledgeRoots workspaceId={draft.workspaceId} enabled={detects} />
			</>}>
				<KnowledgeSettingsFields value={knowledge} onChange={(value) => onChange((current) => ({ ...current, knowledge: value }))} />
			</OwnSettingRow>
			<OwnSettingRow name="Runtime and verification" open={Boolean(open.runtime)} onToggle={() => toggle('runtime')} facts={<span>{runtime ? `${runtime.type} · ${runtime.rebuildPolicy ?? 'changed-only'}` : 'Not configured'}</span>}>
				<RuntimeSettingsFields value={runtime} onChange={(value) => onChange((current) => ({ ...current, runtime: value }))} />
			</OwnSettingRow>
		</div>
	);
}
