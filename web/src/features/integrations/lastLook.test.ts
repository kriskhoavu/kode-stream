import { describe, expect, it } from 'vitest';
import type { HarnessSourceSettings } from '../../lib/types';
import { lastLook, lookFact } from './lastLook';

const now = Date.parse('2026-01-01T12:00:00Z');
const source = (patch: Partial<HarnessSourceSettings>): HarnessSourceSettings => ({ workspaceId: 'ws', kind: 'jira', enabled: true, query: '', ...patch });

describe('the last look of a source', () => {
	it('says when Headless looked and what it found', () => {
		const looked = source({ lastCheckedAt: '2026-01-01T11:57:00Z', lastFound: 2 });
		expect(lastLook(looked, now)).toBe('Looked 3 min ago · 2 new');
		expect(lookFact(looked, now)).toBe('2 new · 3 min ago');
	});

	it('says that Headless has not looked yet', () => {
		expect(lastLook(source({}), now)).toBe('Not looked yet');
		expect(lookFact(source({}), now)).toBe('not looked yet');
	});
});
