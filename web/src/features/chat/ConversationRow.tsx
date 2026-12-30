import { useEffect, useState } from 'react';
import { Hand } from 'lucide-react';
import { chatAge } from './chatDisplay';
import { BesideButton } from './BesideButton';
import { usePointedRow, wantsBeside } from './chatPanes';
import { conversationOrigins, conversationStates, type Conversation, type ConversationState } from './conversations';
import { OriginMark } from './OriginMark';

/** One conversation of the left nav: its origin, its title, its state or its age, and a second line while it waits or works. */
export function ConversationRow({ conversation, query, pane, held, full, single = false, onOpen }: {
	conversation: Conversation;
	/** What the find field asks for, in lower case. */
	query: string;
	/** The pane that shows it, while the Chat page is on the screen. A page with one pane has no numbers. */
	pane?: { number?: number; inFocus: boolean };
	/** A pane holds it, so there is nothing to open beside. */
	held: boolean;
	/** There is no room for another pane. */
	full: boolean;
	/** The page has room for one pane, so the row offers nothing beside. */
	single?: boolean;
	onOpen: (beside: boolean) => void;
}) {
	const { key, origin, title, line, directory, workspace, state, updatedAt } = conversation;
	const pointer = usePointedRow(key);
	const beside = !held && !single;
	return <div className={beside ? 'conversation-item has-beside' : 'conversation-item'} {...pointer.row}>
		<button type="button" className={pane ? pane.inFocus ? 'conversation-row active' : 'conversation-row is-shown' : 'conversation-row'} aria-current={pane ? pane.inFocus ? 'page' : 'true' : undefined} title={[title, conversationOrigins[origin], workspace?.name, directory].filter(Boolean).join('\n')} onClick={(event) => onOpen(wantsBeside(event))}>
			<OriginMark origin={origin} />
			<span className="conversation-title"><Match title={title} query={query} /></span>
			<span className="conversation-when">
				{state && <StateMark state={state} />}
				{pane?.number ? <span className="conversation-pane" role="img" aria-label={`Pane ${pane.number}`}>{pane.number}</span> : (!state || state === 'open') && <span className="conversation-age">{chatAge(updatedAt)}</span>}
			</span>
			{line && <span className={state === 'needs-you' ? 'conversation-line is-waiting' : 'conversation-line'}>{line}</span>}
		</button>
		{beside && <BesideButton title={title} full={full} pointer={pointer.icon} onOpen={() => onOpen(true)} />}
	</div>;
}

export function StateMark({ state, named = false }: { state: ConversationState; /** The state's name stands beside the mark. */ named?: boolean }) {
	const name = conversationStates[state];
	return <span className={`conversation-state is-${state}`} {...(named ? { 'aria-hidden': true } : { role: 'img', 'aria-label': name, title: name })}>{state === 'needs-you' && <Hand size={14} strokeWidth={2.4} aria-hidden="true" />}</span>;
}

export function Match({ title, query }: { title: string; query: string }) {
	const at = query ? title.toLowerCase().indexOf(query) : -1;
	if (at < 0) return title;
	return <>{title.slice(0, at)}<mark>{title.slice(at, at + query.length)}</mark>{title.slice(at + query.length)}</>;
}

/** Draws the ages again once a minute. */
export function useMinute() {
	const [, tick] = useState(0);
	useEffect(() => {
		const timer = window.setInterval(() => tick((count) => count + 1), 60_000);
		return () => window.clearInterval(timer);
	}, []);
}
