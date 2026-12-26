import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { HarnessRunFileDiff } from '../../lib/types';
import { RunWorkbench } from './RunWorkbench';
import { buildTree } from './workbench/WorkbenchTrees';
import { createFixtureClient } from './fixture';

afterEach(cleanup);

describe('buildTree', () => {
	it('merges a folder that holds only one folder into one row, as the item page does', () => {
		const tree = buildTree(['article/app/src/A.java', 'article/app/src/B.java', 'salesapi/x/C.java']);
		expect(tree.dirs.map((dir) => dir.name)).toEqual(['article/app/src', 'salesapi/x']);
		expect(tree.dirs[0].files).toEqual(['article/app/src/A.java', 'article/app/src/B.java']);
	});
});

describe('RunWorkbench', () => {
	it('opens the first plan file on a tab, as a preview, and reads its diff only when asked', async () => {
		const client = createFixtureClient({ tickMs: 0, arrivalMs: 0 });
		const read = { changes: 0, diffs: 0 };
		const { runChanges } = client;
		client.runChanges = (...input) => { read.changes++; return runChanges.apply(client, input); };
		client.runFileDiff = async (_runId, path) => { read.diffs++; return { path, diff: '', from: 'branch', truncated: false } as HarnessRunFileDiff; };
		const plan = await client.runPlan!('run-pm-02');
		render(<RunWorkbench client={client} detail={await client.run('run-pm-02')} />);
		const tabs = await screen.findByLabelText('Open items');
		const first = await within(tabs).findByRole('button', { name: /^Close / });
		expect(within(tabs).getAllByRole('button', { name: /^Close / })).toHaveLength(1);
		expect(plan.files.map((file) => `Close ${file.path.split('/').pop()}`)).toContain(first.getAttribute('aria-label'));
		const views = screen.getByRole('tablist', { name: 'File view mode' });
		expect(within(views).getByRole('tab', { name: /Preview/ })).toHaveAttribute('aria-selected', 'true');
		// The page around the workbench shows the changes, so the workbench reads none.
		expect(read).toEqual({ changes: 0, diffs: 0 });
		fireEvent.click(within(views).getByRole('tab', { name: /Diff/ }));
		expect(within(views).getByRole('tab', { name: /Diff/ })).toHaveAttribute('aria-selected', 'true');
		expect(read.diffs).toBe(1);
	});

	it('says where to look once the last tab is closed', async () => {
		const client = createFixtureClient({ tickMs: 0, arrivalMs: 0 });
		render(<RunWorkbench client={client} detail={await client.run('run-pm-02')} />);
		fireEvent.click(await screen.findByRole('button', { name: /^Close / }));
		expect(screen.getByText('Click a step above to open what it made.')).toBeInTheDocument();
		expect(screen.queryByRole('tablist', { name: 'File view mode' })).toBeNull();
	});
});
