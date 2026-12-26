import type { ItemView } from '../../app/router';
import { AgentFace, providerTone } from '../../components/AgentFace';
import type { Chat, ChatState, WorkspaceConfig } from '../../lib/types';
import { TerminalHeader, type TerminalWindowControls } from '../ai-session/EmbeddedTerminal';
import { writePreference } from '../../shared/preferences/store';
import { ChatConversation } from './ChatConversation';
import type { HxStatus } from '../harness/vocabulary';
import { streamOpenKey } from './ChatHeadlessBar';
import { chatStateLabels, chatWindowTitle } from './chatDisplay';
import type { Chats } from './useChats';
import { useChatView } from './useChatView';

const faces: Record<ChatState, HxStatus> = { idle: 'done', answering: 'working', asking: 'waiting', interrupted: 'failed', failed: 'failed' };

/** One chat in the session window: the Chat page's conversation and composer, at the window's width. */
export function ChatWindow({ chatId, chats, workspaces, controls, onOpenPage, onOpenItem, onClose }: {
	chatId: string;
	chats: Chats;
	workspaces: WorkspaceConfig[];
	controls: TerminalWindowControls;
	onOpenPage: () => void;
	onOpenItem: (itemId: string, view?: ItemView) => void;
	onClose: () => void;
}) {
	const view = useChatView({ chatId, chats, workspaces, onOpenItem });
	const chat: Chat | undefined = view.chat;
	const missing = view.conversation.status === 'missing';
	// The run stands beside the conversation on the Chat page.
	const openRun = () => { writePreference(streamOpenKey, true); onOpenPage(); };
	return (
		<section className={`embedded-terminal-panel active chat-window${chat?.origin ? ' has-claude-history' : ''}`} aria-label="Chat">
			<TerminalHeader icon={<AgentFace status={chat ? faces[chat.state] : 'done'} tone={providerTone('claude')} size="sm" />} title={chatWindowTitle(chat)} subtitle={chat?.workspace?.name ?? 'No workspace'} status={missing ? 'Deleted' : chat ? chatStateLabels[chat.state] : 'Reading the chat…'} {...controls} onOpenPage={missing ? undefined : onOpenPage} onClose={onClose} />
			<div className="chat-main">
				{missing
					? <section className="chat-empty" role="alert"><h2>This chat does not exist</h2><p>It was deleted.</p></section>
					: <ChatConversation view={view} workspaces={workspaces} onOpenRun={openRun} focus={false} />}
			</div>
		</section>
	);
}
