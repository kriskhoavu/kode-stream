import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePhases } from './usePhases';

afterEach(() => { vi.useRealTimers(); });

describe('usePhases', () => {
	it('polls the plan and changes the state only when the plan changed', async () => {
		vi.useFakeTimers();
		const plans = ['### Phase B1: One\n- [ ] a', '### Phase B1: One\n- [ ] a', '### Phase B1: One\n- [x] a'];
		const load = vi.fn(async () => plans.shift() ?? '### Phase B1: One\n- [x] a');
		const { result } = renderHook(() => usePhases('k', load, 1000));
		await act(async () => { await Promise.resolve(); });
		const first = result.current;
		expect(first.state === 'read' && first.phases[0].done).toBe(0);
		await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
		expect(result.current).toBe(first);
		await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
		expect(result.current.state === 'read' && result.current.phases[0].done).toBe(1);
		expect(load).toHaveBeenCalledTimes(3);
	});
});
