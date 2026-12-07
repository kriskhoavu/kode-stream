import type { FileContent, WorkspaceDirectoryListing, WorkspacePathGitState } from '../../lib/types';

// ExplorerSource is where the explorer reads from in place of the checkout, such as a headless run's own copy. A
// source is read only: the explorer offers no edit, rename, revert or search while it reads one.
export interface ExplorerSource {
	/** Names what the source reads. When it changes, the explorer drops what it read and the files it had open. */
	key: string;
	/** Changes when what it reads may have moved, so the explorer reads its folders again. */
	version?: string;
	tree(workspaceId: string, path: string, signal?: AbortSignal): Promise<WorkspaceDirectoryListing>;
	file(path: string): Promise<FileContent>;
	/** The file's diff against where the source started, empty when it did not change. */
	diff(path: string): Promise<string>;
	gitStates(signal?: AbortSignal): Promise<WorkspacePathGitState[]>;
}
