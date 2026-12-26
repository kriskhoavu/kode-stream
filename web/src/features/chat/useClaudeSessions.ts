import { useCallback, useRef, useState } from 'react';
import type { ClaudeSession } from '../../lib/types';
import { api } from '../../shared/api';
import { idlePollMs } from './useChats';
import { usePoll } from './usePoll';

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

	usePoll(enabled && seen, refresh, idlePollMs);
	return enabled ? list : undefined;
}
