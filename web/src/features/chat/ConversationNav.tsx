import { useMemo, useState } from 'react';
import { Hand, MessageSquare, Plus } from 'lucide-react';
import type { Route } from '../../app/router';
import { readStringPreference, writePreference } from '../../shared/preferences/store';
import { conversationBands, conversationStates, findConversations, shownConversations, type Conversation } from './conversations';
import { ConversationRow, useMinute } from './ConversationRow';
import { FindField } from './FindField';
import './chat-nav.css';

const foundShown = 8;
const scopeKey = 'conversationScope';
type Scope = 'workspace' | 'everywhere';

/** The left nav's Conversations: New chat, the find field, the scope, the three bands and All conversations. Collapsed, it is two buttons. */
export function ConversationNav({ conversations, waiting = 0, workspace, route, navigate, collapsed }: {
	/** Last active first. Unset while the chats load. */
	conversations?: Conversation[];
	/** How many chats wait on the person. */
	waiting?: number;
	/** The workspace that the top bar's menu selects. */
	workspace?: { id: string; name: string };
	route: Route;
	navigate: (route: Route) => void;
	collapsed: boolean;
}) {
	const [query, setQuery] = useState('');
	const [scope, setScope] = useState<Scope>(() => (readStringPreference(scopeKey) === 'workspace' ? 'workspace' : 'everywhere'));
	const shown = shownConversations(route);
	const newChat = () => navigate({ name: 'chat' });
	useMinute();
	const asked = query.trim().toLowerCase();
	const found = useMemo(() => findConversations(conversations ?? [], asked), [conversations, asked]);

	if (collapsed) {
		const onChat = route.name === 'chat' || route.name === 'claude-session' || route.name === 'conversations';
		const last = conversations?.find((conversation) => conversation.origin === 'ks')?.route ?? { name: 'chat' };
		return (
			<section className="chat-rail" aria-label="Conversations">
				<button type="button" className={onChat ? 'nav-button active' : 'nav-button'} title="Conversations" aria-label={waiting > 0 ? `Conversations, ${waiting} waiting on you` : 'Conversations'} onClick={() => navigate(route.name === 'chat' && route.chatId ? route : last)}>
					<MessageSquare size={18} />
					{waiting > 0 && <span className="chat-waiting-count" title={`${waiting} waiting on you`}><Hand size={11} strokeWidth={2.5} aria-hidden="true" />{waiting}</span>}
				</button>
				<button type="button" className="nav-button chat-new" title="New chat" aria-label="New chat" onClick={newChat}><Plus size={18} /></button>
			</section>
		);
	}

	const choose = (next: Scope) => { writePreference(scopeKey, next); setScope(next); };
	const rows = (list: Conversation[]) => <ul>{list.map((conversation) => <li key={conversation.key}><ConversationRow conversation={conversation} query={asked} onPage={shown.includes(conversation.key)} onOpen={() => navigate(conversation.route)} /></li>)}</ul>;
	const scoped = scope === 'workspace' ? workspace : undefined;
	const bands = conversationBands(conversations ?? [], { workspaceId: scoped?.id, shown });
	const drawn = [
		{ id: 'needs-you', name: conversationStates['needs-you'], list: bands.needsYou },
		{ id: 'working', name: conversationStates.working, list: bands.working },
		{ id: 'recent', name: 'Recent', list: bands.recent }
	].filter(({ list }) => list.length > 0);
	return (
		<section className="conversations" aria-label="Conversations">
			<div className="conversations-head">
				<span className="nav-section-label">Conversations</span>
				<button type="button" className="chat-new" onClick={newChat}><Plus size={14} />New chat</button>
			</div>
			<FindField label="Find a conversation" value={query} onChange={setQuery} />
			{/* The field looks at every conversation, so no scope holds while it has words. */}
			{workspace && !asked && <div className="conversations-scope" role="group" aria-label="Scope">
				<button type="button" aria-pressed={scope === 'workspace'} title={workspace.name} onClick={() => choose('workspace')}>{workspace.name}</button>
				<button type="button" aria-pressed={scope === 'everywhere'} onClick={() => choose('everywhere')}>Everywhere</button>
			</div>}
			{conversations && <div className="conversations-list">
				{asked
					? found.length > 0 ? rows(found.slice(0, foundShown)) : <p className="conversations-empty">{`No conversation matches “${query.trim()}”.`}</p>
					: drawn.length > 0
						? drawn.map(({ id, name, list }) => <section key={id} className={`conversations-band is-${id}`} aria-label={name}><p className="conversations-band-head"><strong>{name}</strong>{list.length}</p>{rows(list)}</section>)
						: <p className="conversations-empty">{scoped ? `No conversation in ${scoped.name}` : 'No conversation yet'}</p>}
			</div>}
			{conversations && <button type="button" className="conversations-all" aria-current={route.name === 'conversations' ? 'page' : undefined} onClick={() => navigate(asked ? { name: 'conversations', q: query.trim() } : { name: 'conversations' })}>
				<span>{asked ? <>All conversations with “{query.trim()}”</> : 'All conversations'}</span>
				<small>{found.length}</small>
			</button>}
		</section>
	);
}
