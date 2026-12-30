import type { ReactNode } from 'react';
import { Menu, X } from 'lucide-react';
import { useNavDrawer } from '../../app/navDrawer';
import type { ConversationOrigin } from './conversations';
import { OriginMark } from './OriginMark';
import './chat-nav.css';

/** The header of a pane: where its conversation started, what the conversation says of itself, and the pane's own buttons. */
export function PaneHeader({ origin, tools, onClose, children }: { /** Unset for a Claude session that the list does not hold. */ origin?: ConversationOrigin; tools?: ReactNode; /** Unset for the only pane. */ onClose?: () => void; children: ReactNode }) {
	// On a phone the Chat page has no top bar, and this header opens the left nav.
	const nav = useNavDrawer();
	return (
		<header className="chat-head">
			{nav && <button type="button" className="icon-button chat-head-nav" aria-label={nav.waiting > 0 ? `Open the navigation, ${nav.waiting} ${nav.waiting === 1 ? 'chat waits' : 'chats wait'} on you` : 'Open the navigation'} aria-controls="left-nav" onClick={(event) => nav.open(event.currentTarget)}><Menu size={20} aria-hidden="true" />{nav.waiting > 0 && <span className="chat-menu-count" aria-hidden="true">{nav.waiting}</span>}</button>}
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
