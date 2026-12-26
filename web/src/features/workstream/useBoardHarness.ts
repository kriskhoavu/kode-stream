import { useEffect, useState } from 'react';
import type { HarnessClient } from '../harness/harnessClient';
import { apiHarnessClient } from '../harness/harnessClient';
import { loadHarnessClient, wantsHarnessFixture } from '../harness/loadHarnessClient';
import { useHarness } from '../harness/useHarness';
import type { HarnessController } from '../harness/useHarness';
import { useHarnessEvents } from '../harness/useHarnessEvents';

/** The harness, kept fresh by its event feed. Every part of the app reads the same one. `enabled` false reads nothing. */
export function useBoardHarness(enabled = true): HarnessController {
	const [client, setClient] = useState<HarnessClient>(() => apiHarnessClient);
	useEffect(() => {
		if (wantsHarnessFixture()) void loadHarnessClient().then(setClient);
	}, []);
	const harness = useHarness(client, enabled);
	const active = enabled && Boolean(harness.state.status?.enabled);
	useHarnessEvents(harness, active);
	return harness;
}
