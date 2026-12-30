import { useEffect, useRef } from 'react';
import { claudeSessionKey, claudeSessionOf, newChatKey, type ItemView } from '../app/router';
import { ChatPane } from '../features/chat/ChatPane';
import { firstDrawn, usePanePreview, type ChatPanes } from '../features/chat/chatPanes';
import type { Conversation } from '../features/chat/conversations';
import { OriginMark } from '../features/chat/OriginMark';
import { SessionPane } from '../features/chat/SessionPane';
import type { Chats } from '../features/chat/useChats';
import { useViewportHeight } from '../features/chat/useViewportHeight';
import type { ClaudeSession, WorkspaceConfig } from '../lib/types';
import '../features/chat/chat.css';

const changeText = { focus: 'Already here', replace: 'Opens here, in place of this one', add: 'Opens beside' };

/**
 * Up to three conversations side by side: chats, Claude sessions and one new chat. Each pane with a chat holds one stream
 * of the server, so the page holds five at most: three panes, the chat of the session window and the harness's one feed.
 */
export function ChatPage({ panes, chats, sessions, conversations, workspaces, compose, onOpenItem }: {
	panes: ChatPanes;
	chats: Chats;
	/** Unset until the list is read. */
	sessions?: ClaudeSession[];
	/** Names the panes on their tabs. Unset while the chats load. */
	conversations?: Conversation[];
	workspaces: WorkspaceConfig[];
	/** The composer takes the keyboard when its pane opens. A phone would open its keyboard for that. */
	compose: boolean;
	onOpenItem: (itemId: string, view?: ItemView) => void;
}) {
	const { keys, focus, fit, request } = panes;
	const page = useRef<HTMLDivElement>(null);
	useViewportHeight();
	const first = useRef(0);
	first.current = firstDrawn(first.current, { count: keys.length, focus, fit });
	const drawn = keys.slice(first.current, first.current + fit);
	const alone = keys.length === 1;
	const change = usePanePreview(panes);

	// The keyboard goes to the pane that a command gave the focus, and to the pane in focus when the page opens. The
	// application focuses the page after a new route, so this comes after that.
	const opened = useRef(false);
	const asked = request?.id;
	useEffect(() => {
		if (opened.current && asked === undefined) return;
		opened.current = true;
		const timer = window.setTimeout(() => {
			const pane = page.current?.querySelector<HTMLElement>('.chat-pane.is-focus');
			const composer = compose || request?.compose ? pane?.querySelector<HTMLElement>('.chat-composer textarea') : undefined;
			(composer ?? pane)?.focus();
		}, 0);
		return () => window.clearTimeout(timer);
	}, [asked]);

	const name = (key: string) => (key === newChatKey ? 'New chat' : conversations?.find((conversation) => conversation.key === key)?.title ?? (claudeSessionOf(key) === undefined ? 'Chat' : 'Claude session'));
	const originOf = (key: string) => conversations?.find((conversation) => conversation.key === key)?.origin ?? (claudeSessionOf(key) === undefined ? 'ks' as const : undefined);
	return (
		<div className={drawn.length < keys.length ? 'chat-page has-tabs' : 'chat-page'} ref={page} data-panes={drawn.length}>
			{drawn.length < keys.length && <nav className="chat-pane-tabs" aria-label="Panes">
				{keys.map((key, at) => {
					const origin = originOf(key);
					return <button key={key} type="button" className={change?.kind === 'focus' && change.at === at ? 'will-focus' : undefined} aria-current={at === focus ? 'true' : undefined} title={name(key)} onClick={() => panes.open(key)}><span className="conversation-pane" aria-hidden="true">{at + 1}</span>{origin && <OriginMark origin={origin} />}<span>{name(key)}</span></button>;
				})}
			</nav>}
			<div className="chat-panes">
				{drawn.map((key, index) => {
					const at = first.current + index;
					const inFocus = at === focus;
					const preview = change && change.kind !== 'full' && change.kind !== 'add' && change.at === at ? change.kind : undefined;
					const shared = { chats, onNew: () => { panes.open(newChatKey); }, onClose: alone ? undefined : () => panes.close(key) };
					const session = claudeSessionOf(key);
					return (
						<section key={key} className={['chat-pane', inFocus ? 'is-focus' : '', alone ? 'is-alone' : '', preview ? `will-${preview}` : ''].filter(Boolean).join(' ')} tabIndex={-1} aria-label={alone ? name(key) : `Pane ${at + 1}, ${name(key)}`} aria-current={inFocus && !alone ? 'true' : undefined} style={{ counterReset: `chat-pane ${at + 1}` }} onPointerDownCapture={() => panes.touch(key)} onFocusCapture={() => panes.touch(key)}>
							{session !== undefined
								? <SessionPane sessionId={session} session={sessions?.find(({ id }) => id === session)} {...shared} onContinued={(chatId) => panes.continued(key, chatId)} />
								: <ChatPane chatId={key === newChatKey ? undefined : key} workspaces={workspaces} {...shared} alone={alone} inFocus={inFocus} showsRun={request?.key === key && request.run} onCreated={panes.created} onOpenItem={onOpenItem} onOpenSession={(sessionId) => { panes.open(claudeSessionKey(sessionId)); }} onDeleted={() => panes.drop(key)} />}
							{preview && <span className="chat-pane-change" aria-hidden="true">{changeText[preview]}</span>}
						</section>
					);
				})}
				{change?.kind === 'add' && <div className="chat-pane-edge" aria-hidden="true"><span>{changeText.add}</span></div>}
			</div>
		</div>
	);
}
