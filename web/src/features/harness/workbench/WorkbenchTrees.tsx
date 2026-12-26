import { useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { FileKindIcon, FolderKindIcon } from '../../../components/FileKindIcon';
import type { SessionChanges, SessionFile } from '../../../lib/types';
import { type WorkbenchKey, statusLetter, statusClass, type Loaded, type TreeDir } from './workbenchTypes';

export function buildTree(paths: string[], root = ''): TreeDir {
	const top: TreeDir = { name: '', dirs: [], files: [] };
	for (const path of paths) {
		const parts = path.slice(root.length).split('/');
		let node = top;
		parts.slice(0, -1).forEach((part) => {
			let next = node.dirs.find((dir) => dir.name === part);
			if (!next) { next = { name: part, dirs: [], files: [] }; node.dirs.push(next); }
			node = next;
		});
		node.files.push(path);
	}
	const squash = (dir: TreeDir): TreeDir => {
		let node = { ...dir, dirs: dir.dirs.map(squash) };
		while (node.files.length === 0 && node.dirs.length === 1 && node.name) {
			const only = node.dirs[0];
			node = { name: `${node.name}/${only.name}`, dirs: only.dirs, files: only.files };
		}
		return node;
	};
	return { ...top, dirs: top.dirs.map(squash) };
}

export function Tree({ dir, depth, prefix, active, row }: { dir: TreeDir; depth: number; prefix: string; active?: WorkbenchKey; row: (path: string, depth: number) => ReactNode }) {
	const [closed, setClosed] = useState<Record<string, boolean>>({});
	return (
		<>
			{dir.dirs.map((child) => {
				const id = `${prefix}${child.name}`;
				const isOpen = !closed[id];
				return (
					<div key={id} role="none">
						<div className="explorer-tree-row" role="treeitem" aria-expanded={isOpen} aria-level={depth + 1} aria-selected={false} style={{ '--explorer-depth': depth } as CSSProperties}>
							<button className="explorer-row-toggle" type="button" tabIndex={-1} aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${child.name}`} onClick={() => setClosed((current) => ({ ...current, [id]: isOpen }))}><ChevronRight className="explorer-chevron" size={14} aria-hidden="true" /></button>
							<button className="explorer-row-main" type="button" onClick={() => setClosed((current) => ({ ...current, [id]: isOpen }))}><FolderKindIcon open={isOpen} size={15} /><span className="explorer-row-label directory" title={child.name}>{child.name}</span></button>
						</div>
						{isOpen && <Tree dir={child} depth={depth + 1} prefix={`${id}/`} active={active} row={row} />}
					</div>
				);
			})}
			{dir.files.map((path) => <div key={path} role="none">{row(path, depth)}</div>)}
		</>
	);
}

export function FileRow({ path, depth, selected, additions, deletions, status, onOpen }: { path: string; depth: number; selected: boolean; additions?: number; deletions?: number; status?: string; onOpen: () => void }) {
	return (
		<div className={selected ? 'explorer-tree-row selected' : 'explorer-tree-row'} role="treeitem" aria-level={depth + 1} aria-selected={selected} style={{ '--explorer-depth': depth } as CSSProperties}>
			<button className="explorer-row-toggle" type="button" tabIndex={-1} disabled />
			<button className="explorer-row-main" type="button" title={path} onClick={onOpen}>
				<FileKindIcon name={path} size={15} />
				<span className="explorer-row-label file">{path.split('/').pop()}</span>
				{additions !== undefined ? <Delta additions={additions} deletions={deletions ?? 0} /> : <span className="hx-workbench-delta">{status && statusLetter[status] ? <span className={`hx-workbench-letter ${statusClass[statusLetter[status]]}`} title={statusClass[statusLetter[status]]}>{statusLetter[status]}</span> : null}</span>}
			</button>
		</div>
	);
}

export function Delta({ additions, deletions }: { additions: number; deletions: number }) {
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
