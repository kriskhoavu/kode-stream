import { useEffect, useState } from 'react';
import { Hand } from 'lucide-react';
import { chatAge } from './chatDisplay';
import { conversationOrigins, conversationStates, type Conversation, type ConversationState } from './conversations';
import { OriginMark } from './OriginMark';

/** One conversation of the left nav: its origin, its title, its state or its age, and a second line while it waits or works. */
export function ConversationRow({ conversation, query, onPage, onOpen }: { conversation: Conversation; /** What the find field asks for, in lower case. */ query: string; /** The page shows it. */ onPage: boolean; onOpen: () => void }) {
	const { origin, title, line, directory, workspace, state, updatedAt } = conversation;
	return (
		<button type="button" className={onPage ? 'conversation-row active' : 'conversation-row'} aria-current={onPage ? 'page' : undefined} title={[title, conversationOrigins[origin], workspace?.name, directory].filter(Boolean).join('\n')} onClick={onOpen}>
			<OriginMark origin={origin} />
			<span className="conversation-title"><Match title={title} query={query} /></span>
			<span className="conversation-when">
				{state && <StateMark state={state} />}
				{(!state || state === 'open') && <span className="conversation-age">{chatAge(updatedAt)}</span>}
			</span>
			{line
				? <span className={state === 'needs-you' ? 'conversation-line is-waiting' : 'conversation-line'}>{line}</span>
				: state === 'working' && directory && <span className="conversation-line is-path"><bdi>{directory}</bdi></span>}
		</button>
	);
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
