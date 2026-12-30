import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { pathForRoute, type Route } from '../app/router';
import { SlidingGroup } from '../components/SlidingMarker';
import { Match, StateMark, useMinute } from '../features/chat/ConversationRow';
import { FindField } from '../features/chat/FindField';
import { BesideButton } from '../features/chat/BesideButton';
import { noRoomForPane, offersBeside, usePointedRow, wantsBeside, type ChatPanes } from '../features/chat/chatPanes';
import { OriginMark } from '../features/chat/OriginMark';
import { chatAge, claudeSources } from '../features/chat/chatDisplay';
import { conversationTree } from '../features/chat/claudeSessionTree';
import { chatsUnread, conversationOrigins, conversationStates, findConversations, type Conversation, type ConversationOrigin } from '../features/chat/conversations';
import '../features/chat/chat-nav.css';

type StateFilter = 'any' | 'live' | 'needs-you';

const originFilters: { id: ConversationOrigin | 'all'; label: string }[] = [
	{ id: 'all', label: 'All' }, { id: 'ks', label: conversationOrigins.ks }, { id: 'desktop', label: claudeSources.desktop }, { id: 'cli', label: claudeSources.cli }
];
const stateFilters: { id: StateFilter; label: string }[] = [{ id: 'any', label: 'Any state' }, { id: 'live', label: 'Live' }, { id: 'needs-you', label: conversationStates['needs-you'] }];

/** Every conversation, by workspace, with filters for the title, the origin and the state. */
export function ConversationsPage({ conversations, problem, location, panes }: {
	/** Last active first. Unset while the chats load. */
	conversations?: Conversation[];
	/** Why the chats did not load. */
	problem?: string;
	/** The page's route. A new one brings its own words. */
	location: Extract<Route, { name: 'conversations' }>;
	/** The panes that the Chat page has, which a row opens in. */
	panes: ChatPanes;
}) {
	const [query, setQuery] = useState(location.q ?? '');
	const [origin, setOrigin] = useState<ConversationOrigin | 'all'>('all');
	const [state, setState] = useState<StateFilter>('any');
	const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
	useEffect(() => setQuery(location.q ?? ''), [location]);
	const [refused, setRefused] = useState(false);
	useEffect(() => setRefused(false), [panes.keys, panes.fit]);
	const full = panes.keys.length >= panes.fit;
	const open = (key: string, beside: boolean) => setRefused(!panes.open(key, { beside }));
	useMinute();

	const ask = (next: string) => {
		setQuery(next);
		// A new route moves the focus to the page, so the address changes without one.
		history.replaceState(null, '', pathForRoute({ name: 'conversations', q: next.trim() || undefined }));
	};
	const asked = query.trim().toLowerCase();
	const filtered = asked !== '' || origin !== 'all' || state !== 'any';
	const found = useMemo(() => findConversations(conversations ?? [], asked).filter((conversation) =>
		(origin === 'all' || conversation.origin === origin) && (state === 'any' || (state === 'live' ? conversation.live : conversation.state === state))), [asked, conversations, origin, state]);
	const tree = useMemo(() => conversationTree(found), [found]);
	const fold = (key: string) => setUnfolded((held) => { const next = new Set(held); if (!next.delete(key)) next.add(key); return next; });

	const rows = (list: Conversation[], depth: number) => list.flatMap((conversation): ReactNode[] => {
		const started = tree.children.get(conversation.key);
		// A filter shows what it found, also under a folded session.
		const unfoldedHere = filtered || unfolded.has(conversation.key);
		const at = panes.keys.indexOf(conversation.key);
		return [
			<PointedLine key={conversation.key} conversation={conversation} place={at < 0 ? undefined : panes.keys.length > 1 ? `Pane ${at + 1}` : 'On the page'} full={full} single={!offersBeside(panes.fit)} onOpen={(beside) => open(conversation.key, beside)}>
				<td className="conversations-page-title" style={{ '--conversation-depth': depth } as CSSProperties}>
					<div>
						<OriginMark origin={conversation.origin} />
						<button type="button" className="conversations-page-open" title={[conversation.title, conversation.directory].filter(Boolean).join('\n')}><Match title={conversation.title} query={asked} /></button>
						{started && <button type="button" className="conversations-page-fold" disabled={filtered} aria-expanded={unfoldedHere} aria-label={`${started.length} started from ${conversation.title}`} title={`${started.length} started from this session`} onClick={(event) => { event.stopPropagation(); fold(conversation.key); }}><ChevronRight size={12} strokeWidth={2.4} aria-hidden="true" />{started.length}</button>}
					</div>
				</td>
				<td className="conversations-page-origin">{conversationOrigins[conversation.origin]}</td>
				<td className="conversations-page-state">{conversation.state && <span className={`is-${conversation.state}`}><StateMark state={conversation.state} named />{conversationStates[conversation.state]}</span>}</td>
				<td className="conversations-page-size">{conversation.size}</td>
				<td className="conversations-page-age">{chatAge(conversation.updatedAt)}</td>
			</PointedLine>,
			...(started && unfoldedHere ? rows(started, depth + 1) : [])
		];
	});

	return (
		<section className="conversations-page">
			{/* The title, the count and the filters are one row. */}
			<header className="conversations-page-head">
				<h1>All conversations</h1>
				{conversations && <span className="conversations-page-count" title={filtered ? `${found.length} of ${conversations.length} conversations match the filters` : `${conversations.length} conversations`}>{filtered ? `${found.length} of ${conversations.length}` : conversations.length}</span>}
				<div className="conversations-page-filters">
					<FindField label="Search titles" value={query} onChange={ask} />
					<SlidingGroup className="segmented-control" role="group" aria-label="Started in">
						{originFilters.map(({ id, label }) => <button key={id} type="button" className={id === origin ? 'active' : ''} aria-pressed={id === origin} onClick={() => setOrigin(id)}>{label}</button>)}
					</SlidingGroup>
					<SlidingGroup className="segmented-control" role="group" aria-label="State">
						{stateFilters.map(({ id, label }) => <button key={id} type="button" className={id === state ? 'active' : ''} aria-pressed={id === state} onClick={() => setState(id)}>{label}</button>)}
					</SlidingGroup>
				</div>
			</header>
			<div role="status">{(refused || (full && panes.keys.length > 1)) && <p className="conversations-page-full">{noRoomForPane}</p>}</div>
			{!conversations
				? problem ? <p className="empty-state" role="alert">{chatsUnread(problem)}</p> : <p className="empty-state">Reading the conversations…</p>
				: found.length === 0
					? <p className="empty-state" role="status">{filtered ? 'No conversation matches these filters.' : 'No conversation yet.'}</p>
					: <table>
						<thead><tr><th scope="col">Conversation</th><th scope="col">Started in</th><th scope="col">State</th><th scope="col">Size</th><th scope="col">Last active</th><td /></tr></thead>
						{tree.groups.map((group) => (
							<tbody key={group.id}>
								<tr className="conversations-page-group"><th scope="rowgroup" colSpan={6}>{group.name}<span>{group.count}</span></th></tr>
								{rows(group.conversations, 0)}
							</tbody>
						))}
					</table>}
			{conversations && <p className="conversations-page-note">Of your Claude sessions, the page lists the 50 whose files changed last, in the last 14 days.</p>}
		</section>
	);
}

/** The line of a conversation. A page keeps the pointer's place for each line, so a line is a component. */
function PointedLine({ conversation, place, full, single, onOpen, children }: { conversation: Conversation; /** The pane that holds it. */ place?: string; full: boolean; /** The page has room for one pane. */ single: boolean; onOpen: (beside: boolean) => void; children: ReactNode }) {
	const pointer = usePointedRow(conversation.key);
	return (
		<tr {...pointer.row} onClick={(event) => onOpen(wantsBeside(event))}>
			{children}
			<td className="conversations-page-beside">{place ? <span className="conversations-page-pane">{place}</span> : !single && <BesideButton title={conversation.title} full={full} pointer={pointer.icon} onOpen={() => onOpen(true)} />}</td>
		</tr>
	);
}
