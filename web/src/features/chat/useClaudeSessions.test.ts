import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../shared/api';
import { claudeSession } from './testData';
import { useClaudeSessions } from './useClaudeSessions';
import { idlePollMs } from './useChats';

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

it('reads the list while someone sees it, and holds the last one after that', async () => {
	vi.useFakeTimers();
	const read = vi.spyOn(api, 'claudeSessions').mockResolvedValue([claudeSession('a')]);
	const hook = renderHook(({ enabled, seen }) => useClaudeSessions(enabled, seen), { initialProps: { enabled: false, seen: true } });
	const pass = () => act(async () => { await vi.advanceTimersByTimeAsync(idlePollMs); });
	await pass();
	hook.rerender({ enabled: true, seen: false });
	await pass();
	act(() => { document.dispatchEvent(new Event('visibilitychange')); });
	expect(read).not.toHaveBeenCalled();
	hook.rerender({ enabled: true, seen: true });
	expect(read).toHaveBeenCalledTimes(1);
	await pass();
	expect(read).toHaveBeenCalledTimes(2);
	act(() => { document.dispatchEvent(new Event('visibilitychange')); });
	expect(read).toHaveBeenCalledTimes(3);
	hook.rerender({ enabled: true, seen: false });
	await pass();
	expect(read).toHaveBeenCalledTimes(3);
	expect(hook.result.current).toHaveLength(1);
	hook.rerender({ enabled: false, seen: false });
	expect(hook.result.current).toBeUndefined();
});
