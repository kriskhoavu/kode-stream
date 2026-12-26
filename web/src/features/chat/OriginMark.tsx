import { Monitor, Square, SquareTerminal } from 'lucide-react';
import { conversationOrigins, type ConversationOrigin } from './conversations';

/** Where a conversation started, as a small mark. */
export function OriginMark({ origin }: { origin: ConversationOrigin }) {
	const name = conversationOrigins[origin];
	return (
		<span className={`conversation-origin is-${origin}`} role="img" aria-label={name} title={name}>
			{origin === 'ks' ? <Square size={12} fill="currentColor" aria-hidden="true" /> : origin === 'desktop' ? <Monitor size={14} aria-hidden="true" /> : <SquareTerminal size={14} aria-hidden="true" />}
		</span>
	);
}
