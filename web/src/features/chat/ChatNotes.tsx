import { memo, useEffect, useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { X } from 'lucide-react';
import { chatNoteColors, type ChatNote, type ChatNoteColor } from '../../lib/types';
import { noteSize, type ChatNotes } from './useChatNotes';

const colorNames: Record<ChatNoteColor, string> = { yellow: 'Yellow', blue: 'Blue', green: 'Green', pink: 'Pink' };
const keyStep = 8;
const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

type Box = Pick<ChatNote, 'x' | 'y' | 'width' | 'height'>;

/** The notes of a chat, over the board they stand on. Only a note moves: the board under it stays. */
export function ChatNotesLayer({ notes, focusId }: { notes: ChatNotes; focusId?: string }) {
	return <>{notes.notes.map((note, index) => <NoteCard key={note.id} note={note} index={index + 1} focus={note.id === focusId} change={notes.change} raise={notes.raise} remove={notes.remove} />)}</>;
}

const NoteCard = memo(function NoteCard({ note, index, focus, change, raise, remove }: { note: ChatNote; index: number; focus: boolean } & Pick<ChatNotes, 'change' | 'raise' | 'remove'>) {
	const card = useRef<HTMLDivElement>(null);
	const text = useRef<HTMLTextAreaElement>(null);
	useEffect(() => { if (focus) text.current?.focus(); }, [focus]);

	// A note stays inside the board, which is the element it stands on.
	const fit = (box: Box): Box => {
		const board = card.current?.offsetParent as HTMLElement | null;
		const wide = board?.offsetWidth ?? Infinity;
		const high = board?.offsetHeight ?? Infinity;
		const width = Math.max(noteSize.minWidth, Math.min(box.width, wide - 8));
		const height = Math.max(noteSize.minHeight, Math.min(box.height, high - 8));
		return { width, height, x: Math.max(4, Math.min(box.x, wide - width - 4)), y: Math.max(4, Math.min(box.y, high - height - 4)) };
	};
	const place = (box: Box) => {
		if (card.current) Object.assign(card.current.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px` });
	};

	// While the pointer holds a note, only its own box is drawn. The board learns the new place when the pointer lets go.
	const drag = (event: ReactPointerEvent<HTMLElement>, kind: 'move' | 'size') => {
		if (event.button > 0) return;
		event.preventDefault();
		const handle = event.currentTarget;
		const from = { px: event.clientX, py: event.clientY, ...note };
		let box: Box = note;
		handle.setPointerCapture?.(event.pointerId);
		card.current?.classList.add('is-held');
		if (kind === 'move') handle.focus();
		const move = (moved: PointerEvent) => {
			const dx = moved.clientX - from.px;
			const dy = moved.clientY - from.py;
			box = fit(kind === 'move' ? { ...from, x: from.x + dx, y: from.y + dy } : { ...from, width: from.width + dx, height: from.height + dy });
			place(box);
		};
		const end = () => {
			handle.removeEventListener('pointermove', move);
			handle.removeEventListener('pointerup', end);
			handle.removeEventListener('pointercancel', end);
			card.current?.classList.remove('is-held');
			if (box !== note) change(note.id, { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) });
			raise(note.id);
		};
		handle.addEventListener('pointermove', move);
		handle.addEventListener('pointerup', end);
		handle.addEventListener('pointercancel', end);
	};
	const onGripKey = (event: KeyboardEvent) => {
		if (event.key === 'Delete' || event.key === 'Backspace') {
			event.preventDefault();
			remove(note.id);
			return;
		}
		const by = arrows[event.key];
		if (!by) return;
		event.preventDefault();
		const box = fit(event.shiftKey
			? { ...note, width: note.width + by[0] * keyStep, height: note.height + by[1] * keyStep }
			: { ...note, x: note.x + by[0] * keyStep, y: note.y + by[1] * keyStep });
		change(note.id, box);
	};

	return (
		<div ref={card} className={`chat-note is-${note.color}`} role="group" aria-label={`Note ${index}`} style={{ left: note.x, top: note.y, width: note.width, height: note.height }}>
			<div className="chat-note-bar">
				<button type="button" className="chat-note-grip" aria-label={`Move note ${index}`} title="Drag to move. Arrow keys move it, Shift and an arrow resize it, Delete removes it." onPointerDown={(event) => drag(event, 'move')} onKeyDown={onGripKey}><span aria-hidden="true" /></button>
				<span className="chat-note-colors" role="group" aria-label={`Color of note ${index}`}>
					{chatNoteColors.map((color) => <button key={color} type="button" className={`chat-note-swatch is-${color}`} aria-label={colorNames[color]} title={colorNames[color]} aria-pressed={note.color === color} onClick={() => change(note.id, { color })} />)}
				</span>
				<button type="button" className="chat-note-delete" aria-label={`Delete note ${index}`} title="Delete" onClick={() => remove(note.id)}><X size={12} aria-hidden="true" /></button>
			</div>
			<textarea ref={text} aria-label={`Text of note ${index}`} placeholder="Write a note" defaultValue={note.text} maxLength={4000} onFocus={() => raise(note.id)} onChange={(event) => change(note.id, { text: event.target.value }, false)} />
			<span className="chat-note-size" aria-hidden="true" onPointerDown={(event) => drag(event, 'size')} />
		</div>
	);
});
