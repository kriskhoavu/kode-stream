import type { ClaudeSession } from '../../lib/types';
import { claudeSessionTitle, claudeStates } from './chatDisplay';
import { PaneHeader } from './PaneHeader';

/** The header of a Claude session's pane: its title and, while it runs, its state. */
export function ClaudeSessionHeader({ session, onClose }: { /** Unset until the list is read, and for a session that is gone. */ session?: ClaudeSession; onClose?: () => void }) {
	const title = session ? claudeSessionTitle(session) : 'Claude session';
	return (
		<PaneHeader origin={session?.source} onClose={onClose}>
			<h1 title={title}>{title}</h1>
			{session?.state && <span className={`claude-state is-${session.state}`}>{claudeStates[session.state]}</span>}
		</PaneHeader>
	);
}
