import { SquareTerminal } from 'lucide-react';
import type { Chat } from '../../lib/types';
import { sessionPlaces, showLiveTerminal, useSessionPlace } from '../ai-session/terminalSessions';

/** Takes the composer's place while a terminal holds the conversation. */
export function ChatTerminalNote({ chat, terminal, onError }: { chat: Chat; terminal: string; onError: (error: unknown) => void }) {
	const { place } = useSessionPlace(terminal);
	return (
		<section className="chat-terminal" aria-label="Open in a terminal">
			<SquareTerminal size={17} aria-hidden="true" />
			<p><strong>This conversation is open in the terminal {['Claude', chat.itemKey].filter(Boolean).join(' · ')}</strong><span>{sessionPlaces[place]}. Write there, or end that terminal to write here again.</span></p>
			<button type="button" onClick={() => void showLiveTerminal(terminal).catch(onError)}>Show the terminal</button>
		</section>
	);
}
