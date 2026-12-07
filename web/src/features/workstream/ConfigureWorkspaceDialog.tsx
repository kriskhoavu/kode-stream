import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { ArrowLeftRight, Save, SlidersHorizontal, X } from 'lucide-react';
import { ModalLayer } from '../../components/ModalLayer';
import { useModalDialog } from '../../components/overlay';
import { useBodyScrollLock } from '../../components/useBodyScrollLock';
import { sourcesShownIn, workspaceSources } from '../../lib/sources';
import { api } from '../../shared/api';
import type { HarnessStatus, SourceStructureSettings, StorageStatus, WorkspaceConfig } from '../../lib/types';
import { notifyReliabilityChanged } from '../reliability/hooks';
import { canonicalSourceSettingsCard } from '../workspaces/sourceSettingsEditor';
import { applySourceItemsProposal, clearSourceItemsProposal, sourceItemsEditorFromResult, SourceStructurePreviewTable, SourceStructureProposalList, UNSORTED_SELECTION_ID, updateSourceItemsPreviewField, type SourceItemsEditorState } from '../workspaces/sourceStructureEditor';
import { WorkspaceOwnSettings } from '../workspaces/WorkspaceOwnSettings';
import { workspaceInputWithSources } from '../workspaces/workspaceDraft';
import { useWorkspaceGuard } from './useWorkspaceGuard';
import './configureWorkspace.css';

export type ConfigureSection = 'sources' | 'harness';
// A Workstream source with no plan branches of its own reads these. The server holds the same default.
const defaultPlanBranches = ['harness/*', 'feature/*'];
const sections: { id: ConfigureSection; label: string }[] = [{ id: 'sources', label: 'Sources' }, { id: 'harness', label: 'AI & Headless' }];

// One dialog configures a workspace: its plan sources and plan branches, and its AI tools and harness.
export function ConfigureWorkspaceDialog({ workspace, section: initialSection, initialDirectory, harnessStatus, onClose, onSaved }: {
	workspace: WorkspaceConfig;
	section: ConfigureSection;
	initialDirectory: string;
	harnessStatus?: HarnessStatus;
	onClose: () => void;
	onSaved: (message: string, done: boolean) => Promise<void> | void;
}) {
	const [section, setSection] = useState<ConfigureSection>(initialSection);
	const [saving, setSaving] = useState(false);
	const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
	const dialog = useModalDialog(onClose, !saving);
	useBodyScrollLock();
	const hosted = workspace.accessMode === 'hosted';
	const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
		if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
		event.preventDefault();
		const next = (index + (event.key === 'ArrowRight' ? 1 : sections.length - 1)) % sections.length;
		setSection(sections[next].id);
		tabRefs.current[next]?.focus();
	};
	return (
		<ModalLayer><div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
			<div ref={dialog.ref as RefObject<HTMLDivElement>} className="modal-panel configure-workspace-modal" role="dialog" aria-modal="true" aria-label="Configure workspace">
				<header>
					<div>
						<h2>Configure workspace</h2>
						<span>{workspace.name}</span>
					</div>
					<button data-autofocus className="icon-button" type="button" onClick={() => onClose()} disabled={saving} aria-label="Close configure workspace">
						<X size={16} />
					</button>
				</header>
				<div className="hx-tabs" role="tablist" aria-label="Configure workspace sections">
					{sections.map((item, index) => (
						<button key={item.id} ref={(element) => { tabRefs.current[index] = element; }} type="button" role="tab" aria-selected={section === item.id} tabIndex={section === item.id ? 0 : -1} className={section === item.id ? 'on' : undefined} disabled={saving} onClick={() => setSection(item.id)} onKeyDown={(event) => onTabKey(event, index)}>{item.label}</button>
					))}
				</div>
				{hosted && <p className="configure-readonly-note" role="note">This workspace is declared in the server's workspaces file. Change its declared settings there and restart Kode Stream.</p>}
				{section === 'sources' && (hosted
					? <HostedSources workspace={workspace} />
					: <SourcesSection workspace={workspace} initialDirectory={initialDirectory} saving={saving} setSaving={setSaving} onClose={onClose} onSaved={onSaved} />)}
				{section === 'harness' && <>
					{harnessStatus && harnessStatus.mode === 'local' && !harnessStatus.storageSupported && <HarnessStorageNotice />}
					<WorkspaceOwnSettings workspace={workspace} />
				</>}
			</div>
		</div></ModalLayer>
	);
}

function HostedSources({ workspace }: { workspace: WorkspaceConfig }) {
	return (
		<section className="configure-sources" aria-label="Sources">
			<dl className="configure-hosted-sources">
				{workspaceSources(workspace).filter((source) => source.shownIn.includes('workstream')).map((source) => (
					<div key={source.path}><dt>{source.path}</dt><dd>Plan branches: {planBranchesText(source.planBranches ?? defaultPlanBranches) || 'the checkout only'}</dd></div>
				))}
			</dl>
		</section>
	);
}

function SourcesSection({ workspace, initialDirectory, saving, setSaving, onClose, onSaved }: {
	workspace: WorkspaceConfig;
	initialDirectory: string;
	saving: boolean;
	setSaving: (saving: boolean) => void;
	onClose: () => void;
	onSaved: (message: string, done: boolean) => Promise<void> | void;
}) {
	const [loading, setLoading] = useState(false);
	const [directory, setDirectory] = useState('');
	const [error, setError] = useState('');
	const [editor, setEditor] = useState<SourceItemsEditorState | null>(null);
	const track = useWorkspaceGuard(workspace.id);
	const directories = sourcesShownIn(workspace, 'workstream');

	const load = async (next: string) => {
		const active = track(workspace.id);
		setLoading(true);
		setError('');
		setDirectory(next);
		try {
			const result = await api.sourceStructure(workspace.id, next);
			if (!active()) return;
			setEditor(sourceItemsEditorFromResult(workspace, next, result));
		} catch (err) {
			if (!active()) return;
			setEditor(null);
			setError(err instanceof Error ? err.message : 'Source settings failed to load');
		} finally {
			if (active()) setLoading(false);
		}
	};

	// eslint-disable-next-line react-hooks/exhaustive-deps -- the first load only; a change of source reloads through its picker
	useEffect(() => { if (initialDirectory) void load(initialDirectory); }, []);

	const save = async () => {
		if (!editor) return;
		setSaving(true);
		setError('');
		try {
			let message: string;
			if (editor.selectedProposalId === UNSORTED_SELECTION_ID) {
				if (editor.exists) {
					await api.resetSourceStructure(editor.workspace.id, editor.directory);
					message = 'Source structure reset';
				} else {
					const result = await api.scan(editor.workspace.id);
					message = `${result.itemCount} items indexed`;
				}
			} else {
				const settings: SourceStructureSettings = {
					version: 1,
					cards: [canonicalSourceSettingsCard(editor.card), ...editor.cards.slice(1).map(canonicalSourceSettingsCard)]
				};
				await api.saveSourceStructure(editor.workspace.id, editor.directory, settings);
				message = 'Source structure saved';
			}
			notifyReliabilityChanged();
			await onSaved(message, true);
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Source settings failed to save');
		} finally {
			setSaving(false);
		}
	};

	const reset = async () => {
		if (!editor) return;
		const confirmed = window.confirm(`Reset Source Items for ${editor.directory}? This removes the source's rules and scans the source again.`);
		if (!confirmed) return;
		setSaving(true);
		setError('');
		try {
			const result = await api.resetSourceStructure(editor.workspace.id, editor.directory);
			notifyReliabilityChanged();
			setEditor(sourceItemsEditorFromResult(editor.workspace, editor.directory, result));
			await onSaved('Source structure reset', false);
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Source settings failed to reset');
		} finally {
			setSaving(false);
		}
	};

	if (directories.length === 0) {
		return <section className="configure-sources" aria-label="Sources"><p className="modal-help">This workspace shows no source on the board. Add one under Workspaces.</p></section>;
	}

	return (
		<section className="configure-sources" aria-label="Sources">
			{directories.length > 1 && (
				<label className="repo-field">
					Source
					<select value={directory} onChange={(event) => void load(event.target.value)} disabled={loading || saving}>
						{directories.map((item) => <option key={item} value={item}>{item}</option>)}
					</select>
				</label>
			)}
			{directory && <PlanBranchesField key={directory} workspace={workspace} directory={directory} saving={saving} setSaving={setSaving} onSaved={onSaved} />}
			<h3 className="configure-heading">Plan folders</h3>
			<p className="modal-help">Define how {directory || 'this source'} splits into board items.</p>
			{loading && <span className="reliability-muted">Loading source settings...</span>}
			{!loading && error && <span className="error">{error}</span>}
			{!loading && editor && (
				<>
					{!editor.exists && editor.mode === 'structured' && (
						<div className="metadata-callout source-structure-supported">
							<strong>Built-in structure detected</strong>
							<span>This source already follows a supported item layout. Saving here creates an optional override.</span>
						</div>
					)}
					{!editor.exists && editor.mode !== 'structured' && (
						<div className="metadata-callout">
							<strong>No settings file yet</strong>
							<span>Saving adds this source's rules to <code>.kode-stream/workspace-settings.yaml</code>.</span>
						</div>
					)}
					{editor.warnings.length > 0 && (
						<div className="plan-warnings">
							<h3>Warnings</h3>
							{editor.warnings.map((warning) => <p key={warning}>{warning}</p>)}
						</div>
					)}
					<SourceStructureProposalList
						proposals={editor.proposals}
						selectedProposalId={editor.selectedProposalId}
						onSelect={(proposal) => applySourceItemsProposal(setEditor, proposal)}
						onClear={() => clearSourceItemsProposal(setEditor)}
					/>
					<SourceStructurePreviewTable
						preview={editor.preview}
						onChangeField={(path, field, value) => updateSourceItemsPreviewField(setEditor, path, field, value)}
					/>
				</>
			)}
			<footer className="modal-actions">
				{editor?.exists && (
					<button className="secondary danger" type="button" onClick={() => void reset()} disabled={saving || loading}>
						Reset config
					</button>
				)}
				<button className="secondary" type="button" onClick={() => onClose()} disabled={saving}>Cancel</button>
				<button className="primary" type="button" onClick={() => void save()} disabled={saving || loading || !editor}>
					<SlidersHorizontal size={15} />
					{saving ? 'Saving...' : editor?.selectedProposalId === UNSORTED_SELECTION_ID ? 'Scan Unsorted' : 'Save and Scan'}
				</button>
			</footer>
		</section>
	);
}

function planBranchesText(patterns: string[] | undefined): string {
	return (patterns ?? []).join(', ');
}

function parsePlanBranches(text: string): string[] {
	return text.split(/[\s,]+/).map((pattern) => pattern.trim()).filter(Boolean);
}


// The branches whose plans the board shows beside the checkout. Saved on the workspace's source.
function PlanBranchesField({ workspace, directory, saving, setSaving, onSaved }: {
	workspace: WorkspaceConfig;
	directory: string;
	saving: boolean;
	setSaving: (saving: boolean) => void;
	onSaved: (message: string, done: boolean) => Promise<void> | void;
}) {
	const source = workspaceSources(workspace).find((item) => item.path === directory);
	const initial = planBranchesText(source?.planBranches ?? defaultPlanBranches);
	const [text, setText] = useState(initial);
	const [error, setError] = useState('');
	const save = async () => {
		setSaving(true);
		setError('');
		try {
			const sources = workspaceSources(workspace).map((item) => item.path === directory ? { ...item, planBranches: parsePlanBranches(text) } : item);
			await api.updateWorkspace(workspace.id, workspaceInputWithSources(workspace, sources));
			await onSaved('Plan branches saved', false);
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Plan branches failed to save');
		} finally {
			setSaving(false);
		}
	};
	return (
		<div className="configure-plan-branches">
			<label className="repo-field">
				Plan branches
				<input value={text} onChange={(event) => setText(event.target.value)} disabled={saving} placeholder="The checkout only" />
				<small>The board shows plans on these branches beside the checkout, local and on origin. * matches any characters. Leave it empty to read the checkout only.</small>
			</label>
			{error && <span className="error" role="alert">{error}</span>}
			<button className="secondary" type="button" onClick={() => void save()} disabled={saving || text.trim() === initial}>
				<Save size={15} /> Save plan branches
			</button>
		</div>
	);
}

// Headless keeps tickets and runs in SQLite or Postgres. Under a data directory it offers the copy into SQLite.
function HarnessStorageNotice() {
	const [status, setStatus] = useState<StorageStatus | null>(null);
	const [pending, setPending] = useState(false);
	const [message, setMessage] = useState('');
	const [error, setError] = useState('');
	useEffect(() => {
		const controller = new AbortController();
		api.storageStatus(controller.signal).then(setStatus).catch((caught) => { if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : 'Storage status failed to load'); });
		return () => controller.abort();
	}, []);
	const switchToSQLite = async () => {
		if (!window.confirm('Copy the data directory into SQLite and use SQLite after a restart? Kode Stream backs up SQLite first.')) return;
		setPending(true);
		setError('');
		try {
			await api.syncStorage('datadir_to_database');
			await api.saveStorageOption('database');
			setMessage('Copied into SQLite. Restart Kode Stream to use Headless.');
		} catch (caught) {
			setError(caught instanceof Error ? caught.message : 'The copy into SQLite failed');
		} finally {
			setPending(false);
		}
	};
	const offer = status?.storageOption === 'datadir' && status.storageDriver !== 'postgres';
	return (
		<div className="metadata-callout configure-storage-notice" role="note">
			<strong>Headless needs SQLite</strong>
			<span>Headless keeps tickets and runs in SQLite or Postgres. This Kode Stream stores its state in a data directory, so the board shows plans only. SQLite is one file in the data directory and needs no server.</span>
			{offer && !message && (
				<button className="secondary" type="button" onClick={() => void switchToSQLite()} disabled={pending}>
					<ArrowLeftRight size={15} /> {pending ? 'Copying…' : 'Copy into SQLite'}
				</button>
			)}
			{message && <span role="status">{message}</span>}
			{error && <span className="error" role="alert">{error}</span>}
		</div>
	);
}
