import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../shared/api';
import type { FileContent, FileNode } from '../../lib/types';
import { snapshotExplorerSource } from './snapshotExplorerSource';

const files: FileNode[] = [
	{ id: 'f-readme', name: 'README.md', path: 'README.md', type: 'file' },
	{ id: 'd-notes', name: 'notes', path: 'notes', type: 'directory', children: [{ id: 'f-risk', name: 'risk.md', path: 'notes/risk.md', type: 'file' }] },
	{ id: 'f-plan', name: 'implementation-plan.md', path: 'implementation-plan.md', type: 'file' }
];
const plan = { id: 'item-1', commit: 'abc123', itemPath: 'plans/platform/PM-012/' };

describe('snapshotExplorerSource', () => {
	afterEach(() => vi.restoreAllMocks());

	it('lists the plan folder at its commit, folders first, and only the way down to it from above', async () => {
		const read = vi.spyOn(api, 'files').mockResolvedValue(files);
		const source = snapshotExplorerSource(plan);
		expect(source.key).toBe('snapshot:item-1:abc123');
		const names = async (path: string) => (await source.tree('ws-1', path)).entries.map((entry) => `${entry.type === 'directory' ? 'dir' : 'file'} ${entry.path}`);
		expect(await names('')).toEqual(['dir plans']);
		expect(await names('plans')).toEqual(['dir plans/platform']);
		expect(await names('plans/platform')).toEqual(['dir plans/platform/PM-012']);
		expect(await names('plans/platform/PM-012')).toEqual(['dir plans/platform/PM-012/notes', 'file plans/platform/PM-012/implementation-plan.md', 'file plans/platform/PM-012/README.md']);
		expect(await names('plans/platform/PM-012/notes')).toEqual(['file plans/platform/PM-012/notes/risk.md']);
		expect(await names('docs')).toEqual([]);
		expect((await source.tree('ws-1', 'plans/platform/PM-012')).entries.every((entry) => !entry.editable)).toBe(true);
		// The plan's files are read once, at the commit.
		expect(read).toHaveBeenCalledTimes(1);
		expect(read.mock.calls[0].slice(0, 2)).toEqual(['item-1', 'abc123']);
	});

	it('reads a file of the plan at the commit, read only, and has no diff and no git state', async () => {
		vi.spyOn(api, 'files').mockResolvedValue(files);
		const file = vi.spyOn(api, 'file').mockResolvedValue({ id: 'f-risk', path: 'notes/risk.md', content: '# Risk', editable: true } as FileContent);
		const source = snapshotExplorerSource(plan);
		expect(await source.file('plans/platform/PM-012/notes/risk.md')).toMatchObject({ path: 'plans/platform/PM-012/notes/risk.md', content: '# Risk', editable: false });
		expect(file).toHaveBeenCalledWith('item-1', 'f-risk', 'abc123');
		await expect(source.file('plans/platform/PM-012/missing.md')).rejects.toThrow('is not in this plan');
		expect(await source.diff('plans/platform/PM-012/README.md')).toBe('');
		expect(await source.gitStates()).toEqual([]);
	});
});
