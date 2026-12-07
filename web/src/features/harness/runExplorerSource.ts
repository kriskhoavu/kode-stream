import type { GitChangeStatus } from '../../lib/types';
import type { ExplorerSource } from '../workstream-explorer/explorerSource';
import type { HarnessClient } from './harnessClient';

const changeStatus: Record<string, GitChangeStatus> = { A: 'added', M: 'modified', D: 'deleted', added: 'added', modified: 'modified', deleted: 'deleted' };

// runExplorerSource reads a headless run's own copy: its worktree while it is there, then its branch.
export function runExplorerSource(client: HarnessClient, runId: string, version: string): ExplorerSource | undefined {
	const { runTree, runFile, runFileDiff } = client;
	if (!runTree || !runFile) return undefined;
	return {
		key: `run:${runId}`,
		version,
		tree: async (workspaceId, path, signal) => {
			const tree = await runTree(runId, path, signal);
			return {
				workspaceId,
				path,
				hiddenCount: 0,
				entries: tree.entries.map((entry) => ({ id: entry.path, name: entry.name, path: entry.path, type: entry.type, hasChildren: entry.type === 'directory', ignored: false, hidden: false, sizeBytes: entry.size, editable: false }))
			};
		},
		file: (path) => runFile(runId, path).then((file) => ({ ...file, editable: false })),
		diff: async (path) => {
			if (!runFileDiff) return '';
			try {
				return (await runFileDiff(runId, path)).diff;
			} catch {
				return '';
			}
		},
		gitStates: async (signal) => (await client.runChanges(runId, signal)).files.map((file) => ({ path: file.path, status: changeStatus[file.status] ?? 'modified', staged: false, conflict: false }))
	};
}
