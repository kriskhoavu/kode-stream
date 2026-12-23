import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaudeTranscript } from '../../lib/types';
import { api } from '../../shared/api';
import { AgentPane } from '../workstream/AgentsPanel';
import { TerminalSessionDetail } from './TerminalSessionDetail';

const warning = 'This conversation goes on in place, so if it is still open in your terminal, close it there first, or one of the two can lose a turn.';

function transcript(minutesAgo: number): ClaudeTranscript {
	const at = new Date(Date.now() - minutesAgo * 60_000).toISOString();
	return { sessionId: 'conversation-1', startedAt: at, lastActiveAt: at, messages: 2, itemIds: ['p1'] };
}

function detail(minutesAgo: number) {
	return <TerminalSessionDetail row={{ transcript: transcript(minutesAgo), workspaceId: 'w1', itemId: 'p1' }} onResumed={vi.fn()} />;
}

function pane(minutesAgo: number) {
	return <AgentPane focus={{ kind: 'transcript', id: 'conversation-1' }} heldSessionIds={[]} itemId="p1" workspaceId="w1" agents={{ key: 'p1', live: [], ended: [], transcripts: [transcript(minutesAgo)] }} onBack={vi.fn()} onFocus={vi.fn()} onRelease={vi.fn()} onReload={vi.fn()} />;
}

describe.each([['the session detail', detail], ['the card pane', pane]])('Continue here in %s', (_, view) => {
	beforeEach(() => { vi.spyOn(api, 'claudeTranscriptTail').mockResolvedValue([{ role: 'user', text: 'Hello' }]); });

	it('says that a conversation which may still be open goes on in place', async () => {
		render(view(1));
		expect(await screen.findByText('Hello')).toBeInTheDocument();
		expect(screen.getByRole('note')).toHaveTextContent(warning);
	});

	it('warns of nothing when the conversation is older', async () => {
		render(view(3));
		expect(await screen.findByText('Hello')).toBeInTheDocument();
		expect(screen.queryByRole('note')).not.toBeInTheDocument();
	});
});
