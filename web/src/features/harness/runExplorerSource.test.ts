import { describe, expect, it, vi } from 'vitest';
import type { HarnessClient } from './harnessClient';
import { runExplorerSource } from './runExplorerSource';

describe('runExplorerSource', () => {
	const client = (overrides: Partial<HarnessClient> = {}) => ({
		runChanges: vi.fn().mockResolvedValue({ files: [{ path: 'src/a.go', status: 'M' }, { path: 'b.md', status: 'A' }] }),
		runTree: vi.fn().mockResolvedValue({ path: 'src', branch: 'harness/PM-1', from: 'branch', entries: [{ name: 'a.go', path: 'src/a.go', type: 'file', size: 9 }, { name: 'pkg', path: 'src/pkg', type: 'directory', size: 0 }] }),
		runFile: vi.fn().mockResolvedValue({ id: 'a', path: 'src/a.go', content: 'package a', language: 'go', hash: 'h', kind: 'code', sizeBytes: 9, editable: true }),
		runFileDiff: vi.fn().mockRejectedValue(new Error('not changed')),
		...overrides
	}) as unknown as HarnessClient;

	it('reads the run copy as read-only explorer folders, files and changes', async () => {
		const harness = client();
		const source = runExplorerSource(harness, 'run-1', '3');
		expect(source?.key).toBe('run:run-1');
		expect(source?.version).toBe('3');
		const listing = await source!.tree('ws', 'src');
		expect(listing.entries).toEqual([
			expect.objectContaining({ path: 'src/a.go', type: 'file', hasChildren: false, editable: false }),
			expect.objectContaining({ path: 'src/pkg', type: 'directory', hasChildren: true })
		]);
		expect((await source!.file('src/a.go')).editable).toBe(false);
		expect(await source!.diff('src/a.go')).toBe('');
		expect(await source!.gitStates()).toEqual([
			{ path: 'src/a.go', status: 'modified', staged: false, conflict: false },
			{ path: 'b.md', status: 'added', staged: false, conflict: false }
		]);
	});

	it('is no source for a client that cannot read a run copy', () => {
		expect(runExplorerSource(client({ runTree: undefined }), 'run-1', '1')).toBeUndefined();
	});
});
