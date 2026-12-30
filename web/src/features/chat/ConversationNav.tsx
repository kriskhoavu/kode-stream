import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Hand, MessageSquare, Plus, Search } from 'lucide-react';
import { newChatKey, type Route } from '../../app/router';
import { readStringPreference, writePreference } from '../../shared/preferences/store';
import { noRoomForPane, offersBeside, usePanePreview, usePointedRow, wantsBeside, type ChatPanes } from './chatPanes';
import { chatsUnread, conversationBands, conversationStates, findConversations, recentDays, shownConversations, type Conversation } from './conversations';
import { ConversationRow, useMinute } from './ConversationRow';
import { FindField } from './FindField';
import './chat-nav.css';

const foundShown = 8;
const scopeKey = 'conversationScope';
type Scope = 'workspace' | 'everywhere';

/** The left nav's Conversations: the find button, New, the scope, the three bands and All conversations. Collapsed, it is two buttons. */
export function ConversationNav({ conversations, problem, waiting = 0, workspace, route, navigate, panes, collapsed }: {
	/** Last active first. Unset while the chats load. */
	conversations?: Conversation[];
	/** Why the chats did not load. */
	problem?: string;
	/** How many chats wait on the person. */
	waiting?: number;
	/** The workspace that the top bar's menu selects. */
	workspace?: { id: string; name: string };
	route: Route;
	navigate: (route: Route) => void;
	panes: ChatPanes;
	collapsed: boolean;
}) {
	const [query, setQuery] = useState('');
	// The find field takes the place of the section's name while it is open, so it costs the list no row.
	const [finding, setFinding] = useState(false);
	const findButton = useRef<HTMLButtonElement>(null);
	const backToButton = useRef(false);
	useEffect(() => {
		if (finding || !backToButton.current) return;
		backToButton.current = false;
		findButton.current?.focus();
	}, [finding]);
	const closeFind = (asked: boolean) => { backToButton.current = asked; setFinding(false); };
	const [scope, setScope] = useState<Scope>(() => (readStringPreference(scopeKey) === 'workspace' ? 'workspace' : 'everywhere'));
	const shown = shownConversations(route);
	// A click that found no room says why until the panes change.
	const [refused, setRefused] = useState(false);
	useEffect(() => setRefused(false), [panes.keys, panes.focus, panes.fit]);
	const pointedFull = usePanePreview(panes)?.kind === 'full';
	const newChatPointer = usePointedRow(newChatKey);
	const open = (key: string, beside: boolean) => setRefused(!panes.open(key, { beside }));
	const newChat = (event: MouseEvent) => open(newChatKey, wantsBeside(event));
	useMinute();
	const asked = query.trim().toLowerCase();
	const found = useMemo(() => findConversations(conversations ?? [], asked), [conversations, asked]);

	if (collapsed) {
		const onChat = route.name === 'chat' || route.name === 'conversations';
		// It goes back to the panes that the page had. Without any, it opens the last chat.
		const back = panes.keys[panes.focus] ?? conversations?.find((conversation) => conversation.origin === 'ks')?.key ?? newChatKey;
		return (
			<section className="chat-rail" aria-label="Conversations">
				<button type="button" className={onChat ? 'nav-button active' : 'nav-button'} title="Conversations" aria-label={waiting > 0 ? `Conversations, ${waiting} waiting on you` : 'Conversations'} onClick={() => panes.open(back)}>
					<MessageSquare size={18} />
					{waiting > 0 && <span className="chat-waiting-count" title={`${waiting} waiting on you`}><Hand size={11} strokeWidth={2.5} aria-hidden="true" />{waiting}</span>}
				</button>
				<button type="button" className="nav-button chat-new" title="New chat" aria-label="New chat" onClick={newChat}><Plus size={18} /></button>
			</section>
		);
	}

	const choose = (next: Scope) => { writePreference(scopeKey, next); setScope(next); };
	const full = panes.keys.length >= panes.fit;
	const rows = (list: Conversation[]) => <ul>{list.map((conversation) => {
		const at = panes.keys.indexOf(conversation.key);
		return <li key={conversation.key}><ConversationRow conversation={conversation} query={asked} held={at >= 0} full={full} single={!offersBeside(panes.fit)} pane={panes.onPage && at >= 0 ? { number: panes.keys.length > 1 ? at + 1 : undefined, inFocus: at === panes.focus } : undefined} onOpen={(beside) => open(conversation.key, beside)} /></li>;
	})}</ul>;
	const scoped = scope === 'workspace' ? workspace : undefined;
	const bands = conversationBands(conversations ?? [], { workspaceId: scoped?.id, shown });
	// The scope has conversations, and each one is older than Recent takes or stands under the session that started it.
	const older = (conversations ?? []).some((conversation) => !scoped || conversation.workspace?.id === scoped.id);
	const none = `${scoped ? `No conversation in ${scoped.name}` : older ? 'No conversation' : 'No conversation yet'}${older ? ` in the last ${recentDays} days` : ''}`;
	const drawn = [
		{ id: 'needs-you', name: conversationStates['needs-you'], list: bands.needsYou },
		{ id: 'working', name: conversationStates.working, list: bands.working },
		{ id: 'recent', name: 'Recent', list: bands.recent }
	].filter(({ list }) => list.length > 0);
	return (
		<section className="conversations" aria-label="Conversations">
			<div className="conversations-head">
				{finding || asked
					? <FindField label="Find a conversation" value={query} onChange={setQuery} onClose={closeFind} />
					: <><span className="nav-section-label">Conversations</span><button ref={findButton} type="button" className="conversations-find" aria-label="Find a conversation" title="Find a conversation" onClick={() => setFinding(true)}><Search size={14} /></button></>}
				<button type="button" className="chat-new" aria-label="New chat" title={offersBeside(panes.fit) ? 'New chat. ⌘ or Ctrl and a click opens it beside.' : 'New chat'} {...newChatPointer.row} onClick={newChat}><Plus size={14} />New</button>
			</div>
			{/* The field looks at every conversation, so no scope holds while it has words. */}
			{workspace && !asked && <div className="conversations-scope" role="group" aria-label="Scope">
				<button type="button" aria-pressed={scope === 'workspace'} title={workspace.name} onClick={() => choose('workspace')}>{workspace.name}</button>
				<button type="button" aria-pressed={scope === 'everywhere'} title="Every workspace, and the conversations outside one" onClick={() => choose('everywhere')}>Workspaces</button>
			</div>}
			{!conversations && problem && <p className="conversations-empty" role="alert">{chatsUnread(problem)}</p>}
			{conversations && <div className="conversations-list">
				{asked
					? found.length > 0 ? rows(found.slice(0, foundShown)) : <p className="conversations-empty">{`No conversation matches “${query.trim()}”.`}</p>
					: drawn.length > 0
						? drawn.map(({ id, name, list }) => <section key={id} className={`conversations-band is-${id}`} aria-label={name}><p className="conversations-band-head"><strong>{name}</strong>{list.length}</p>{rows(list)}</section>)
						: <p className="conversations-empty">{none}</p>}
			</div>}
			<div className="conversations-hint" role="status">{(refused || pointedFull) && <p>{noRoomForPane}</p>}</div>
			{conversations && <button type="button" className="conversations-all" aria-current={route.name === 'conversations' ? 'page' : undefined} onClick={() => navigate(asked ? { name: 'conversations', q: query.trim() } : { name: 'conversations' })}>
				<span>{asked ? <>All conversations with “{query.trim()}”</> : 'All conversations'}</span>
				<small>{found.length}</small>
			</button>}
		</section>
	);
}
