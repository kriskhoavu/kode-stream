import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatNote, ChatNoteColor } from '../../lib/types';
import { api } from '../../shared/api';

export const noteSize = { minWidth: 140, minHeight: 90, width: 200, height: 120 };
/** The server refuses a board with more notes. */
export const maxNotes = 50;
const saveDelay = 600;

export type NotesStatus = 'loading' | 'saved' | 'saving' | 'unsaved' | 'unavailable';

export type ChatNotes = {
	/** The board as it was last drawn. The text a person types is held too, without a draw for each letter. */
	notes: ChatNote[];
	status: NotesStatus;
	add: (place: { x: number; y: number }) => string | undefined;
	/** Changes a note. `draw` is false for text, which the note's own box already shows. */
	change: (id: string, patch: Partial<Omit<ChatNote, 'id'>>, draw?: boolean) => void;
	/** Puts the note over the others. */
	raise: (id: string) => void;
	remove: (id: string) => void;
};

type Held = { chatId?: string; notes: ChatNote[]; dirty: boolean; saving: boolean; timer?: number };

/** useChatNotes keeps a chat's notes: it reads them once, and saves the whole board a moment after a change. */
export function useChatNotes(chatId?: string): ChatNotes {
	const [notes, setNotes] = useState<ChatNote[]>([]);
	const [status, setStatus] = useState<NotesStatus>(chatId ? 'loading' : 'saved');
	const held = useRef<Held>({ notes: [], dirty: false, saving: false });

	const save = useCallback(async () => {
		const board = held.current;
		window.clearTimeout(board.timer);
		board.timer = undefined;
		if (!board.chatId || !board.dirty || board.saving) return;
		board.saving = true;
		board.dirty = false;
		try {
			await api.saveChatNotes(board.chatId, board.notes);
		} catch {
			board.dirty = true;
		}
		board.saving = false;
		if (held.current !== board) return;
		// A change that came while the board was on its way goes next. A failed save waits for the next change.
		if (board.dirty && !board.timer) setStatus('unsaved'); else if (!board.dirty) setStatus('saved');
	}, []);

	useEffect(() => {
		const board: Held = { chatId, notes: [], dirty: false, saving: false };
		held.current = board;
		setNotes([]);
		if (!chatId) {
			setStatus('saved');
			return;
		}
		setStatus('loading');
		const controller = new AbortController();
		api.chatNotes(chatId, controller.signal).then((found) => {
			if (controller.signal.aborted) return;
			board.notes = found;
			setNotes(found);
			setStatus('saved');
		}).catch(() => {
			if (!controller.signal.aborted) setStatus('unavailable');
		});
		return () => {
			controller.abort();
			// The page leaves this chat: what was not saved yet goes now.
			window.clearTimeout(board.timer);
			board.timer = undefined;
			if (board.dirty && !board.saving) void api.saveChatNotes(chatId, board.notes).catch(() => undefined);
		};
	}, [chatId]);

	const set = useCallback((next: ChatNote[], draw: boolean) => {
		const board = held.current;
		board.notes = next;
		board.dirty = true;
		if (draw) setNotes(next);
		setStatus('saving');
		window.clearTimeout(board.timer);
		board.timer = window.setTimeout(() => void save(), saveDelay);
	}, [save]);

	const add = useCallback((place: { x: number; y: number }) => {
		const board = held.current;
		if (!board.chatId || board.notes.length >= maxNotes) return undefined;
		const id = newId();
		const color: ChatNoteColor = board.notes.at(-1)?.color ?? 'yellow';
		set([...board.notes, { id, x: Math.round(place.x), y: Math.round(place.y), width: noteSize.width, height: noteSize.height, color, text: '' }], true);
		return id;
	}, [set]);
	const change = useCallback((id: string, patch: Partial<Omit<ChatNote, 'id'>>, draw = true) => {
		set(held.current.notes.map((note) => (note.id === id ? { ...note, ...patch } : note)), draw);
	}, [set]);
	const raise = useCallback((id: string) => {
		const board = held.current.notes;
		const note = board.find((candidate) => candidate.id === id);
		if (note && board.at(-1) !== note) set([...board.filter((candidate) => candidate !== note), note], true);
	}, [set]);
	const remove = useCallback((id: string) => set(held.current.notes.filter((note) => note.id !== id), true), [set]);

	return { notes, status, add, change, raise, remove };
}

function newId() {
	return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}
