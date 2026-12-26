import { FileKindIcon } from '../../../components/FileKindIcon';
import type { SessionChanges, SessionFile } from '../../../lib/types';
import type { WorkbenchKey, Loaded } from './workbenchTypes';

function Delta({ additions, deletions }: { additions: number; deletions: number }) {
	return (
		<span className="hx-workbench-delta">
			{additions > 0 && <span className="hx-add">+{additions}</span>}
			{additions > 0 && deletions > 0 && ' '}
			{deletions > 0 && <span className="hx-del">−{deletions}</span>}
		</span>
	);
}

export function ChangesTree({ changes, files, active, onOpen }: { changes: Loaded<SessionChanges>; files: SessionFile[]; active?: WorkbenchKey; onOpen: (key: WorkbenchKey) => void }) {
	if (changes.error) return <p className="hx-banner" role="alert">{changes.error}</p>;
	if (!changes.value) return <p className="hx-workbench-empty" aria-busy="true">Reading the changes…</p>;
	if (changes.value.availability !== 'available') return <p className="hx-workbench-empty">This run's copy and branch are gone, so its changes cannot be read here.</p>;
	if (files.length === 0) return <p className="hx-workbench-empty">No code has changed yet.</p>;
	const counted = files as (SessionFile & { additions?: number; deletions?: number })[];
	return (
		<>
			{[...counted].sort((a, b) => a.path.localeCompare(b.path)).map((file) => {
				const key: WorkbenchKey = `file:${file.path}`;
				const slash = file.path.lastIndexOf('/');
				return (
					<div key={file.path} className={active === key ? 'explorer-tree-row hx-workbench-change selected' : 'explorer-tree-row hx-workbench-change'} role="treeitem" aria-selected={active === key}>
						<button className="explorer-row-main" type="button" title={file.path} onClick={() => onOpen(key)}>
							<FileKindIcon name={file.path} size={15} />
							<span className="hx-workbench-change-name">
								<span className="explorer-row-label file">{file.path.slice(slash + 1)}</span>
								{slash > 0 && <small dir="rtl"><bdi>{file.path.slice(0, slash)}</bdi></small>}
							</span>
							<Delta additions={file.additions ?? 0} deletions={file.deletions ?? 0} />
						</button>
					</div>
				);
			})}
		</>
	);
}
