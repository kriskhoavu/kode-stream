import { useLayoutEffect, useRef, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowUp, Bot, Square } from 'lucide-react';
import type { ChatLevel, ChatState } from '../../lib/types';
import { ChatLevelPicker } from './ChatLevelPicker';
import { chatAnswers } from './chatDisplay';
import { ChatMenu } from './ChatMenu';

const maxHeight = 180;

/** A phone's keyboard has no Shift+Enter. */
const touchKeyboard = () => typeof window.matchMedia === 'function' && window.matchMedia('(hover: none) and (pointer: coarse)').matches;

/**
 * Enter sends and Shift+Enter starts a line. On a touch keyboard Enter starts a line and the button sends. Enter with
 * Command or Control sends on both. While the agent answers, the button stops it and the text can still be written.
 */
export function ChatComposer({ value, onChange, onSend, onStop, state = 'idle', busy, started, linked, level, terminal }: {
	value: string;
	onChange: (value: string) => void;
	onSend: () => void;
	onStop: () => void;
	/** Unset for a new chat. */
	state?: ChatState;
	/** A send or a stop is on its way to the server. */
	busy: boolean;
	/** The chat has a message already. */
	started: boolean;
	/** The chat has a workspace. */
	linked: boolean;
	/** What the chat may do, and why it may not have another level. */
	level: { value: ChatLevel; refusal: (level: ChatLevel) => string | undefined; set: (level: ChatLevel) => void };
	/** Goes on with the conversation in a terminal, and why it cannot now. Unset where that is never offered. */
	terminal?: { refusal?: string; open: () => void };
}) {
	const input = useRef<HTMLTextAreaElement>(null);
	const answering = chatAnswers({ state });
	const ready = !answering && !busy && value.trim() !== '';

	useLayoutEffect(() => {
		const element = input.current;
		if (!element) return;
		element.style.height = 'auto';
		element.style.height = `${Math.min(maxHeight, element.scrollHeight)}px`;
	}, [value]);

	const submit = (event: FormEvent) => { event.preventDefault(); if (ready) onSend(); };
	const onKeyDown = (event: KeyboardEvent) => {
		if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
		if (touchKeyboard() && !event.metaKey && !event.ctrlKey) return;
		event.preventDefault();
		if (ready) onSend();
	};
	return (
		<form className="chat-composer" onSubmit={submit}>
			<textarea ref={input} rows={1} aria-label="Message" value={value} placeholder={state === 'asking' ? 'Claude waits for your answer…' : answering ? 'Claude is answering…' : started ? 'Message Claude' : 'Describe what you have in mind'} onChange={(event) => onChange(event.target.value)} onKeyDown={onKeyDown} />
			<div className="chat-composer-row">
				<div className="chat-composer-facts"><span className="chat-composer-engine"><Bot size={13} aria-hidden="true" />Claude Code</span><ChatLevelPicker level={level.value} refusal={level.refusal} disabled={busy} onChange={level.set} />{terminal && <ChatMenu refusal={terminal.refusal} disabled={busy} onOpenTerminal={terminal.open} />}{!linked && <span className="chat-composer-hint">No workspace, so no files and no tasks</span>}</div>
				{answering
					? <button key="stop" type="button" className="primary chat-send is-stop" aria-label="Stop the reply" title="Stop the reply" disabled={busy} onClick={onStop}><Square size={12} fill="currentColor" /></button>
					: <button key="send" type="submit" className="primary chat-send" aria-label="Send" title="Send" disabled={!ready}><ArrowUp size={17} /></button>}
			</div>
		</form>
	);
}
