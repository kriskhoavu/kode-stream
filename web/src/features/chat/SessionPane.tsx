import { useEffect, useMemo, useRef, useState } from 'react';
import { providerTone } from '../../components/AgentFace';
import type { ClaudeSession } from '../../lib/types';
import { api, ApiError } from '../../shared/api';
import { TranscriptTurns, type TranscriptInsert } from '../ai-session/TranscriptTurns';
import { claudeSessionSize, claudeSources } from './chatDisplay';
import { ClaudeSessionHeader } from './ClaudeSessionHeader';
import { useClaudeSession } from './useClaudeSession';
import type { Chats } from './useChats';

/** A pane with one Claude session, read only: the chat's timeline, and a line about the session where a chat has its composer. */
export function SessionPane({ sessionId, session, chats, onContinued, onNew, onClose }: {
	sessionId: string;
	/** Its entry in the list, unset until the list is read. */
	session?: ClaudeSession;
	chats: Pick<Chats, 'put'>;
	/** The person has a new chat that goes on from this session. */
	onContinued: (chatId: string) => void;
	onNew: () => void;
	onClose?: () => void;
}) {
	const { turns, first, status, loadOlder } = useClaudeSession(sessionId, session);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<{ text: string; hint?: string }>();
	const mounted = useRef(true);
	useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
	const empty = turns?.length === 0;
	const inserts = useMemo<TranscriptInsert[] | undefined>(() => (empty ? [{ id: 'empty', at: 0, node: <li className="chat-line">This session has no message to show.</li> }] : undefined), [empty]);

	const continueHere = async () => {
		setBusy(true);
		setProblem(undefined);
		try {
			const created = await api.continueClaudeSession(sessionId);
			chats.put(created);
			// The person may have closed the pane meanwhile. The chat is in the left nav.
			if (mounted.current) onContinued(created.id);
		} catch (error) {
			setProblem({ text: error instanceof Error ? error.message : 'The request failed.', hint: error instanceof ApiError ? error.recoveryHint : undefined });
		} finally {
			setBusy(false);
		}
	};

	const header = <ClaudeSessionHeader session={session} onClose={onClose} />;
	if (status === 'missing') return <>
		{header}
		<section className="chat-empty" role="alert"><h2>This session is not in the list.</h2><p>Claude Code removed it, Claude Desktop shows it no more, it is older than the sessions that Kode Stream lists, or the link is wrong.</p><button type="button" className="primary" onClick={onNew}>New chat</button></section>
	</>;
	return <>
		{header}
		<div className="chat-main has-claude-history">
			<TranscriptTurns className="chat-transcript" label="Conversation" turns={turns} placeholder={status === 'offline' ? undefined : 'Reading the conversation…'} live={session?.state === 'working'} assistantTone={providerTone('claude')} first={first} inserts={inserts} onReachStart={loadOlder} endButton />
			<div className="chat-dock">
				{status === 'offline' && <p className="chat-problem" role="status">The connection to the server is lost. The page tries again.</p>}
				{problem && <p className="chat-problem is-error" role="alert"><strong>{problem.text}</strong>{problem.hint && ` ${problem.hint}`}</p>}
				{session && <div className="claude-session-line">
					<span className="claude-source">{claudeSources[session.source]}</span>
					<span className="claude-session-directory">{session.directory}</span>
					<span className="claude-session-size" title="The first message of the new chat reads the whole session">{claudeSessionSize(session)}</span>
					<button type="button" className="primary" disabled={busy} onClick={() => void continueHere()}>Continue here</button>
				</div>}
			</div>
		</div>
	</>;
}
