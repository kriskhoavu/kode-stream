import { MoreHorizontal, SquareTerminal } from 'lucide-react';
import { useMenuButton } from './useMenuButton';

/** What else the composer offers. A terminal that cannot take the conversation on says why. */
export function ChatMenu({ refusal, disabled, onOpenTerminal }: { refusal?: string; disabled: boolean; onOpenTerminal: () => void }) {
	const { open, close, toggle, button, menu } = useMenuButton();
	return (
		<div className="chat-level chat-more" ref={menu}>
			<button ref={button} type="button" className="chat-level-button" aria-label="More for this chat" title="More" aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={toggle}><MoreHorizontal size={14} aria-hidden="true" /></button>
			{open && <div className="workspace-menu chat-level-menu" role="menu" aria-label="More for this chat">
				<div className="workspace-menu-list">
					<button type="button" role="menuitem" className="workspace-menu-item chat-workspace-item" disabled={Boolean(refusal)} onClick={() => { close(); onOpenTerminal(); }}>
						<SquareTerminal size={15} aria-hidden="true" />
						<span><strong>Open in terminal</strong><small>{refusal ?? 'Goes on with this conversation in Claude Code. The chat waits until that terminal ends.'}</small></span>
					</button>
				</div>
			</div>}
		</div>
	);
}
