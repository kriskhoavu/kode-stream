import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GlobalSessionRow, HarnessAgentRun, HarnessRun, HarnessRunDetail, HarnessTask, SafeSessionRecord } from '../../lib/types';
import type { HarnessSessionRow, TerminalSessionRow } from './agentSessions';
import { writePreference } from '../../shared/preferences/store';
import { SessionBrowser } from './SessionBrowser';
import { openEmbeddedSession, showSessionWindow } from '../ai-session/terminalSessions';

vi.mock('./TerminalSessionDetail', async () => {
	const { useState } = await import('react');
	return {
		TerminalSessionDetail: ({ row, onResumed }: { row: TerminalSessionRow; onResumed?: (result: unknown) => void }) => {
			// What the detail holds, such as a refused resume, lives as long as this.
			const [first] = useState(row.transcript.sessionId);
			return <div data-testid="mock-transcript" data-session={row.transcript.sessionId} data-first={first}><button type="button" onClick={() => onResumed?.({ session: { id: 'resumed-1' } })}>Continue here</button></div>;
		}
	};
});
vi.mock('../ai-session/terminalSessions', async (original) => ({
	...await original<typeof import('../ai-session/terminalSessions')>(),
	openEmbeddedSession: vi.fn(),
	showSessionWindow: vi.fn(),
	useSessionPlace: () => ({ place: 'docked', activity: 'Reading the retry tests' })
}));

function record(overrides: Partial<SafeSessionRecord> = {}): SafeSessionRecord {
	return { id: 'session-1', workspaceId: 'workspace-1', provider: 'codex', intent: 'Investigate flaky test', requestedBranch: 'main', state: 'running', startedAt: new Date(Date.now() - 60_000).toISOString(), lastKnownAt: '', live: true, ...overrides };
}

function row(overrides: Partial<SafeSessionRecord> = {}, rowOverrides: Partial<GlobalSessionRow> = {}): GlobalSessionRow {
	return { record: record(overrides), workspaceName: 'Workspace One', checkoutBranch: 'main', ...rowOverrides };
}

function openGroups() {
	for (const toggle of document.querySelectorAll('.session-browser-group-toggle[aria-expanded="false"]')) fireEvent.click(toggle);
}

function sessionRow(): HTMLElement | null {
	return screen.queryByTitle("Show this session's window");
}

describe('SessionBrowser', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		localStorage.clear();
	});

	it('groups rows by plan and shows a state glyph and label for each state', () => {
		const rows = [
			row({ id: 'a', state: 'running', live: true }, { planTitle: 'Plan A' }),
			row({ id: 'b', state: 'exited', live: false, exitCode: 0 }, { planTitle: 'Plan B' }),
			row({ id: 'c', state: 'failed', live: false, exitCode: 1 }, { planTitle: 'Plan C' }),
			row({ id: 'd', state: 'cancelled', live: false }, { planTitle: 'Plan D' })
		];
		render(<SessionBrowser rows={rows} grouping="plan" persistKey="test" onStop={vi.fn()} onReload={vi.fn()} />);
		fireEvent.click(screen.getByRole('button', { name: 'Live only' }));
		const groupTitles = [...document.querySelectorAll('.session-browser-group-title > button > span:nth-child(2)')].map((element) => element.textContent);
		expect(groupTitles).toEqual(['Plan A', 'Plan B', 'Plan C', 'Plan D']);
		openGroups();
		expect(screen.getByRole('button', { name: 'Plan A, Running' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Plan B, Exited' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Plan C, Failed' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Plan D, Cancelled' })).toBeInTheDocument();
	});

	it('groups by workspace then plan when grouping is workspace-plan', () => {
		const rows = [
			row({ id: 'a' }, { planTitle: 'Plan A', workspaceName: 'Workspace One' }),
			row({ id: 'b', live: false, state: 'exited', exitCode: 0 }, { planTitle: 'Plan B', workspaceName: 'Workspace Two' })
		];
		render(<SessionBrowser rows={rows} grouping="workspace-plan" persistKey="test" onStop={vi.fn()} onReload={vi.fn()} />);
		fireEvent.click(screen.getByRole('button', { name: 'Live only' }));
		const groupTitles = [...document.querySelectorAll('.session-browser-group-title > button > span:nth-child(2)')].map((element) => element.textContent);
		expect(groupTitles).toEqual(['Workspace One · Plan A', 'Workspace Two · Plan B']);
	});

	it('filters by title and provider text', () => {
		const rows = [
			row({ id: 'a', provider: 'codex' }, { planTitle: 'Ship the thing' }),
			row({ id: 'b', provider: 'claude', live: false, state: 'exited', exitCode: 0 }, { planTitle: 'Fix the bug' })
		];
		render(<SessionBrowser rows={rows} grouping="plan" persistKey="test" onStop={vi.fn()} onReload={vi.fn()} />);
		fireEvent.click(screen.getByRole('button', { name: 'Live only' }));
		fireEvent.change(screen.getByRole('searchbox', { name: 'Filter sessions' }), { target: { value: 'bug' } });
		expect(screen.queryByRole('button', { name: 'Ship the thing, Running' })).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Fix the bug, Exited' })).toBeInTheDocument();
	});

	it('defaults Live only to on when a session is live, and hides finished sessions until toggled off', () => {
		const rows = [
			row({ id: 'a', live: true, state: 'running' }, { planTitle: 'Live plan' }),
			row({ id: 'b', live: false, state: 'exited', exitCode: 0 }, { planTitle: 'Finished plan' })
		];
		render(<SessionBrowser rows={rows} grouping="plan" persistKey="test" onStop={vi.fn()} onReload={vi.fn()} />);
		expect(screen.getByRole('button', { name: 'Live only' })).toHaveAttribute('aria-pressed', 'true');
		expect(screen.getByRole('button', { name: 'Live plan, Running' })).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Finished plan, Exited' })).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Live only' }));
		openGroups();
		expect(screen.getByRole('button', { name: 'Finished plan, Exited' })).toBeInTheDocument();
	});

	it('selects a session on click, marks it aria-current, and shows its facts with the row of its window', () => {
		const rows = [row({ id: 'a' }, { planTitle: 'Plan A' })];
		render(<SessionBrowser rows={rows} grouping="plan" persistKey="test-select" onStop={vi.fn()} onReload={vi.fn()} />);
		const card = screen.getByRole('button', { name: 'Plan A, Running' });
		fireEvent.click(card);
		expect(card).toHaveAttribute('aria-current', 'true');
		expect(screen.getByText('Launch commit')).toBeInTheDocument();
		expect(sessionRow()).toHaveTextContent('Codex');
		expect(sessionRow()).toHaveTextContent('Reading the retry tests');
		expect(sessionRow()).toHaveTextContent('Docked on the right');
		fireEvent.click(sessionRow()!);
		expect(showSessionWindow).toHaveBeenCalledWith(rows[0].record);
	});

	it('moves the selection with arrow keys and opens it with Enter', () => {
		const rows = [
			row({ id: 'a', startedAt: new Date(Date.now() - 5000).toISOString() }, { planTitle: 'Plan A' }),
			row({ id: 'b', startedAt: new Date(Date.now() - 1000).toISOString() }, { planTitle: 'Plan B' })
		];
		render(<SessionBrowser rows={rows} grouping="plan" persistKey="test-keys" onStop={vi.fn()} onReload={vi.fn()} />);
		const first = screen.getByRole('button', { name: 'Plan B, Running' });
		const second = screen.getByRole('button', { name: 'Plan A, Running' });
		expect(first).toHaveAttribute('tabIndex', '0');
		fireEvent.keyDown(first, { key: 'ArrowDown' });
		expect(second).toHaveAttribute('aria-current', 'true');
		fireEvent.keyDown(second, { key: 'Enter' });
		expect(screen.getByRole('button', { name: 'Stop Plan A session' })).toBeInTheDocument();
	});

	it('shows one session at a time, a live one as its row and an ended one as its end state', () => {
		const rows = [
			row({ id: 'a' }, { planTitle: 'Plan A' }),
			row({ id: 'b', live: false, state: 'exited', exitCode: 0 }, { planTitle: 'Plan B' })
		];
		render(<SessionBrowser rows={rows} grouping="plan" persistKey="test-single" onStop={vi.fn()} onReload={vi.fn()} />);
		expect(sessionRow()).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Live only' }));
		openGroups();
		fireEvent.click(screen.getByRole('button', { name: 'Plan B, Exited' }));
		expect(sessionRow()).toBeNull();
		expect(document.querySelectorAll('.session-browser-detail-content')).toHaveLength(1);
		expect(document.querySelector('.session-browser-terminal-lifecycle')).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Plan A, Running' }));
		expect(sessionRow()).toBeInTheDocument();
	});

	it('leaves the terminal and the changes of a session to its window', () => {
		render(<SessionBrowser rows={[row({ id: 'a' }, { planTitle: 'Plan A' })]} grouping="plan" persistKey="test-window" onStop={vi.fn()} onReload={vi.fn()} />);
		expect(document.querySelector('.embedded-terminal-panel, .session-changes-panel')).toBeNull();
		expect(screen.queryByRole('tab', { name: 'Changes' })).not.toBeInTheDocument();
	});

	it('opens a conversation resumed with Continue here in the window', async () => {
		const terminal: TerminalSessionRow = { transcript: { sessionId: 'conv-1', branch: 'main', startedAt: '', lastActiveAt: new Date().toISOString(), messages: 4, itemIds: [] }, workspaceId: 'workspace-1', planTitle: 'Plan A' };
		const onTerminalResumed = vi.fn().mockResolvedValue(undefined);
		render(<SessionBrowser rows={[]} terminals={[terminal]} harness={[]} grouping="plan" persistKey="test-resumed" onStop={vi.fn()} onReload={vi.fn()} onTerminalResumed={onTerminalResumed} />);
		fireEvent.click(screen.getByRole('button', { name: /^Plan A, in your terminal/ }));
		fireEvent.click(screen.getByRole('button', { name: 'Continue here' }));
		await waitFor(() => expect(onTerminalResumed).toHaveBeenCalledOnce());
		expect(openEmbeddedSession).toHaveBeenCalledWith({ session: { id: 'resumed-1' } });
	});

	it('draws the detail of another terminal conversation anew, so nothing of the first one stays', () => {
		const terminal = (sessionId: string, planTitle: string): TerminalSessionRow => ({ transcript: { sessionId, branch: 'main', startedAt: '', lastActiveAt: new Date().toISOString(), messages: 4, itemIds: [] }, workspaceId: 'workspace-1', planTitle });
		render(<SessionBrowser rows={[]} terminals={[terminal('conv-1', 'Plan A'), terminal('conv-2', 'Plan B')]} harness={[]} grouping="plan" persistKey="test-anew" onStop={vi.fn()} onReload={vi.fn()} />);
		openGroups();
		fireEvent.click(screen.getByRole('button', { name: /^Plan A, in your terminal/ }));
		expect(screen.getByTestId('mock-transcript')).toHaveAttribute('data-first', 'conv-1');
		fireEvent.click(screen.getByRole('button', { name: /^Plan B, in your terminal/ }));
		expect(screen.getByTestId('mock-transcript')).toHaveAttribute('data-session', 'conv-2');
		expect(screen.getByTestId('mock-transcript')).toHaveAttribute('data-first', 'conv-2');
	});

	it('confirms before stopping a live session from the detail pane', async () => {
		const onStop = vi.fn().mockResolvedValue(undefined);
		const rows = [row({ id: 'a' }, { planTitle: 'Plan A' })];
		render(<SessionBrowser rows={rows} grouping="plan" persistKey="test-stop" onStop={onStop} onReload={vi.fn()} />);
		fireEvent.click(screen.getByRole('button', { name: 'Stop Plan A session' }));
		const dialog = await screen.findByRole('dialog');
		expect(onStop).not.toHaveBeenCalled();
		fireEvent.click(within(dialog).getByRole('button', { name: 'Stop session' }));
		await waitFor(() => expect(onStop).toHaveBeenCalledWith(rows[0]));
		await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
	});

	it('shows a stop error inside the dialog when stopping fails', async () => {
		const onStop = vi.fn().mockRejectedValue(new Error('Could not stop.'));
		const rows = [row({ id: 'a' }, { planTitle: 'Plan A' })];
		render(<SessionBrowser rows={rows} grouping="plan" persistKey="test-stop-error" onStop={onStop} onReload={vi.fn()} />);
		fireEvent.click(screen.getByRole('button', { name: 'Stop Plan A session' }));
		const dialog = await screen.findByRole('dialog');
		fireEvent.click(within(dialog).getByRole('button', { name: 'Stop session' }));
		expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not stop.');
	});

	it('confirms before removing a finished session and never offers removal for a live one', async () => {
		const onRemove = vi.fn().mockResolvedValue(undefined);
		const rows = [
			row({ id: 'live', state: 'running', live: true }, { planTitle: 'Live plan' }),
			row({ id: 'finished', state: 'cancelled', live: false }, { planTitle: 'Finished plan' })
		];
		render(<SessionBrowser rows={rows} grouping="plan" persistKey="test-remove" onStop={vi.fn()} onRemove={onRemove} onReload={vi.fn()} />);
		fireEvent.click(screen.getByRole('button', { name: 'Live only' }));
		openGroups();
		expect(screen.queryByRole('button', { name: 'Remove Live plan session' })).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Remove Finished plan session' }));
		const dialog = screen.getByRole('dialog');
		expect(onRemove).not.toHaveBeenCalled();
		fireEvent.click(within(dialog).getByRole('button', { name: 'Remove session' }));
		await waitFor(() => expect(onRemove).toHaveBeenCalledWith(rows[1]));
		await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
	});

	it('offers Open on board only when the callback is given', () => {
		const rows = [row({ id: 'a' }, { planTitle: 'Plan A' })];
		const { rerender } = render(<SessionBrowser rows={rows} grouping="plan" persistKey="test-board" onStop={vi.fn()} onReload={vi.fn()} />);
		expect(screen.queryByRole('button', { name: 'Open on board' })).not.toBeInTheDocument();
		const onOpenOnBoard = vi.fn();
		rerender(<SessionBrowser rows={rows} grouping="plan" persistKey="test-board" onStop={vi.fn()} onReload={vi.fn()} onOpenOnBoard={onOpenOnBoard} />);
		fireEvent.click(screen.getByRole('button', { name: 'Open on board' }));
		expect(onOpenOnBoard).toHaveBeenCalledWith(rows[0]);
	});

	it('lists a conversation from your own terminal as interactive, and shows its transcript when selected', () => {
		const terminal: TerminalSessionRow = { transcript: { sessionId: 'conv-1', branch: 'main', startedAt: '', lastActiveAt: new Date(Date.now() - 30 * 60_000).toISOString(), messages: 4, topic: 'Bounded memory for the map search', itemIds: [] }, workspaceId: 'workspace-1', planKey: 'PM-1', planTitle: 'Plan A' };
		render(<SessionBrowser rows={[row({ id: 'a', state: 'exited', live: false }, { planTitle: 'Plan A', planKey: 'PM-1' })]} terminals={[terminal]} harness={[]} grouping="plan" persistKey="terminal" onStop={vi.fn()} onReload={vi.fn()} />);
		const card = screen.getByRole('button', { name: 'Plan A, in your terminal, idle' });
		expect(card).toHaveTextContent('Bounded memory for the map search');
		expect(card).not.toHaveTextContent('4 messages');
		expect(within(screen.getByRole('region', { name: 'Interactive' })).getByRole('button', { name: 'Plan A, in your terminal, idle' })).toBe(card);
		fireEvent.click(card);
		expect(screen.getByTestId('mock-transcript')).toHaveAttribute('data-session', 'conv-1');
	});

	it('hides group titles and shows a toolbar where every row belongs to one plan', () => {
		render(<SessionBrowser rows={[row({ id: 'a' }, { planTitle: 'Plan A', planKey: 'PM-1' })]} grouping="plan" hideGroupTitles toolbar={<button type="button">New agent</button>} persistKey="scoped" onStop={vi.fn()} onReload={vi.fn()} />);
		expect(screen.getByRole('button', { name: 'New agent' })).toBeInTheDocument();
		expect(screen.queryByRole('heading', { name: 'PM-1 · Plan A' })).not.toBeInTheDocument();
	});

	it('shows the empty message when there are no rows', () => {
		render(<SessionBrowser rows={[]} grouping="plan" persistKey="test-empty" onStop={vi.fn()} onReload={vi.fn()} emptyMessage="No sessions yet." />);
		expect(screen.getByText('No sessions yet.')).toBeInTheDocument();
	});

	it('opens only the top group, and opens or closes a group when its title is clicked', () => {
		const rows = [
			row({ id: 'a', startedAt: '2026-01-01T00:00:00.001Z' }, { planTitle: 'Plan A', planKey: 'PM-1' }),
			row({ id: 'b', startedAt: '2026-01-01T00:00:00.000Z' }, { planTitle: 'Plan B', planKey: 'PM-2' })
		];
		render(<SessionBrowser rows={rows} grouping="plan" persistKey="test-collapse" onStop={vi.fn()} onReload={vi.fn()} />);
		const toggles = [...document.querySelectorAll<HTMLButtonElement>('.session-browser-group-toggle')];
		expect(toggles.map((toggle) => toggle.getAttribute('aria-expanded'))).toEqual(['true', 'false']);
		expect(toggles[1]).toHaveTextContent('1');
		expect(screen.queryByRole('button', { name: 'Plan B, Running' })).not.toBeInTheDocument();
		fireEvent.click(toggles[1]);
		expect(screen.getByRole('button', { name: 'Plan B, Running' })).toBeInTheDocument();
		fireEvent.click(toggles[0]);
		expect(screen.queryByRole('button', { name: 'Plan A, Running' })).not.toBeInTheDocument();
		fireEvent.click(toggles[1]);
		// Every group closed is not an empty filter.
		expect(screen.queryByText('No sessions match the current filter.')).not.toBeInTheDocument();
	});

	it('keeps the card list reachable by falling the roving tabindex back to the first visible row when the selection is filtered out', () => {
		const rows = [
			row({ id: 'a', intent: 'Ship the thing' }, { planTitle: undefined }),
			row({ id: 'b', intent: 'Fix the bug' }, { planTitle: undefined })
		];
		render(<SessionBrowser rows={rows} grouping="plan" persistKey="test-roving" onStop={vi.fn()} onReload={vi.fn()} />);
		openGroups();
		fireEvent.click(screen.getByRole('button', { name: 'Ship the thing, Running' }));
		fireEvent.change(screen.getByRole('searchbox', { name: 'Filter sessions' }), { target: { value: 'bug' } });
		expect(screen.queryByRole('button', { name: 'Ship the thing, Running' })).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Fix the bug, Running' })).toHaveAttribute('tabIndex', '0');
	});

	it('turns Live only off instead of dropping a remembered selection that Live-only would hide', () => {
		const rows = [
			row({ id: 'a', live: true, state: 'running' }, { planTitle: 'Live plan' }),
			row({ id: 'b', live: false, state: 'exited', exitCode: 0 }, { planTitle: 'Finished plan' })
		];
		writePreference('sessionBrowser.selection.test-remembered-hidden', 'b');
		render(<SessionBrowser rows={rows} grouping="plan" persistKey="test-remembered-hidden" onStop={vi.fn()} onReload={vi.fn()} />);
		expect(screen.getByRole('button', { name: 'Live only' })).toHaveAttribute('aria-pressed', 'false');
		expect(screen.getByRole('button', { name: 'Finished plan, Exited' })).toHaveAttribute('aria-current', 'true');
		expect(screen.getByRole('button', { name: 'Finished plan, Exited' })).toHaveAttribute('tabIndex', '0');

		fireEvent.click(screen.getByRole('button', { name: 'Live only' }));
		expect(screen.getByRole('button', { name: 'Live only' })).toHaveAttribute('aria-pressed', 'true');
		expect(screen.queryByRole('button', { name: 'Finished plan, Exited' })).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Live plan, Running' })).toHaveAttribute('aria-current', 'true');
	});

	it('remembers the selected session per persistKey across remounts', () => {
		const rows = [
			row({ id: 'a', startedAt: new Date(Date.now() - 5000).toISOString() }, { planTitle: 'Plan A' }),
			row({ id: 'b', startedAt: new Date(Date.now() - 1000).toISOString() }, { planTitle: 'Plan B' })
		];
		const { unmount } = render(<SessionBrowser rows={rows} grouping="plan" persistKey="test-remember" onStop={vi.fn()} onReload={vi.fn()} />);
		fireEvent.click(screen.getByRole('button', { name: 'Plan A, Running' }));
		unmount();
		render(<SessionBrowser rows={rows} grouping="plan" persistKey="test-remember" onStop={vi.fn()} onReload={vi.fn()} />);
		expect(screen.getByRole('button', { name: 'Plan A, Running' })).toHaveAttribute('aria-current', 'true');
	});

	it('opens on the latest session with openLatest, not the one remembered, and follows sessions that arrive later', () => {
		const older = row({ id: 'a', live: false, state: 'exited', exitCode: 0, startedAt: new Date(Date.now() - 60_000).toISOString() }, { planTitle: 'Plan A' });
		const newer = row({ id: 'b', live: false, state: 'exited', exitCode: 0, startedAt: new Date(Date.now() - 1000).toISOString() }, { planTitle: 'Plan B' });
		writePreference('sessionBrowser.selection.test-latest', 'a');
		const { rerender } = render(<SessionBrowser rows={[older]} grouping="plan" openLatest persistKey="test-latest" onStop={vi.fn()} onReload={vi.fn()} />);
		expect(screen.getByRole('button', { name: 'Plan A, Exited' })).toHaveAttribute('aria-current', 'true');
		rerender(<SessionBrowser rows={[older, newer]} grouping="plan" openLatest persistKey="test-latest" onStop={vi.fn()} onReload={vi.fn()} />);
		expect(screen.getByRole('button', { name: 'Plan B, Exited' })).toHaveAttribute('aria-current', 'true');
		openGroups();
		fireEvent.click(screen.getByRole('button', { name: 'Plan A, Exited' }));
		const third = row({ id: 'c', live: false, state: 'exited', exitCode: 0, startedAt: new Date().toISOString() }, { planTitle: 'Plan C' });
		rerender(<SessionBrowser rows={[older, newer, third]} grouping="plan" openLatest persistKey="test-latest" onStop={vi.fn()} onReload={vi.fn()} />);
		expect(screen.getByRole('button', { name: 'Plan A, Exited' })).toHaveAttribute('aria-current', 'true');
	});

	describe('with harness sessions', () => {
		const run = { id: 'run-1', taskId: 'task-1', workspaceId: 'workspace-1', branch: 'harness/DI-7-1', state: 'running', startedAt: new Date(Date.now() - 3_600_000).toISOString(), revision: 1, totals: { costUsd: 0, durationMs: 0, turns: 0 } } as unknown as HarnessRun;
		const task = { id: 'task-1', source: { kind: 'jira', key: 'DI-7', labels: [] }, title: 'Fix the price' } as unknown as HarnessTask;
		const agent = (id: string, round: number, state: HarnessAgentRun['state']): HarnessAgentRun => ({ id, runId: 'run-1', stageId: 's', role: 'planner', round, engine: 'claudecode', model: 'opus', state, startedAt: new Date(Date.now() - (10 - round) * 60_000).toISOString(), turns: 3, durationMs: 60_000, costUsd: 0.1, blocking: 0, advisory: 0 });
		const detail = { run, task, stages: [], approvals: [], agentRuns: [agent('agent-1', 1, 'succeeded'), agent('agent-2', 2, 'running'), agent('agent-3', 3, 'queued')] } as unknown as HarnessRunDetail;
		const harness: HarnessSessionRow[] = [{ key: 'DI-7', task, runs: [detail] }];

		it('lists one harness card per ticket under Headless, apart from the interactive sessions of the same ticket', () => {
			localStorage.clear();
			const rows = [row({ id: 'i-1', state: 'exited', live: false, exitCode: 0 }, { planTitle: 'Fix the price', planKey: 'DI-7' })];
			render(<SessionBrowser rows={rows} harness={harness} renderHarnessDetail={(selected) => <div data-testid="harness-detail">{selected.key}</div>} grouping="plan" persistKey="test-mixed" onStop={vi.fn()} onReload={vi.fn()} />);
			expect(screen.getByRole('radio', { name: 'Mode' })).toHaveAttribute('aria-checked', 'true');
			expect(screen.queryByRole('region', { name: 'Interactive' })).not.toBeInTheDocument();
			const headless = screen.getByRole('region', { name: 'Headless' });
			expect(headless.querySelector('.session-browser-group-title')).toHaveTextContent('DI-7 · Fix the price');
			const card = within(headless).getByRole('button', { name: 'DI-7 headless run, Working' });
			expect(card).toHaveTextContent('Planner · round 2');
			expect(screen.queryByRole('button', { name: /round 1/ })).not.toBeInTheDocument();
			fireEvent.click(screen.getByRole('button', { name: 'Live only' }));
			openGroups();
			const interactive = screen.getByRole('region', { name: 'Interactive' });
			expect(within(interactive).getByRole('button', { name: 'Fix the price, Exited' })).toHaveTextContent('Codex');
			fireEvent.click(within(screen.getByRole('region', { name: 'Headless' })).getByRole('button', { name: /^Headless/ }));
			expect(within(screen.getByRole('region', { name: 'Headless' })).queryByRole('button', { name: /headless run/ })).not.toBeInTheDocument();
		});

		it('groups by branch, the checked-out branch first, and opens a harness card in its own detail, not a terminal', () => {
			localStorage.clear();
			const rows = [row({ id: 'i-1', state: 'running', live: true }, { planTitle: 'Other plan' })];
			render(<SessionBrowser rows={rows} harness={harness} checkoutBranch="main" renderHarnessDetail={(selected) => <div data-testid="harness-detail">{selected.key}</div>} grouping="plan" persistKey="test-kinds" onStop={vi.fn()} onReload={vi.fn()} />);
			fireEvent.click(screen.getByRole('radio', { name: 'Branch' }));
			const sections = [...document.querySelectorAll('section.session-browser-section')].map((section) => section.getAttribute('aria-label'));
			expect(sections).toEqual(['main', 'harness/DI-7-1']);
			expect(screen.getByRole('region', { name: 'main' })).toHaveTextContent('checked out');
			expect(within(screen.getByRole('region', { name: 'main' })).getByRole('button', { name: /Other plan/ })).toBeInTheDocument();
			fireEvent.click(within(screen.getByRole('region', { name: 'harness/DI-7-1' })).getByRole('button', { name: 'DI-7 headless run, Working' }));
			expect(screen.getByTestId('harness-detail')).toHaveTextContent('DI-7');
			expect(sessionRow()).toBeNull();
			expect(localStorage.getItem('kodeStream.sessionBrowser.groupBy') ?? localStorage.getItem('sessionBrowser.groupBy')).toBe('branch');
		});

		it('shows no grouping choice when Headless is off', () => {
			render(<SessionBrowser rows={[row()]} grouping="plan" persistKey="test-plain" onStop={vi.fn()} onReload={vi.fn()} />);
			expect(screen.queryByRole('radiogroup', { name: 'Group agents by' })).not.toBeInTheDocument();
		});
	});
});
