import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ClaudeSession } from '../../lib/types';
import { api } from '../../shared/api';
import { idlePollMs } from './useChats';

export interface ClaudeSessions {
	/** Last active first. Unset until the first read. */
	list?: ClaudeSession[];
	/** The section of the left nav shows its sessions. */
	open: boolean;
	setOpen: (open: boolean) => void;
}

/**
 * The person's Claude sessions for the left nav and the page. The collapsed section shows a count, so the list is read
 * once, and again when the person comes back to the window. It is polled only while someone sees it.
 */
export function useClaudeSessions(enabled: boolean, { navShown, pageOpen }: { /** The left nav has room for the section and is on the screen. */ navShown: boolean; /** The page of a Claude session is open. */ pageOpen: boolean }): ClaudeSessions {
	const [list, setList] = useState<ClaudeSession[]>();
	const [open, setOpen] = useState(false);
	const version = useRef(0);
	const seen = pageOpen || (open && navShown);

	const refresh = useCallback(() => {
		const asked = ++version.current;
		void api.claudeSessions().then((sessions) => { if (asked === version.current) setList((held) => (JSON.stringify(held) === JSON.stringify(sessions) ? held : sessions)); }).catch(() => undefined);
	}, []);

	useEffect(() => {
		if (!enabled) return;
		const whenVisible = () => { if (document.visibilityState !== 'hidden') refresh(); };
		if (seen || version.current === 0) refresh();
		const timer = seen ? window.setInterval(whenVisible, idlePollMs) : undefined;
		document.addEventListener('visibilitychange', whenVisible);
		return () => {
			window.clearInterval(timer);
			document.removeEventListener('visibilitychange', whenVisible);
		};
	}, [enabled, refresh, seen]);

	return useMemo(() => ({ list: enabled ? list : undefined, open, setOpen }), [enabled, list, open]);
}
