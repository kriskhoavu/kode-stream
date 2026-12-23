import { useEffect, useLayoutEffect, useRef, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowUp, Bot, Lock, Square } from 'lucide-react';

const maxHeight = 180;

/** Enter sends and Shift+Enter starts a line. While the agent answers, the button stops it and the text can still be written. */
export function ChatComposer({ value, onChange, onSend, onStop, answering, busy, started, linked, focus }: {
	value: string;
	onChange: (value: string) => void;
	onSend: () => void;
	onStop: () => void;
	answering: boolean;
	/** A send or a stop is on its way to the server. */
	busy: boolean;
	/** The chat has a message already. */
	started: boolean;
	/** The chat has a workspace. */
	linked: boolean;
	/** Take the focus when the chat opens. */
	focus: boolean;
}) {
	const input = useRef<HTMLTextAreaElement>(null);
	const ready = !answering && !busy && value.trim() !== '';

	useLayoutEffect(() => {
		const element = input.current;
		if (!element) return;
		element.style.height = 'auto';
		element.style.height = `${Math.min(maxHeight, element.scrollHeight)}px`;
	}, [value]);
	useEffect(() => {
		if (!focus) return;
		// The application focuses the page after a route change, so the composer takes the focus after that.
		const timer = window.setTimeout(() => input.current?.focus(), 0);
		return () => window.clearTimeout(timer);
	}, [focus]);

	const submit = (event: FormEvent) => { event.preventDefault(); if (ready) onSend(); };
	const onKeyDown = (event: KeyboardEvent) => {
		if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
		event.preventDefault();
		if (ready) onSend();
	};
	return (
		<form className="chat-composer" onSubmit={submit}>
			<textarea ref={input} rows={1} aria-label="Message" value={value} placeholder={answering ? 'Claude is answering…' : started ? 'Message Claude' : 'Describe what you have in mind'} onChange={(event) => onChange(event.target.value)} onKeyDown={onKeyDown} />
			<div className="chat-composer-row">
				<div className="chat-composer-facts"><span><Bot size={13} aria-hidden="true" />Claude Code</span>{linked ? <span><Lock size={12} aria-hidden="true" />Reads only</span> : <span>No workspace, so no files and no tasks</span>}</div>
				{answering
					? <button key="stop" type="button" className="primary chat-send is-stop" aria-label="Stop the reply" title="Stop the reply" disabled={busy} onClick={onStop}><Square size={12} fill="currentColor" /></button>
					: <button key="send" type="submit" className="primary chat-send" aria-label="Send" title="Send" disabled={!ready}><ArrowUp size={17} /></button>}
			</div>
		</form>
	);
}
