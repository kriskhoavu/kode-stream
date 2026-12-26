import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import type { ConversationOrigin } from './conversations';
import { OriginMark } from './OriginMark';
import './chat-nav.css';

/** The header of a pane: where its conversation started, what the conversation says of itself, and the pane's own buttons. */
export function PaneHeader({ origin, tools, onClose, children }: { /** Unset for a Claude session that the list does not hold. */ origin?: ConversationOrigin; tools?: ReactNode; /** Unset for the only pane. */ onClose?: () => void; children: ReactNode }) {
	return (
		<header className="chat-head">
			{origin && <OriginMark origin={origin} />}
			{children}
			<span className="chat-head-tools">
				{tools}
				{/* A pane is a view: the conversation goes on without it. */}
				{onClose && <button type="button" className="icon-button chat-pane-close" aria-label="Close this pane" title="Close this pane" onClick={onClose}><X size={16} aria-hidden="true" /></button>}
			</span>
		</header>
	);
}
