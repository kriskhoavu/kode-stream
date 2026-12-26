import { useState } from 'react';
import { api } from '../../shared/api';
import { newIdempotencyKey } from '../../shared/api/idempotency';
import type { EmbeddedAISessionResult } from '../../lib/types';

/** Goes on with a conversation as an embedded session of a card. A card without an id resumes nothing. */
export function useResume(itemId: string | undefined, onResumed?: (result: EmbeddedAISessionResult) => void) {
	const [error, setError] = useState('');
	const [resuming, setResuming] = useState(false);
	const resume = async (provider: string, conversation: string) => {
		if (!itemId) return;
		setResuming(true);
		setError('');
		try {
			onResumed?.(await api.startEmbeddedAISession(itemId, { provider, contextMode: 'card_context', resumeClaudeSessionId: conversation, idempotencyKey: newIdempotencyKey(), columns: 80, rows: 24 }));
		} catch (caught) {
			setError(caught instanceof Error ? caught.message : 'The conversation could not be resumed.');
		} finally {
			setResuming(false);
		}
	};
	return { resume, resuming, error };
}
