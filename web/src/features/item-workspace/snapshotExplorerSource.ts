import { api } from '../../shared/api';
import type { FileNode, WorkspaceTreeEntry } from '../../lib/types';
import type { ExplorerSource } from '../workstream-explorer/explorerSource';

// snapshotExplorerSource reads a plan on another branch at its scanned commit. It holds the plan's folder alone: a
// folder above it lists only the way down to it, and nothing in it has a diff or a git state.
export function snapshotExplorerSource(plan: { id: string; commit?: string; itemPath?: string }): ExplorerSource {
	const commit = plan.commit ?? '';
	const root = trimSlashes(plan.itemPath ?? '');
	let read: Promise<FileNode[]> | undefined;
	const files = (signal?: AbortSignal) => {
		read ??= api.files(plan.id, commit, signal).catch((caught) => {
			read = undefined;
			throw caught;
		});
		return read;
	};
	const inRoot = (path: string) => (root ? `${root}/${path}` : path);
	const entryOf = (node: FileNode): WorkspaceTreeEntry => ({ id: inRoot(node.path), name: node.name, path: inRoot(node.path), type: node.type, hasChildren: node.type === 'directory', ignored: false, hidden: false, editable: false });
	return {
		key: `snapshot:${plan.id}:${commit}`,
		tree: async (workspaceId, path, signal) => {
			const at = trimSlashes(path);
			const listing = (entries: WorkspaceTreeEntry[]) => ({ workspaceId, path, hiddenCount: 0, entries });
			if (at !== root && root.startsWith(at ? `${at}/` : '')) {
				// Above the plan: the one folder that leads to it.
				const name = root.slice(at ? at.length + 1 : 0).split('/')[0];
				const next = at ? `${at}/${name}` : name;
				return listing([{ id: next, name, path: next, type: 'directory', hasChildren: true, ignored: false, hidden: false, editable: false }]);
			}
			if (at !== root && !at.startsWith(`${root}/`)) return listing([]);
			const inside = at === root ? '' : at.slice(root ? root.length + 1 : 0);
			const nodes = inside ? find(await files(signal), inside)?.children ?? [] : await files(signal);
			return listing([...nodes].sort(byKindThenName).map(entryOf));
		},
		file: async (path) => {
			const at = trimSlashes(path);
			const inside = root && at.startsWith(`${root}/`) ? at.slice(root.length + 1) : at;
			const node = find(await files(), inside);
			if (!node || node.type !== 'file') throw new Error(`${path} is not in this plan`);
			return { ...(await api.file(plan.id, node.id, commit)), path: at, editable: false };
		},
		diff: async () => '',
		gitStates: async () => []
	};
}

function find(nodes: FileNode[], path: string): FileNode | undefined {
	for (const node of nodes) {
		if (node.path === path) return node;
		if (node.type === 'directory' && path.startsWith(`${node.path}/`)) return find(node.children ?? [], path);
	}
	return undefined;
}

// Folders first, then names without regard to case, as the checkout's tree lists them.
function byKindThenName(a: FileNode, b: FileNode) {
	if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
	return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
}

function trimSlashes(path: string) {
	return path.replace(/^\/+|\/+$/g, '');
}
