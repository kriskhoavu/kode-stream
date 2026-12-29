import { useId, useRef, type Ref } from 'react';
import { Folder, Plus, Trash2 } from 'lucide-react';
import type { HarnessSourceSettings } from '../../lib/types';
import { addFolder, cardState, folderNameProblem, patchFolder, removeFolder, type IntegrationsDraft, type SystemCard as Card } from './integrationsDraft';
import { lastLook } from './lastLook';
import { Part, SystemCard } from './SystemCard';
import { Switch } from './Switch';
import { useFocusAfter } from './useFocusAfter';

type Change = (change: (draft: IntegrationsDraft) => IntegrationsDraft) => void;

/** The folders of task files: one row for each folder, with its switch, the folder and its name. */
export function LocalFolderCard({ card, open, now, onToggle, onChange }: {
	card: Extract<Card, { system: 'local' }>;
	open: boolean;
	now: number;
	onToggle: () => void;
	onChange: Change;
}) {
	const { folders } = card;
	const switches = useRef<(HTMLInputElement | null)[]>([]);
	const focusAfter = useFocusAfter();
	// The button that removes a row goes with it. Focus moves to the switch of the row that takes its place, or of the last row.
	const remove = (index: number) => {
		onChange((draft) => removeFolder(draft, index));
		focusAfter(() => switches.current[Math.min(index, folders.length - 2)]);
	};
	const failed = folders.find((folder) => folder.enabled && folder.lastError);
	const on = folders.filter((folder) => folder.enabled).length;
	return (
		<SystemCard system="local" name="Local folder" mark={<Folder size={16} />} state={cardState(card)} open={open} onToggle={onToggle}
			facts={on > 1 ? `Markdown files as tasks, in ${on} folders` : 'Markdown files as tasks, inside this workspace'}>
			<Part name="Task intake" says="Where Headless finds tasks.">
				{failed && <p className="ig-alert" role="alert">{failed.lastError}</p>}
				{folders.map((folder, index) => (
					<FolderRow key={index} folder={folder} problem={folderNameProblem(folders, index)} removable={folders.length > 1} now={now}
						switchRef={(element) => { switches.current[index] = element; }}
						onChange={(patch) => onChange((draft) => patchFolder(draft, index, patch))} onRemove={() => remove(index)} />
				))}
				<p className="ig-muted ig-help">One Markdown file for each task. Its file name is the key, and its first heading is the title. A folder with a name starts each key with that name and a dot. Hand-off pushes the branch and opens no pull request.</p>
				<div><button type="button" className="ghost" onClick={() => onChange(addFolder)}><Plus size={15} aria-hidden="true" /> Add another folder</button></div>
			</Part>
		</SystemCard>
	);
}

function FolderRow({ folder, problem, removable, now, switchRef, onChange, onRemove }: { folder: HarnessSourceSettings; problem: string; removable: boolean; now: number; switchRef: Ref<HTMLInputElement>; onChange: (patch: Partial<HarnessSourceSettings>) => void; onRemove: () => void }) {
	const facts = useId();
	const shown = folder.name ? `${folder.query} (${folder.name})` : folder.query;
	return (
		<div className="ig-folder">
			<div className="ig-line">
				<span className="ig-grow"><Switch label="Find tasks in a folder" checked={folder.enabled} describedBy={facts} inputRef={switchRef} onChange={(enabled) => onChange({ enabled })} /></span>
				<span id={facts} className="ig-muted"><span className="sr-only">{shown}. </span>{folder.enabled ? lastLook(folder, now) : ''}</span>
				{removable && <button type="button" className="icon-button" aria-label={`Remove the folder ${shown}`} onClick={onRemove}><Trash2 size={15} aria-hidden="true" /></button>}
			</div>
			<div className="ig-fields">
				<label className="repo-field">Task folder (inside the workspace, or a full path)<input className="ig-mono" value={folder.query} onChange={(event) => onChange({ query: event.target.value })} /></label>
				<label className="repo-field">Name (starts each task key, empty for at most one folder)<input className="ig-mono" value={folder.name ?? ''} placeholder="No name" onChange={(event) => onChange({ name: event.target.value.trim() || undefined })} /></label>
			</div>
			{problem && <p className="ig-alert" role="alert">{problem}</p>}
		</div>
	);
}
