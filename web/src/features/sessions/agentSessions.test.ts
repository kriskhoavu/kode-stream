import { describe, expect, it } from 'vitest';
import type { ClaudeTranscript } from '../../lib/types';
import { sessionGroup, transcriptPlan, type PlanRef } from './agentSessions';

const plans: PlanRef[] = [
	{ itemId: 'item-1', identifier: 'PM-1', title: 'Map search' },
	{ itemId: 'item-2', identifier: 'PM-12', title: 'Offer wizard' },
	{ itemId: 'item-3', identifier: 'offer-export', title: 'Offer export' },
];

function transcript(patch: Partial<ClaudeTranscript>): ClaudeTranscript {
	return { sessionId: 'conv-1', branch: 'main', startedAt: '', lastActiveAt: '', messages: 3, itemIds: [], ...patch };
}

describe('transcriptPlan', () => {
	it('takes the plan whose key the title or the branch names', () => {
		expect(transcriptPlan(transcript({ topic: 'PM-12 offer wizard', itemIds: ['item-1', 'item-3'] }), plans)?.itemId).toBe('item-2');
		expect(transcriptPlan(transcript({ branch: 'feature/PM-1-search', itemIds: ['item-3', 'item-2'] }), plans)?.itemId).toBe('item-1');
		expect(transcriptPlan(transcript({ topic: 'Look at pm-1 again' }), plans)?.itemId).toBe('item-1');
	});

	it('does not take a key that is only part of another', () => {
		expect(transcriptPlan(transcript({ topic: 'PM-123 later' }), plans)).toBeUndefined();
	});

	it('takes the one plan a conversation mentions', () => {
		expect(transcriptPlan(transcript({ topic: 'Build notification', itemIds: ['item-3'] }), plans)?.itemId).toBe('item-3');
	});

	it('takes no plan when the conversation mentions several or names two', () => {
		expect(transcriptPlan(transcript({ topic: 'Build notification', itemIds: ['item-3', 'item-1'] }), plans)).toBeUndefined();
		expect(transcriptPlan(transcript({ topic: 'PM-1 and PM-12' }), plans)).toBeUndefined();
	});
});

describe('sessionGroup', () => {
	it('groups a conversation without a plan under Claude Code', () => {
		expect(sessionGroup({ kind: 'terminal', id: 'terminal:conv-1', terminal: { transcript: transcript({}), workspaceId: 'workspace-1' } } as never)).toEqual({ key: 'terminal', title: 'Claude Code' });
	});
});
