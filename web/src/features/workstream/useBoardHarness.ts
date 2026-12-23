import { useEffect, useMemo, useRef, useState } from 'react';
import type { HarnessClient } from '../harness/harnessClient';
import { apiHarnessClient } from '../harness/harnessClient';
import { loadHarnessClient, wantsHarnessFixture } from '../harness/loadHarnessClient';
import { harnessPosition, notifyHarnessMoved } from '../harness/moved';
import { useHarness } from '../harness/useHarness';
import type { HarnessController } from '../harness/useHarness';
import { useHarnessEvents } from '../harness/useHarnessEvents';

/** The harness of a page, kept fresh by its event feed. `enabled` false reads nothing. */
export function useBoardHarness(enabled = true): HarnessController {
	const [client, setClient] = useState<HarnessClient>(() => apiHarnessClient);
	useEffect(() => {
		if (wantsHarnessFixture()) void loadHarnessClient().then(setClient);
	}, []);
	const harness = useHarness(client, enabled);
	const active = enabled && Boolean(harness.state.status?.enabled);
	useHarnessEvents(harness, active);
	// The left nav shows which chats wait or work, on every page.
	const position = useMemo(() => harnessPosition(harness.state), [harness.state]);
	const told = useRef(position);
	useEffect(() => {
		if (told.current !== undefined && told.current !== position) notifyHarnessMoved();
		told.current = position;
	}, [position]);
	return harness;
}
