import { useId, useState } from 'react';
import { Check, CircleHelp, TerminalSquare, TimerOff, X } from 'lucide-react';
import type { ChatDecision } from '../../lib/types';
import { useOpenFile, workspacePath } from '../ai-session/openFile';
import { changeSize, questionChange, questionCommand, questionFile, questionWish, type AskedQuestion } from './question';

/** A tool call that waits for the person. After the answer it stays, and says what the answer was. */
export function QuestionCard({ asked, onAnswer }: { asked: AskedQuestion; /** Says whether the server took the answer. */ onAnswer: (questionId: string, decision: ChatDecision) => Promise<boolean> }) {
	const { question } = asked;
	const [shown, setShown] = useState(false);
	const [sent, setSent] = useState(false);
	const title = useId();
	const root = useOpenFile()?.root;
	const path = questionFile(question);
	const command = questionCommand(question);
	const change = questionChange(question);
	const facts = [changeSize(change), question.input.replace_all === true && 'every place it stands'].filter(Boolean).join(', ');
	const outcome = questionOutcome(asked);
	const answer = (decision: ChatDecision) => {
		setSent(true);
		void onAnswer(question.id, decision).then((taken) => { if (!taken) setSent(false); });
	};
	return (
		<section className={outcome ? 'chat-question' : 'chat-question is-open'} aria-labelledby={title}>
			<header>
				{command === undefined ? <CircleHelp size={15} aria-hidden="true" /> : <TerminalSquare size={15} aria-hidden="true" />}
				<h3 id={title}>Claude asks to {questionWish(question)}</h3>
				<span className="chat-question-tool">{question.tool}</span>
			</header>
			{command !== undefined
				? <><pre className="chat-question-command"><code>{command}</code></pre>{question.text !== command && question.text && <p className="chat-question-facts">{question.text}</p>}</>
				: path
					? <p className="chat-question-facts"><code>{workspacePath(path, root) ?? path}</code>{facts && ` · ${facts}`}</p>
					: <p className="chat-question-facts">{question.text}</p>}
			{shown && <div className="chat-question-change" aria-label="The change">{change.map((lines, place) => <pre key={place}>{lines.map((line, index) => <span key={index} className={`is-${line.type}`}>{mark[line.type]}{line.text}{'\n'}</span>)}</pre>)}</div>}
			<footer>
				{!outcome && <>
					<button type="button" className="primary" disabled={sent} onClick={() => answer('allow')}>Allow</button>
					{question.allowChat && <button type="button" className="secondary" disabled={sent} title="Later edits of this checkout's files need no answer, until you choose a level again" onClick={() => answer('allow_chat')}>Allow in this chat</button>}
				</>}
				{change.some((lines) => lines.length > 0) && <button type="button" className="secondary" aria-expanded={shown} onClick={() => setShown((open) => !open)}>{shown ? 'Hide the change' : 'Show the change'}</button>}
				{!outcome && <button type="button" className="ghost" disabled={sent} onClick={() => answer('deny')}>Deny</button>}
				{outcome
					? <p className="chat-question-outcome"><outcome.icon size={14} aria-hidden="true" />{outcome.text}</p>
					: <p className="chat-question-limit">No answer by {clock(question.expiresAt)} counts as a no.</p>}
			</footer>
		</section>
	);
}

const mark = { same: '  ', removed: '- ', added: '+ ' };

function clock(at: string): string {
	return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function questionOutcome({ answer, closed }: AskedQuestion): { icon: typeof Check; text: string } | undefined {
	if (answer?.timedOut) return { icon: TimerOff, text: 'Nobody answered in time, so it counted as a no.' };
	switch (answer?.decision) {
		case 'allow': return { icon: Check, text: 'You allowed it.' };
		case 'allow_chat': return { icon: Check, text: 'You allowed it, and later edits in this chat.' };
		case 'deny': return { icon: X, text: 'You denied it.' };
		default: return closed ? { icon: X, text: 'The reply ended before you answered.' } : undefined;
	}
}
