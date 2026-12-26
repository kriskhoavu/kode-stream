import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HarnessTask } from '../../lib/types';
import { apiHarnessClient, type HarnessClient } from './harnessClient';
import { initialHarnessState } from './harnessState';
import { onHarnessMoved } from './moved';
import { status, task } from './testData';
import { useHarness } from './useHarness';

let client: HarnessClient;
let tasks: HarnessTask[];
beforeEach(() => {
	tasks = [task('A')];
	client = {
		...apiHarnessClient,
		status: vi.fn(async () => status()), tasks: vi.fn(async () => tasks), runs: vi.fn(async () => []), approvals: vi.fn(async () => []),
		cost: vi.fn(async () => { throw new Error('none'); }), run: vi.fn(async () => { throw new Error('none'); })
	};
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve)); });
const reads = () => [client.status, client.tasks, client.runs, client.approvals, client.cost].map((read) => vi.mocked(read).mock.calls.length);

describe('useHarness', () => {
	it('reads once for every part of the app, which all see one state', async () => {
		const readers = [1, 2, 3, 4].map(() => renderHook(() => useHarness(client)));
		await settle();
		expect(reads()).toEqual([1, 1, 1, 1, 1]);
		for (const { result } of readers) expect(result.current.state).toBe(readers[0].result.current.state);
		act(() => readers[0].result.current.dispatch({ type: 'task.saved', task: task('A', { title: 'Renamed' }) }));
		for (const { result } of readers) expect(result.current.state.tasks['task-A'].title).toBe('Renamed');
		await act(async () => { await Promise.all(readers.flatMap(({ result }) => [result.current.refresh(), result.current.loadRun('run-1')])); });
		expect(reads()).toEqual([2, 2, 2, 2, 2]);
		expect(client.run).toHaveBeenCalledTimes(1);
	});

	it('holds nothing after the last reader leaves, also when an answer comes later', async () => {
		const first = renderHook(() => useHarness(client));
		const second = renderHook(() => useHarness(client));
		await settle();
		first.unmount();
		await settle();
		expect(second.result.current.state.loaded).toBe(true);
		let answer = (_tasks: HarnessTask[]) => {};
		vi.mocked(client.tasks).mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
		void second.result.current.refresh();
		const { dispatch } = second.result.current;
		second.unmount();
		await settle();
		answer([task('B')]);
		dispatch({ type: 'task.saved', task: task('C') });
		await settle();
		vi.mocked(client.status).mockImplementation(() => new Promise(() => undefined));
		expect(renderHook(() => useHarness(client)).result.current.state).toBe(initialHarnessState);
	});

	it('reads again for a part that opens later only where no feed keeps the snapshot', async () => {
		const { result } = renderHook(() => useHarness(client));
		await settle();
		renderHook(() => useHarness(client));
		await settle();
		expect(reads()).toEqual([2, 2, 2, 2, 2]);
		act(() => result.current.dispatch({ type: 'connection', connection: 'live' }));
		renderHook(() => useHarness(client));
		await settle();
		expect(reads()).toEqual([2, 2, 2, 2, 2]);
	});

	it('neither reads nor shows anything while it is off', async () => {
		const off = renderHook(() => useHarness(client, false));
		await settle();
		expect(reads()).toEqual([0, 0, 0, 0, 0]);
		renderHook(() => useHarness(client));
		await settle();
		expect(off.result.current.state).toBe(initialHarnessState);
	});

	it('says once that a run or a gate moved, however many parts of the app read it', async () => {
		const moved = vi.fn();
		const stop = onHarnessMoved(moved);
		const readers = [1, 2, 3].map(() => renderHook(() => useHarness(client)));
		await settle();
		expect(moved).not.toHaveBeenCalled();
		act(() => readers[0].result.current.dispatch({ type: 'task.saved', task: task('B') }));
		expect(moved).toHaveBeenCalledTimes(1);
		stop();
	});

	it('keeps the reason of a change that failed when another part reads the snapshot meanwhile, and says what it is about', async () => {
		client.start = vi.fn(async () => { throw new Error('no'); });
		const reader = renderHook(() => useHarness(client));
		await settle();
		const answers: (() => void)[] = [];
		vi.mocked(client.tasks).mockImplementation(() => new Promise((resolve) => { answers.push(() => resolve(tasks)); }));
		void reader.result.current.start(task('A'));
		await settle();
		void reader.result.current.refresh();
		await settle();
		for (const answer of answers) { answer(); await settle(); }
		expect(answers).toHaveLength(2);
		expect(reader.result.current.state).toMatchObject({ error: 'The change was not saved.', errorAbout: 'task-A' });
	});

	it('gives a card that comes back after its task was removed a new task', async () => {
		client.createTask = vi.fn(async () => task('A'));
		const { result } = renderHook(() => useHarness(client));
		await settle();
		const input = { workspaceId: 'w1', key: 'A' } as Parameters<typeof result.current.createTask>[0];
		vi.mocked(client.createTask).mockRejectedValueOnce(new Error('lost'));
		await act(async () => { await result.current.createTask(input).catch(() => undefined); await result.current.createTask(input); await result.current.createTask(input); });
		const [lost, again, later] = vi.mocked(client.createTask).mock.calls.map(([sent]) => sent.idempotencyKey);
		expect(again).toBe(lost);
		expect(later).not.toBe(lost);
	});
});
