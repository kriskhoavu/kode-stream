import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openRuntimeContext, RuntimeContextProvider } from '../app/runtimeCapabilities';
import { chat, FakeEventSource, panesOf, question } from '../features/chat/testData';
import type { Chats } from '../features/chat/useChats';
import { approval, run, stage, status, task } from '../features/harness/testData';
import type { Chat, ChatTimelineEvent, HarnessApproval, HarnessRun, HarnessStatus, HarnessTask, ItemSummary, WorkspaceConfig } from '../lib/types';
import { api, ApiError } from '../shared/api';
import { ChatPage } from './ChatPage';

const workspaces = [{ id: 'ws', name: 'Shop', path: '/work/shop', baselineBranch: 'main', sources: [] }] as unknown as WorkspaceConfig[];
const plan: ItemSummary = { id: 'p1', workspaceId: 'ws', workspaceName: 'Shop', branch: 'main', scope: 'shop', identifier: 'LN-105', title: 'Vouchers', status: 'draft', tags: [], metadataSource: 'plan.yaml', sourceMode: 'working_tree', itemPath: 'plans/LN-105' };
const ticket = (patch: Partial<HarnessTask> = {}) => task('LN-105', { id: 't1', title: 'Vouchers', ...patch });
const onCard = (change: Partial<Chat> = {}) => chat('a', { level: 'ask', itemKey: 'LN-105', onCheckout: true, workspace: { id: 'ws', name: 'Shop', linkedBy: 'person' }, ...change });
const planning = (patch: Partial<HarnessRun> = {}) => run('r1', 't1', { sourceKey: 'LN-105', currentStage: stage('r1', 'plan', { state: 'running' }), currentStageId: 'r1-plan', ...patch });

let held: { status: HarnessStatus; tasks: HarnessTask[]; runs: HarnessRun[]; approvals: HarnessApproval[]; items: ItemSummary[]; events: ChatTimelineEvent[] };
let chats: Chats;

const feed = (part: string) => FakeEventSource.instances.filter((source) => source.url.includes(part) && source.readyState !== FakeEventSource.CLOSED).at(-1);
const page = (harness = true) => <RuntimeContextProvider value={{ ...openRuntimeContext, capabilities: { ...openRuntimeContext.capabilities, harness } }}><ChatPage panes={panesOf(['a'])} chats={chats} workspaces={workspaces} compose={false} onOpenItem={vi.fn()} /></RuntimeContextProvider>;
const bar = () => screen.findByRole('region', { name: 'Run headless' });
const button = async () => within(await bar()).getByRole('button', { name: 'Run headless' });
async function open(change: Partial<Chat> = {}, harness = true) {
	chats.list = [onCard(change)];
	const shown = render(page(harness));
	await act(async () => feed('/api/chat/')?.send({ type: 'chat', chat: onCard(change) }));
	return shown;
}

beforeEach(() => {
	localStorage.clear();
	FakeEventSource.instances = [];
	vi.stubGlobal('EventSource', FakeEventSource);
	held = { status: status(), tasks: [], runs: [], approvals: [], items: [plan], events: [] };
	chats = { list: undefined, refresh: vi.fn(), put: vi.fn(), rename: vi.fn(), remove: vi.fn(), link: vi.fn(), pick: vi.fn(), pickLevel: vi.fn(), drafts: new Map() };
	vi.spyOn(api, 'chatTurns').mockResolvedValue({ turns: [{ role: 'user', text: 'Hello' }, { role: 'assistant', text: 'Hi there' }], before: 0 });
	vi.spyOn(api, 'chatNotes').mockResolvedValue([]);
	vi.spyOn(api, 'chatTimeline').mockImplementation(async () => held.events);
	vi.spyOn(api, 'harnessStatus').mockImplementation(async () => held.status);
	vi.spyOn(api, 'harnessTasks').mockImplementation(async () => held.tasks);
	vi.spyOn(api, 'harnessRuns').mockImplementation(async () => held.runs);
	vi.spyOn(api, 'harnessApprovals').mockImplementation(async () => held.approvals);
	vi.spyOn(api, 'harnessCostSummary').mockRejectedValue(new Error('none'));
	vi.spyOn(api, 'harnessSettings').mockRejectedValue(new Error('none'));
	vi.spyOn(api, 'harnessTask').mockImplementation(async () => ({ ...ticket(), body: '' }));
	vi.spyOn(api, 'harnessRun').mockImplementation(async () => ({ run: held.runs[0], task: held.tasks[0], stages: [stage('r1', 'plan', { state: 'running' })], agentRuns: [], approvals: held.approvals }));
	vi.spyOn(api, 'loadWorkstreamCheckout').mockImplementation(async () => ({ branch: 'main', items: held.items }) as never);
	vi.spyOn(api, 'gitStatus').mockResolvedValue({ workspaceId: 'ws', branch: 'main', ahead: 0, behind: 0, dirty: false, conflicted: false, changes: [] });
	vi.spyOn(api, 'gitActivity').mockResolvedValue([{ commit: 'a'.repeat(40), committedAt: '', author: '', message: '', paths: [] }]);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('Run headless over the composer', () => {
	it('says that a ready plan starts at the plan check, and a key without one at the Planner', async () => {
		await open();
		await waitFor(async () => expect(await bar()).toHaveTextContent('LN-105 has a plan. A run starts at the plan check.'));
		expect(await button()).toBeEnabled();
		cleanup();
		held.items = [];
		await open();
		await waitFor(async () => expect(await bar()).toHaveTextContent('LN-105 has no plan. A run starts at the Planner.'));
		expect(await button()).toBeEnabled();
		cleanup();
		// A queued task keeps the plan that it was given.
		held.tasks = [ticket({ plan: { path: 'plans/LN-105', commit: 'c' } as never })];
		await open();
		await waitFor(async () => expect(await bar()).toHaveTextContent('LN-105 has a plan. A run starts at the plan check.'));
	});

	it('reads the plan again after an answer, which may have written it', async () => {
		held.items = [];
		await open();
		await waitFor(async () => expect(await bar()).toHaveTextContent('has no plan'));
		held.items = [plan];
		await act(async () => feed('/api/chat/')?.send({ type: 'chat', chat: onCard({ state: 'answering' }) }));
		await waitFor(async () => expect(await bar()).toHaveTextContent('LN-105 has a plan. Claude is answering.'));
	});

	it.each<[string, () => void, string]>([
		['Headless is off', () => { held.status = status({ enabled: false }); }, 'Headless is off for this workspace. Turn it on in Settings, Headless.'],
		['the plan is on another branch', () => { held.items = [{ ...plan, sourceMode: 'snapshot', branch: 'feature/LN-105' }]; }, 'This plan is on another branch. Switch the checkout to it to start an agent.'],
		['the task has finished with no run', () => { held.tasks = [ticket({ state: 'done' })]; }, 'Headless has finished this task.'],
		['the task is blocked with no run', () => { held.tasks = [ticket({ state: 'blocked' })]; }, 'Headless is not taking this task now.'],
		['the plan cannot be read', () => { vi.mocked(api.loadWorkstreamCheckout).mockRejectedValue(new Error('no')); vi.spyOn(api, 'items').mockRejectedValue(new Error('no')); }, 'Its plan could not be read. Reload the page to try again.']
	])('says why no run can start when %s', async (_name, arrange, reason) => {
		arrange();
		await open();
		await waitFor(async () => expect(await bar()).toHaveTextContent(`LN-105 cannot run headless now. ${reason}`));
		expect(await button()).toBeDisabled();
		expect(await button()).toHaveAccessibleDescription(expect.stringContaining(reason));
	});

	it('says that Headless cannot be reached', async () => {
		vi.mocked(api.harnessStatus).mockRejectedValue(new Error('no'));
		await open();
		expect(await bar()).toHaveTextContent('LN-105 cannot run headless now. Headless could not be reached.');
	});

	it.each<[string, Partial<Chat>, string]>([
		['answers', { state: 'answering' }, 'Claude is answering. A run can start when the answer is there.'],
		['asks', { state: 'asking', question: question('q1') }, 'Claude waits for your answer. Answer it to start a run.'],
		['is open in a terminal', { terminal: 'embedded-1' }, 'This conversation is open in a terminal. End that terminal to start a run.']
	])('is off while the chat %s, and says why', async (_name, change, reason) => {
		vi.spyOn(api, 'embeddedAISession').mockRejectedValue(new Error('none'));
		await open(change);
		await waitFor(async () => expect(await bar()).toHaveTextContent(`LN-105 has a plan. ${reason}`));
		expect(await button()).toBeDisabled();
		expect(await button()).toHaveAccessibleDescription(expect.stringContaining(reason));
	});

	it('is only for a chat of a card, on a server with Headless', async () => {
		await open({ itemKey: undefined });
		await screen.findByText('Hi there');
		expect(screen.queryByRole('region', { name: 'Run headless' })).not.toBeInTheDocument();
		expect(api.harnessStatus).not.toHaveBeenCalled();
		cleanup();
		await open({}, false);
		await screen.findByText('Hi there');
		expect(screen.queryByRole('region', { name: 'Run headless' })).not.toBeInTheDocument();
		expect(api.harnessStatus).not.toHaveBeenCalled();
	});

	it('hands the card over, notes the task in the chat and opens the Agent Stream on its run', async () => {
		const started = ticket({ startRequested: true });
		const create = vi.spyOn(api, 'createHarnessTask').mockImplementation(async () => { held.tasks = [started]; return started; });
		const noted = onCard({ tasks: [{ id: 't1' }] });
		const note = vi.spyOn(api, 'recordChatTask').mockResolvedValue(noted);
		const shown = await open();
		await waitFor(async () => expect(await button()).toBeEnabled());
		fireEvent.click(await button());
		const dialog = within(await screen.findByRole('dialog', { name: 'Run LN-105 headless' }));
		await waitFor(() => expect(dialog.getByRole('button', { name: 'Run headless' })).toBeEnabled());
		await act(async () => { fireEvent.click(dialog.getByRole('button', { name: 'Run headless' })); });
		expect(create).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'ws', key: 'LN-105', title: 'Vouchers', startNow: true, plan: { path: 'plans/LN-105', commit: 'a'.repeat(40) } }));
		await waitFor(() => expect(note).toHaveBeenCalledWith('a', 't1'));
		expect(chats.put).toHaveBeenCalledWith(noted);
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		const panel = within(await screen.findByRole('complementary', { name: 'Agent Stream' }));
		expect(panel.getByText('The run is starting.')).toBeInTheDocument();
		expect(await bar()).toHaveTextContent('The run of LN-105 is starting.');
		expect(within(await bar()).queryByRole('button')).not.toBeInTheDocument();
		// The event that the server wrote puts the task in the conversation, and its run fills the panel.
		held.events = [{ id: 1, kind: 'task_created', actor: 'person', workspaceId: 'ws', workspaceName: 'Shop', taskId: 't1', at: '2026-01-01T10:00:00.000Z' }];
		held.tasks = [ticket({ state: 'running', runId: 'r1', revision: 2 })];
		held.runs = [planning()];
		chats = { ...chats, list: [noted] };
		shown.rerender(page());
		await act(async () => { feed('/api/harness/events')?.onopen?.(); });
		expect(await panel.findByRole('list', { name: 'Progress for LN-105' })).toBeInTheDocument();
		expect(await screen.findByRole('article', { name: 'Task LN-105' })).toBeInTheDocument();
	});

	it('starts the queued task of the key, and says when the chat could not note it', async () => {
		held.tasks = [ticket()];
		const start = vi.spyOn(api, 'startHarnessTask').mockImplementation(async () => { held.tasks = [ticket({ startRequested: true, revision: 2 })]; return held.tasks[0]; });
		vi.spyOn(api, 'recordChatTask').mockRejectedValue(new ApiError('this chat belongs to no card'));
		await open();
		await waitFor(async () => expect(await button()).toBeEnabled());
		fireEvent.click(await button());
		const dialog = within(await screen.findByRole('dialog'));
		await waitFor(() => expect(dialog.getByRole('button', { name: 'Run headless' })).toBeEnabled());
		await act(async () => { fireEvent.click(dialog.getByRole('button', { name: 'Run headless' })); });
		expect(start).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }), expect.any(String), expect.objectContaining({ plan: { path: 'plans/LN-105', commit: 'a'.repeat(40) } }));
		expect(await screen.findByRole('alert')).toHaveTextContent('this chat belongs to no card');
		expect(screen.getByRole('complementary', { name: 'Agent Stream' })).toBeInTheDocument();
	});

	it('leaves the Agent Stream closed for a card that the person only queues', async () => {
		vi.spyOn(api, 'createHarnessTask').mockImplementation(async () => { held.tasks = [ticket()]; return ticket(); });
		const note = vi.spyOn(api, 'recordChatTask').mockResolvedValue(onCard());
		await open();
		await waitFor(async () => expect(await button()).toBeEnabled());
		fireEvent.click(await button());
		const dialog = within(await screen.findByRole('dialog'));
		fireEvent.click(dialog.getByRole('radio', { name: /Queue it/ }));
		await waitFor(() => expect(dialog.getByRole('button', { name: 'Add to the Task Queue' })).toBeEnabled());
		await act(async () => { fireEvent.click(dialog.getByRole('button', { name: 'Add to the Task Queue' })); });
		expect(note).toHaveBeenCalledWith('a', 't1');
		expect(screen.queryByRole('complementary', { name: 'Agent Stream' })).not.toBeInTheDocument();
		expect(await button()).toBeEnabled();
	});

	it.each<[string, () => void, string]>([
		['works', () => { held.tasks = [ticket({ state: 'running', runId: 'r1' })]; held.runs = [planning()]; }, 'The run of LN-105 is working. Plan'],
		['needs the person', () => { held.tasks = [ticket({ state: 'running', runId: 'r1', needsYou: true })]; held.runs = [planning()]; held.approvals = [approval('g1', 't1', { runId: 'r1' })]; }, 'The run of LN-105 needs you. Approve the plan'],
		['has finished', () => { held.tasks = [ticket({ state: 'done', runId: 'r1' })]; held.runs = [planning({ state: 'passed' })]; }, 'The run of LN-105 has finished.'],
		['did not pass', () => { held.tasks = [ticket({ state: 'blocked', runId: 'r1' })]; held.runs = [planning({ state: 'failed' })]; }, 'The run of LN-105 did not pass.']
	])('shows a run of the key that another place started, when it %s, and starts no second one', async (_name, arrange, line) => {
		arrange();
		await open();
		await waitFor(async () => expect(await bar()).toHaveTextContent(line));
		expect(within(await bar()).queryByRole('button', { name: 'Run headless' })).not.toBeInTheDocument();
		const panel = await screen.findByRole('complementary', { name: 'Agent Stream' });
		expect(await within(panel).findByRole('list', { name: 'Progress for LN-105' })).toBeInTheDocument();
		// The bar offers the run while the panel does not show it.
		expect(within(await bar()).queryByRole('button')).not.toBeInTheDocument();
		fireEvent.click(screen.getByTitle('Hide the Agent Stream'));
		fireEvent.click(within(await bar()).getByRole('button', { name: 'Show the run' }));
		expect(screen.getByRole('complementary', { name: 'Agent Stream' })).toBeInTheDocument();
	});

	it('names the run that a started card waits behind', async () => {
		held.status = status({ runLimits: { ws: 1 } });
		held.tasks = [ticket({ startRequested: true }), task('PM-1', { id: 't0', state: 'running', runId: 'r0' })];
		held.runs = [run('r0', 't0', { sourceKey: 'PM-1' })];
		await open();
		expect(await bar()).toHaveTextContent('The run of LN-105 waits. Starts when PM-1 ends. This workspace runs one task at a time.');
	});

	it('starts a new run after a stopped one', async () => {
		held.tasks = [ticket({ state: 'cancelled', runId: 'r1' })];
		held.runs = [planning({ state: 'cancelled' })];
		await open();
		await waitFor(async () => expect(await bar()).toHaveTextContent('The run of LN-105 is stopped. A new run starts at the plan check.'));
		expect(await button()).toBeEnabled();
	});
});
