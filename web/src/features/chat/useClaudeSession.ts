import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatPage, ClaudeSession, ClaudeTurn } from '../../lib/types';
import { api, ApiError } from '../../shared/api';

export const sessionPollMs = 3000;

/** The entries of a session's transcript that the page holds. An entry keeps its position, because a transcript only grows. */
export interface HeldTurns {
	turns: ClaudeTurn[];
	/** The position of the first held entry, and the cursor of the older ones. */
	before: number;
	/** How many of `turns` came from older pages. */
	older: number;
}

/** The held entries with the newest page of the transcript. */
export function withNewest(held: HeldTurns | undefined, page: ChatPage): HeldTurns {
	const at = held ? page.before - held.before : -1;
	// More than one page is new, or the file is another one.
	if (!held || at < 0 || at > held.turns.length || at + page.turns.length < held.turns.length) return { ...page, older: 0 };
	if (JSON.stringify(held.turns.slice(at)) === JSON.stringify(page.turns)) return held;
	return { ...held, turns: [...held.turns.slice(0, at), ...page.turns] };
}

export interface ClaudeSessionView {
	/** The turns to draw, without the thoughts. Unset until the first page is read. */
	turns?: ClaudeTurn[];
	/** The position of the first turn. It goes down when older turns come in. */
	first: number;
	/** `missing` is a session that is not in the list, for example because Claude Code removed it. */
	status: 'loading' | 'ready' | 'missing' | 'offline';
	loadOlder: () => void;
}

/** Reads one Claude session. It reads the newest turns again while the session runs, and when the list says that the session changed. */
export function useClaudeSession(sessionId: string, session: Pick<ClaudeSession, 'state' | 'updatedAt'> | undefined): ClaudeSessionView {
	const current = useRef<HeldTurns>(undefined);
	const [held, setHeld] = useState<HeldTurns>();
	const [status, setStatus] = useState<ClaudeSessionView['status']>('loading');
	const reading = useRef(false);
	const keep = useCallback((next: HeldTurns) => { current.current = next; setHeld(next); }, []);
	const running = session?.state !== undefined;

	useEffect(() => {
		const controller = new AbortController();
		const { signal } = controller;
		let timer: number | undefined;
		let busy = false;
		const read = async () => {
			busy = true;
			let again = running;
			try {
				const page = await api.claudeSessionTurns(sessionId, undefined, signal);
				if (signal.aborted) return;
				keep(withNewest(current.current, page));
				setStatus('ready');
			} catch (error) {
				if (signal.aborted) return;
				if (isGone(error)) { setStatus('missing'); return; }
				setStatus('offline');
				again = true;
			} finally {
				busy = false;
			}
			// The next read waits for this one, because a read of a long session takes time.
			if (again) timer = window.setTimeout(whenVisible, sessionPollMs);
		};
		const whenVisible = () => {
			window.clearTimeout(timer);
			if (!busy && document.visibilityState !== 'hidden') void read();
		};
		void read();
		document.addEventListener('visibilitychange', whenVisible);
		return () => {
			controller.abort();
			window.clearTimeout(timer);
			document.removeEventListener('visibilitychange', whenVisible);
		};
	}, [keep, running, session?.updatedAt, sessionId]);

	const loadOlder = useCallback(() => {
		const cursor = current.current?.before;
		if (!cursor || reading.current) return;
		reading.current = true;
		void api.claudeSessionTurns(sessionId, cursor).then((page) => {
			const now = current.current;
			// The text may have been read again meanwhile, and then the cursor is an old one.
			if (now?.before === cursor) keep({ turns: [...page.turns, ...now.turns], before: page.before, older: now.older + page.turns.length });
		}).catch((error: unknown) => { if (isGone(error)) setStatus('missing'); }).finally(() => { reading.current = false; });
	}, [keep, sessionId]);

	const view = useMemo(() => ({ turns: held?.turns.filter(isShown), first: held ? -held.turns.slice(0, held.older).filter(isShown).length : 0 }), [held]);
	// A page of thoughts alone draws nothing that the person could scroll.
	useEffect(() => { if (view.turns?.length === 0) loadOlder(); }, [loadOlder, view]);

	return { ...view, status, loadOlder };
}

function isShown(turn: ClaudeTurn): boolean {
	return turn.role !== 'thinking';
}

function isGone(error: unknown): boolean {
	return error instanceof ApiError && error.status === 404;
}
