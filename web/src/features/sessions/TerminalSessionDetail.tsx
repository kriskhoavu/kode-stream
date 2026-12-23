import { useEffect, useState } from 'react';
import { ApiError, api } from '../../shared/api';
import { newIdempotencyKey } from '../../shared/api/idempotency';
import type { ClaudeTurn, EmbeddedAISessionResult } from '../../lib/types';
import { TranscriptTurns } from '../ai-session/TranscriptTurns';
import { AgentFace, providerTone } from '../../components/AgentFace';
import { transcriptActive } from '../workstream/useItemSessions';
import type { TerminalSessionRow } from './agentSessions';
import { SessionKindTag, terminalTitle } from './SessionCard';
import { formatAge, formatSessionDate } from './sessionDisplay';

// A conversation open in the terminal this long ago may still be running there.
const MAY_BE_OPEN_MS = 2 * 60_000;

// The detail of a Claude Code conversation in the person's own terminal: its latest turns, and Continue here,
// which resumes it as an embedded session of the item it names.
export function TerminalSessionDetail({ row, brief = false, onResumed }: { row: TerminalSessionRow; /** The item page's header already names the branch. */ brief?: boolean; onResumed?: (result: EmbeddedAISessionResult) => void }) {
	const { transcript, workspaceId, itemId } = row;
	const [turns, setTurns] = useState<ClaudeTurn[]>();
	const [error, setError] = useState('');
	const [resuming, setResuming] = useState(false);
	useEffect(() => {
		const controller = new AbortController();
		setTurns(undefined);
		setError('');
		api.claudeTranscriptTail(workspaceId, transcript.sessionId, 20, controller.signal)
			.then((result) => { if (!controller.signal.aborted) setTurns(result); })
			.catch((caught) => { if (!controller.signal.aborted) setError(caught instanceof ApiError && caught.status === 404 ? 'This conversation is no longer in the workspace.' : 'The conversation could not be read.'); });
		return () => controller.abort();
	}, [workspaceId, transcript.sessionId, transcript.lastActiveAt]);
	const mayBeOpen = Date.now() - Date.parse(transcript.lastActiveAt) <= MAY_BE_OPEN_MS;
	const resume = async () => {
		if (!itemId) return;
		setResuming(true);
		setError('');
		try {
			const result = await api.startEmbeddedAISession(itemId, { provider: 'claude', contextMode: 'card_context', resumeClaudeSessionId: transcript.sessionId, idempotencyKey: newIdempotencyKey(), columns: 80, rows: 24 });
			onResumed?.(result);
		} catch (caught) {
			setError(caught instanceof Error ? caught.message : 'The conversation could not be resumed.');
		} finally {
			setResuming(false);
		}
	};
	return <div className="session-browser-detail-content">
		<header className="session-browser-detail-header">
			<div className="session-browser-detail-heading">
				<h3><AgentFace status={transcriptActive(transcript) ? 'working' : 'idle'} tone={providerTone('claude')} size="sm" /><SessionKindTag kind="interactive" /><span>{terminalTitle(row)}</span></h3>
				<dl>
					{!brief && <div><dt>Branch</dt><dd><code>{transcript.branch || '—'}</code></dd></div>}
					<div><dt>Started</dt><dd>{formatSessionDate(transcript.startedAt)}</dd></div>
					<div><dt>Work</dt><dd>{`${transcript.messages} ${transcript.messages === 1 ? 'message' : 'messages'} · active ${formatAge(transcript.lastActiveAt)}`}</dd></div>
				</dl>
			</div>
			<div className="session-browser-detail-actions">
				{itemId && onResumed
					? <button type="button" className="primary" disabled={resuming} onClick={() => void resume()}>{resuming ? 'Resuming…' : 'Continue here'}</button>
					: <span className="session-terminal-hint">Continue it in your terminal.</span>}
			</div>
		</header>
		{mayBeOpen && itemId && onResumed && <p className="session-terminal-warning" role="note">This conversation goes on in place, so if it is still open in your terminal, close it there first, or one of the two can lose a turn.</p>}
		{error && <p className="error" role="alert">{error}</p>}
		<TranscriptTurns className="session-transcript" turns={turns} label="Latest turns" placeholder={error ? undefined : 'Reading the conversation…'} live={transcriptActive(transcript)} assistantTone={providerTone('claude')} />
	</div>;
}
