import { useEffect, useMemo, useState } from 'react';
import { FolderGit2, Hand, MessageSquare, Plus, Search, X } from 'lucide-react';
import type { Chat } from '../../lib/types';
import type { Route } from '../../app/router';
import { byWorkspace, chatAge, chatTaskLine, chatTitle, chatWorks, waitingTask } from './chatDisplay';
import { ClaudeSessionsSection } from './ClaudeSessionsSection';
import { HistoryGroup, Match, useMinute } from './HistoryGroup';
import type { ClaudeSessions } from './useClaudeSessions';
import './chat-nav.css';

/** The left nav's Chats section: New chat, the title filter and the history. Claude sessions follow it. Collapsed, it is two buttons. */
export function ChatHistory({ chats, waiting = 0, claudeSessions, route, navigate, collapsed }: {
	/** Last active first. Unset while they load. */
	chats?: Chat[];
	/** How many chats wait on the person. */
	waiting?: number;
	claudeSessions?: ClaudeSessions;
	route: Route;
	navigate: (route: Route) => void;
	collapsed: boolean;
}) {
	const [query, setQuery] = useState('');
	const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
	const openId = route.name === 'chat' ? route.chatId : undefined;
	const groups = useMemo(() => chatGroups(chats ?? []), [chats]);
	const openGroup = chats?.find((chat) => chat.id === openId)?.workspace?.id ?? noWorkspace;
	const fold = (group: string, fold: boolean) => setFolded((held) => { const next = new Set(held); if (fold) next.add(group); else next.delete(group); return next; });
	// The open chat stays in sight when it moves to another group.
	useEffect(() => { if (openId) fold(openGroup, false); }, [openId, openGroup]);
	const newChat = () => navigate({ name: 'chat' });

	if (collapsed) return (
		<section className="chat-rail" aria-label="Chats">
			<button type="button" className={route.name === 'chat' || route.name === 'claude-session' ? 'nav-button active' : 'nav-button'} title="Chats" aria-label={waiting > 0 ? `Chats, ${waiting} waiting on you` : 'Chats'} onClick={() => navigate({ name: 'chat', chatId: openId ?? chats?.[0]?.id })}>
				<MessageSquare size={18} />
				<WaitingCount count={waiting} />
			</button>
			<button type="button" className="nav-button chat-new" title="New chat" aria-label="New chat" onClick={newChat}><Plus size={18} /></button>
		</section>
	);

	const asked = query.trim().toLowerCase();
	const found = groups.map((group) => ({ ...group, chats: group.chats.filter((chat) => chatTitle(chat).toLowerCase().includes(asked)) })).filter((group) => !asked || group.chats.length > 0);
	return <>
		<section className="chat-history" aria-label="Chats">
			<div className="chat-history-head">
				<span className="nav-section-label">Chats</span>
				<WaitingCount count={waiting} />
				<button type="button" className="chat-new" onClick={newChat}><Plus size={14} />New chat</button>
			</div>
			<label className="chat-filter">
				<Search size={14} aria-hidden="true" />
				<input type="search" aria-label="Search chats" placeholder="Search chats" autoComplete="off" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape' && query) { event.stopPropagation(); setQuery(''); } }} />
				{query && <button type="button" aria-label="Clear the search" onClick={() => setQuery('')}><X size={14} /></button>}
			</label>
			<div className="chat-history-list">
				{chats && asked && found.length === 0
					? <p className="chat-history-empty">{`No chat matches “${query.trim()}”.`}</p>
					: chats && found.map((group) => <ChatGroup key={group.id} name={group.name} linked={group.id !== noWorkspace} chats={group.chats} query={asked} openId={openId} folded={folded.has(group.id)} onFold={(next) => fold(group.id, next)} navigate={navigate} />)}
			</div>
		</section>
		{claudeSessions && <ClaudeSessionsSection sessions={claudeSessions} query={asked} openId={route.name === 'claude-session' ? route.sessionId : undefined} navigate={navigate} />}
	</>;
}

const noWorkspace = '';

/** No Workspace first, then each workspace that has a chat, by name. */
export function chatGroups(chats: Chat[]): { id: string; name: string; chats: Chat[] }[] {
	const { linked, free } = byWorkspace(chats);
	return [{ id: noWorkspace, name: 'No Workspace', chats: free }, ...linked.map(({ id, name, items }) => ({ id, name, chats: items }))];
}

function WaitingCount({ count }: { count: number }) {
	if (count === 0) return null;
	return <span className="chat-waiting-count" title={`${count} waiting on you`}><Hand size={11} strokeWidth={2.5} aria-hidden="true" />{count}<span className="sr-only"> waiting on you</span></span>;
}

function ChatGroup({ name, linked, chats, query, openId, folded, onFold, navigate }: { name: string; /** The group is a workspace. */ linked: boolean; chats: Chat[]; query: string; openId?: string; folded: boolean; onFold: (folded: boolean) => void; navigate: (route: Route) => void }) {
	useMinute();
	const mark = chats.some(waitingTask) ? <WaitingMark /> : chats.some(chatWorks) && <RunningDot />;
	return (
		<HistoryGroup name={name} icon={linked ? <FolderGit2 size={13} aria-hidden="true" /> : <MessageSquare size={13} aria-hidden="true" />} count={chats.length} mark={mark} open={!folded || query !== ''} onFold={onFold}>
			{chats.length === 0
				? <p className="chat-history-empty is-group">No chats here</p>
				: <ul>{chats.map((chat) => {
					const line = chatTaskLine(chat);
					return <li key={chat.id}>
						<button type="button" className={chat.id === openId ? 'chat-item active' : 'chat-item'} aria-current={chat.id === openId ? 'page' : undefined} title={chatTitle(chat)} onClick={() => navigate({ name: 'chat', chatId: chat.id })}>
							<span className="chat-item-title"><Match title={chatTitle(chat)} query={query} /></span>
							{waitingTask(chat) ? <WaitingMark /> : chatWorks(chat) ? <RunningDot /> : <span className="chat-item-age">{chatAge(chat.updatedAt)}</span>}
							{line && <span className={waitingTask(chat) ? 'chat-item-task is-waiting' : 'chat-item-task'}>{line}</span>}
						</button>
					</li>;
				})}</ul>}
		</HistoryGroup>
	);
}

function WaitingMark() {
	return <span className="chat-waiting" role="img" aria-label="Waiting on you" title="Waiting on you"><Hand size={14} strokeWidth={2.4} aria-hidden="true" /></span>;
}

function RunningDot() {
	return <span className="chat-running" role="img" aria-label="Running" title="Running" />;
}
