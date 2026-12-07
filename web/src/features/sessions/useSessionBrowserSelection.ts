import { useEffect, useRef, useState } from 'react';
import { readStringPreference, writePreference } from '../../shared/preferences/store';
import { byLiveThenNewest } from './agentSessions';
import type { AgentSession } from './agentSessions';

// On open, a Live-only filter that hides the remembered session is turned off.
// With openLatest the browser opens on the latest session instead, live first, and keeps to the latest while sessions
// arrive, until the person picks one.
export function useSessionBrowserSelection(persistKey: string, rows: AgentSession[], visibleRows: AgentSession[], liveOnly: boolean, setLiveOnly: (value: boolean) => void, openLatest = false) {
	const storageKey = `sessionBrowser.selection.${persistKey}`;
	const remembered = () => (openLatest ? undefined : readStringPreference(storageKey, '') || undefined);
	const [selectedId, setSelectedId] = useState<string | undefined>(remembered);
	const restoring = useRef(true);
	const following = useRef(openLatest);

	useEffect(() => {
		setSelectedId(remembered());
		restoring.current = true;
		following.current = openLatest;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [storageKey]);

	useEffect(() => {
		if (rows.length === 0) return;
		if (following.current) {
			const latest = visibleRows.slice().sort(byLiveThenNewest)[0];
			if (latest && latest.id !== selectedId) setSelectedId(latest.id);
			return;
		}
		const opening = restoring.current;
		restoring.current = false;
		const stillExists = Boolean(selectedId && rows.some((row) => row.id === selectedId));
		if (stillExists && visibleRows.some((row) => row.id === selectedId)) return;
		if (stillExists && liveOnly && opening) { setLiveOnly(false); return; }
		const next = visibleRows.slice().sort(byLiveThenNewest)[0];
		setSelectedId(next?.id);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [rows, visibleRows, selectedId, liveOnly, storageKey]);

	const select = (id: string | undefined) => {
		following.current = false;
		setSelectedId(id);
		writePreference(storageKey, id ?? '');
	};

	return { selectedId, select };
}
