import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClaudeSession } from '../../lib/types';
import { api } from '../../shared/api';
import { idlePollMs } from './useChats';

/**
 * The person's Claude sessions for the left nav and the pages, last active first. Unset until the first read. A read
 * scans the transcripts, so the list is read only while someone sees it.
 */
export function useClaudeSessions(enabled: boolean, seen: boolean): ClaudeSession[] | undefined {
	const [list, setList] = useState<ClaudeSession[]>();
	const version = useRef(0);

	const refresh = useCallback(() => {
		const asked = ++version.current;
		void api.claudeSessions().then((sessions) => { if (asked === version.current) setList((held) => (JSON.stringify(held) === JSON.stringify(sessions) ? held : sessions)); }).catch(() => undefined);
	}, []);

	useEffect(() => {
		if (!enabled || !seen) return;
		const whenVisible = () => { if (document.visibilityState !== 'hidden') refresh(); };
		refresh();
		const timer = window.setInterval(whenVisible, idlePollMs);
		document.addEventListener('visibilitychange', whenVisible);
		return () => {
			window.clearInterval(timer);
			document.removeEventListener('visibilitychange', whenVisible);
		};
	}, [enabled, refresh, seen]);

	return enabled ? list : undefined;
}
