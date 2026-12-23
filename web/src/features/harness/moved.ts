import type { HarnessState } from './harnessState';

const movedEvent = 'kode-stream:harness-moved';

/** Says that a run started, reached another step or ended, or that a gate opened or closed. */
export function notifyHarnessMoved() {
	window.dispatchEvent(new Event(movedEvent));
}

export function onHarnessMoved(listener: () => void): () => void {
	window.addEventListener(movedEvent, listener);
	return () => window.removeEventListener(movedEvent, listener);
}

/** What the runs and the gates that wait look like from outside. It stays the same while an agent only makes progress. */
export function harnessPosition(state: HarnessState): string | undefined {
	if (!state.loaded) return undefined;
	return JSON.stringify([
		Object.values(state.runs).map((run) => [run.id, run.state, run.currentStage?.kind, run.currentStage?.state]).sort(),
		Object.values(state.approvals).filter((approval) => approval.state === 'requested').map((approval) => approval.id).sort(),
		Object.keys(state.tasks).sort()
	]);
}
