import { cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaudeTranscript, HarnessAgentRun, HarnessRun, HarnessRunDetail, SafeSessionRecord } from '../../lib/types';
import { approval, task } from '../harness/testData';
import { frontTab, useSessionWindow } from '../ai-session/terminalSessions';
import { ChatsContext } from '../chat/chatSessions';
import { chat, question } from '../chat/testData';
import type { HarnessSessionRow } from '../sessions/agentSessions';
import { CrewView } from './CrewView';

const records = vi.hoisted(() => ({ value: [] as SafeSessionRecord[] }));
const transcripts = vi.hoisted(() => ({ value: [] as ClaudeTranscript[] }));
const harness = vi.hoisted(() => ({ rows: [] as HarnessSessionRow[], approve: vi.fn(), reject: vi.fn() }));

vi.mock('../../shared/api', () => ({ api: {
	aiSessionRecords: vi.fn(() => Promise.resolve(records.value)),
	claudeTranscripts: vi.fn(() => Promise.resolve(transcripts.value))
} }));
vi.mock('./CanvasSessionsView', () => ({
	useHarnessSessions: () => ({ rows: harness.rows, controller: { state: { status: { enabled: true }, approvals: {}, decisions: {} }, approve: harness.approve, reject: harness.reject } })
}));

afterEach(cleanup);

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const agent = (id: string, role: HarnessAgentRun['role'], round: number, state: HarnessAgentRun['state'], patch: Partial<HarnessAgentRun> = {}): HarnessAgentRun => ({ id, runId: 'run-1', stageId: 's', role, round, engine: 'claudecode', model: 'opus', state, startedAt: ago(10 - round), turns: 4, durationMs: 120_000, costUsd: 0.5, blocking: 0, advisory: 0, ...patch });

function harnessRow(key: string, runState: HarnessRun['state'], agents: HarnessAgentRun[], patch: { approvals?: HarnessRunDetail['approvals']; stage?: HarnessRun['currentStage']; startedAt?: string; finishedAt?: string } = {}): HarnessSessionRow {
	const run = { id: `run-${key}`, taskId: `task-${key}`, workspaceId: 'ws', branch: `harness/${key}-1`, state: runState, currentStage: patch.stage, startedAt: patch.startedAt ?? ago(20), finishedAt: patch.finishedAt, revision: 1 } as unknown as HarnessRun;
	return { key, task: task(key, { title: `Title ${key}` }), runs: [{ run, task: task(key), stages: [], approvals: patch.approvals ?? [], agentRuns: agents } as unknown as HarnessRunDetail] };
}

const transcript = (sessionId: string, topic: string, lastActiveAt: string): ClaudeTranscript => ({ sessionId, branch: 'main', startedAt: ago(60), lastActiveAt, messages: 12, topic, itemIds: [] });

function column(name: string): HTMLElement {
	return screen.getByRole('region', { name });
}

function cardsIn(name: string): string[] {
	return [...column(name).querySelectorAll('.crew-card')].map((card) => card.getAttribute('aria-label') ?? '');
}

function card(name: string, key: string): HTMLElement {
	return column(name).querySelector(`.crew-card[aria-label^="${key} "]`) as HTMLElement;
}

beforeEach(() => {
	harness.approve.mockReset();
	harness.rows = [
		harnessRow('AT-812', 'running', [agent('p1', 'planner', 1, 'succeeded'), agent('c1', 'plan_reviewer', 1, 'succeeded', { verdict: 'approve' })], { approvals: [approval('gate-1', 'task-AT-812', { runId: 'run-AT-812' })], stage: { kind: 'plan_approval', state: 'awaiting_approval' } as unknown as HarnessRun['currentStage'] }),
		harnessRow('AT-761', 'running', [agent('b1', 'coder', 1, 'succeeded'), agent('r1', 'code_reviewer', 1, 'succeeded', { verdict: 'changes_requested' }), agent('b2', 'coder', 2, 'running', { progress: 'Edit · LineItemService.java' })]),
		harnessRow('AT-664', 'passed', [agent('p9', 'planner', 1, 'succeeded')], { finishedAt: ago(120) }),
		harnessRow('AT-500', 'passed', [agent('p8', 'planner', 1, 'succeeded')], { startedAt: ago(5000), finishedAt: ago(4800) })
	];
	records.value = [{ id: 'session-1', workspaceId: 'ws', provider: 'codex', intent: 'Settings cache', requestedBranch: 'main', state: 'running', startedAt: ago(5), lastKnownAt: ago(0), live: true }];
	transcripts.value = [transcript('conv-1', 'Build notification', ago(1)), transcript('conv-2', 'Side chat', ago(180)), transcript('conv-3', 'Old talk', ago(3000))];
});

describe('CrewView', () => {
	it('sorts every agent into the column of what it asks of the person, and leaves out what stopped over a day ago', async () => {
		render(<CrewView workspaceId="ws" checkoutBranch="main" onOpenSession={vi.fn()} />);
		expect(await screen.findByText('Settings cache')).toBeInTheDocument();
		expect(cardsIn('Needs you')).toEqual(['AT-812 headless run, Waiting on you']);
		expect(cardsIn('Working').sort()).toEqual(['AT-761 headless run, Working', 'Build notification, Claude Code, active', 'Settings cache, interactive, Running'].sort());
		expect(cardsIn('Recent · 24 h').sort()).toEqual(['AT-664 headless run, Done', 'Side chat, Claude Code, idle'].sort());
		expect(screen.queryByText('Old talk')).not.toBeInTheDocument();
		expect(screen.queryByText('Title AT-500')).not.toBeInTheDocument();
		expect(screen.getByText(/working ·/).closest('p')).toHaveTextContent('3 working · 1 needs you · 1 done in the last day');
	});

	it('shows where a run is in its steps and what its working agent does now', async () => {
		render(<CrewView workspaceId="ws" checkoutBranch="main" onOpenSession={vi.fn()} />);
		await screen.findByText('Settings cache');
		const building = card('Working', 'AT-761');
		expect(building).toHaveTextContent('Edit · LineItemService.java');
		expect(building.querySelector('.agent-face')).toHaveAttribute('data-mood', 'working');
		const waiting = card('Needs you', 'AT-812');
		expect(waiting.querySelector('.crew-steps')).toHaveAttribute('aria-label', 'Step 2 of 6: You');
	});

	it("answers a run's gate on its card and opens each kind of agent in Sessions", async () => {
		const onOpenSession = vi.fn();
		render(<CrewView workspaceId="ws" checkoutBranch="main" onOpenSession={onOpenSession} />);
		await screen.findByText('Settings cache');
		const waiting = card('Needs you', 'AT-812');
		fireEvent.click(within(waiting).getByRole('button', { name: 'Approve' }));
		expect(harness.approve).toHaveBeenCalledWith(expect.objectContaining({ id: 'gate-1' }), undefined);
		fireEvent.click(within(waiting).getByRole('button', { name: 'Open' }));
		expect(onOpenSession).toHaveBeenLastCalledWith('harness:AT-812');
		fireEvent.click(screen.getByRole('button', { name: 'Settings cache' }));
		expect(onOpenSession).toHaveBeenLastCalledWith('session-1');
		fireEvent.click(screen.getByRole('button', { name: 'Build notification' }));
		expect(onOpenSession).toHaveBeenLastCalledWith('terminal:conv-1');
	});

	it('puts the chat of a card that asks in Needs you, and opens its window', async () => {
		records.value = [{ id: 'chat-a', workspaceId: 'ws', provider: 'claude', intent: 'chat', requestedBranch: 'main', state: 'running', startedAt: ago(5), lastKnownAt: ago(0), live: true }];
		const onOpenSession = vi.fn();
		const crew = (state: 'asking' | 'answering') => <ChatsContext.Provider value={[chat('a', { title: 'Fix the retry', state, question: state === 'asking' ? question('q1') : undefined })]}><CrewView workspaceId="ws" checkoutBranch="main" onOpenSession={onOpenSession} /></ChatsContext.Provider>;
		const shown = render(crew('asking'));
		await screen.findByText('Needs you: allow it to edit plan.md');
		expect(cardsIn('Needs you')).toContain('Fix the retry, chat, Needs you');
		fireEvent.click(screen.getByRole('button', { name: 'Fix the retry' }));
		expect(onOpenSession).not.toHaveBeenCalled();
		expect(frontTab(renderHook(() => useSessionWindow()).result.current)).toBe('chat-a');
		shown.rerender(crew('answering'));
		expect(cardsIn('Working')).toContain('Fix the retry, chat, Running');
	});

	it('says what each empty column means', async () => {
		harness.rows = [];
		records.value = [];
		transcripts.value = [];
		render(<CrewView workspaceId="ws" checkoutBranch="main" onOpenSession={vi.fn()} />);
		expect(await screen.findByText('Nothing is waiting for you.')).toBeInTheDocument();
		expect(screen.getByText('No agent is working now.')).toBeInTheDocument();
		expect(screen.getByText('Nothing finished in the last day.')).toBeInTheDocument();
	});
});
