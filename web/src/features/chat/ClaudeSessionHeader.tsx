import type { ClaudeSession } from '../../lib/types';
import { claudeSessionTitle, claudeStates } from './chatDisplay';
import './chat-nav.css';

/** The top bar of a Claude session's page: its title and, while it runs, its state. */
export function ClaudeSessionHeader({ session }: { /** Unset until the list is read, and for a session that is gone. */ session?: ClaudeSession }) {
	const title = session ? claudeSessionTitle(session) : 'Claude session';
	return (
		<div className="chat-head">
			<h1 title={title}>{title}</h1>
			{session?.state && <span className={`claude-state is-${session.state}`}>{claudeStates[session.state]}</span>}
		</div>
	);
}
