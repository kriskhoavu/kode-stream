import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { RuntimeContext } from '../../lib/types';
import { openRuntimeContext } from '../../app/runtimeCapabilities';
import { markRemoteActivitySeen, remoteActivityUnseen, useRemoteNotice } from './remoteNotice';

const context = (remoteAccess: RuntimeContext['remoteAccess'], remote = false): RuntimeContext => ({ ...openRuntimeContext, remote, remoteAccess });

describe('the remote notice', () => {
  beforeEach(() => localStorage.clear());

  it('shows for activity the owner has not seen', () => {
    expect(remoteActivityUnseen(undefined)).toBe(false);
    expect(remoteActivityUnseen('not a time')).toBe(false);
    expect(remoteActivityUnseen('2026-01-01T10:00:00Z')).toBe(true);
    markRemoteActivitySeen(new Date('2026-01-01T10:05:00Z'));
    expect(remoteActivityUnseen('2026-01-01T10:00:00Z')).toBe(false);
    expect(remoteActivityUnseen('2026-01-01T10:06:00Z')).toBe(true);
  });

  it('goes when the owner opens Settings, Remote access, and comes back for newer activity', () => {
    const { result, rerender } = renderHook(({ at }) => useRemoteNotice(context({ on: true, activityAt: at })), { initialProps: { at: '2026-01-01T10:00:00Z' } });
    expect(result.current).toBe(true);
    act(() => markRemoteActivitySeen(new Date('2026-01-01T10:05:00Z')));
    expect(result.current).toBe(false);
    rerender({ at: '2026-01-01T11:00:00Z' });
    expect(result.current).toBe(true);
  });

  it('never shows without activity or in a remote session', () => {
    expect(renderHook(() => useRemoteNotice(context({ on: true }))).result.current).toBe(false);
    expect(renderHook(() => useRemoteNotice(context(undefined))).result.current).toBe(false);
    expect(renderHook(() => useRemoteNotice(context({ on: true, activityAt: '2026-01-01T10:00:00Z' }, true))).result.current).toBe(false);
  });
});
