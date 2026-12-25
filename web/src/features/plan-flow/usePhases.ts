import { useEffect, useRef, useState } from 'react';
import { api } from '../../shared/api';
import type { PlanPhase } from './planPhases';
import { implementationPlanFile, readPhases } from './planPhases';

export type PhasesState = { state: 'loading' } | { state: 'missing'; message?: string } | { state: 'error'; message: string } | { state: 'read'; phases: PlanPhase[] };

// usePhases reads the plan's implementation plan once per source key. `load` returns undefined when the plan has none, or
// why it cannot be read. With `pollMs` it reads again on that interval and changes the state only when the plan changed,
// so a checkbox an agent ticks shows without a commit.
export function usePhases(key: string | undefined, load: (signal: AbortSignal) => Promise<string | { missing: string } | undefined>, pollMs?: number): PhasesState {
	const [state, setState] = useState<PhasesState>({ state: 'loading' });
	// The interval may change while the key stays, so the loop reads it each time rather than starting over.
	const poll = useRef(pollMs);
	poll.current = pollMs;
	useEffect(() => {
		if (!key) { setState({ state: 'missing' }); return; }
		const controller = new AbortController();
		let last: string | undefined;
		const read = (first: boolean) => load(controller.signal)
			.then((markdown) => {
				if (controller.signal.aborted) return;
				const seen = typeof markdown === 'string' ? `read:${markdown}` : markdown === undefined ? 'missing' : `missing:${markdown.missing}`;
				if (seen === last) return;
				last = seen;
				setState(markdown === undefined ? { state: 'missing' } : typeof markdown === 'string' ? { state: 'read', phases: readPhases(markdown) } : { state: 'missing', message: markdown.missing });
			})
			.catch((caught) => { if (!controller.signal.aborted && first) setState({ state: 'error', message: caught instanceof Error ? caught.message : 'The plan could not be read.' }); });
		setState({ state: 'loading' });
		void read(true);
		let timer: number | undefined;
		const next = () => {
			if (!poll.current) return;
			timer = window.setTimeout(() => { void (document.hidden ? Promise.resolve() : read(false)).finally(() => { if (!controller.signal.aborted) next(); }); }, poll.current);
		};
		next();
		return () => { controller.abort(); window.clearTimeout(timer); };
		// `load` is rebuilt on every render. The key names what it reads.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [key, Boolean(pollMs)]);
	return state;
}

// useItemPhases reads the phases of a plan item's implementation-plan.md as the checkout holds it, again every `pollMs`
// while an agent works on it.
export function useItemPhases(itemId: string | undefined, commit?: string, pollMs?: number): PhasesState {
	return usePhases(itemId && `${itemId}:${commit ?? ''}`, async (signal) => {
		const files = await api.files(itemId!, undefined, signal);
		const file = files.find((candidate) => candidate.path === implementationPlanFile);
		return file ? (await api.file(itemId!, file.id, undefined, signal)).content : undefined;
	}, pollMs);
}
