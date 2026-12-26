import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RunWithHarnessDialog, harnessBranchFor } from './RunWithHarnessDialog';
import { initialHarnessState } from '../harness/harnessState';
import { apiHarnessClient } from '../harness/harnessClient';
import { task } from '../harness/testData';
import { useHarness } from '../harness/useHarness';
import type { HarnessController } from '../harness/useHarness';
import type { GitChange, HarnessSettings, HarnessTask, ItemSummary } from '../../lib/types';
import { api, ApiError } from '../../shared/api';
import { openRuntimeContext, RuntimeContextProvider } from '../../app/runtimeCapabilities';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const settings: HarnessSettings = {
	revision: 1, enabled: true, autoStart: true, requireReview: true, askQuestions: true,
	slots: { scout: 1, sorter: 1, planner: 1, coder: 1, reviewer: 1, qa: 1 }, paused: {}, sources: [], workspaces: [],
	modelPolicy: {
		planner: { engine: 'claudecode', model: 'claude-opus-5-5', maxTurns: 20 },
		plan_reviewer: { engine: 'claudecode', model: 'claude-sonnet-5-5', maxTurns: 10 },
		coder: { engine: 'codex', model: 'gpt-5', hardModel: 'gpt-5-pro', maxTurns: 40 },
		code_reviewer: { engine: 'claudecode', model: 'claude-sonnet-5-5', maxTurns: 10 },
		qa_fixer: { engine: 'codex', model: 'gpt-5', maxTurns: 20 }
	}
};
const item: ItemSummary = { id: 'p2', workspaceId: 'ws', workspaceName: 'Sample', branch: 'main', scope: 'platform', identifier: 'PM-2', title: 'Quiet card', description: 'What the ticket says', status: 'draft', tags: [], metadataSource: 'plan.yaml', itemPath: '' };
const planned: ItemSummary = { ...item, sourceMode: 'working_tree', itemPath: 'plans/platform/PM-2' };

function controller(): HarnessController {
	return {
		state: { ...initialHarnessState, loaded: true }, client: { ...apiHarnessClient, settings: vi.fn().mockResolvedValue(settings) }, dispatch: vi.fn(), refresh: vi.fn(), loadRun: vi.fn(),
		approve: vi.fn(), reject: vi.fn(), pin: vi.fn(), setPriority: vi.fn(), start: vi.fn(), startWith: vi.fn().mockResolvedValue(undefined), setQuestions: vi.fn(),
		createTask: vi.fn().mockImplementation(async (input: { key: string; startNow?: boolean }) => task(input.key, { startRequested: input.startNow })),
		cancelRun: vi.fn(), pauseRole: vi.fn(), resumeRole: vi.fn(), removeTask: vi.fn().mockResolvedValue(undefined), resetTask: vi.fn().mockResolvedValue(undefined)
	};
}

const before = 'a'.repeat(40);
const after = 'b'.repeat(40);
const change = (path: string): GitChange => ({ path, status: 'modified', staged: false, conflict: false });
const from = (text: string) => (_: string, element: Element | null) => element?.tagName === 'SMALL' && element.textContent === text;

// A checkout on main at `before`. A commit moves it to `after` and takes the files under its paths.
function checkout(changes: GitChange[] = []) {
	let head = before;
	let left = changes;
	const read = () => ({ workspaceId: 'ws', branch: 'main', ahead: 0, behind: 0, dirty: left.length > 0, conflicted: false, changes: left });
	return {
		status: vi.spyOn(api, 'gitStatus').mockImplementation(async () => read()),
		activity: vi.spyOn(api, 'gitActivity').mockImplementation(async () => [{ commit: head, committedAt: '', author: '', message: '', paths: [] }]),
		commit: vi.spyOn(api, 'gitCommit').mockImplementation(async (_id, input) => {
			head = after;
			left = left.filter((entry) => !input.paths.some((path) => entry.path.startsWith(`${path}/`)));
			return { ok: true, committed: true, status: read() };
		}),
		edit: (next: GitChange[]) => { left = next; }
	};
}

describe('RunWithHarnessDialog', () => {
	it('names the branch and the models, the approvals, and hands the card over to start now', async () => {
		const harness = controller();
		const onStarted = vi.fn();
		render(<RunWithHarnessDialog item={item} workspace={{ id: 'ws', name: 'Sample', path: '/repo', baselineBranch: 'main', sources: ['plans'], createdAt: '' }} harness={harness} onClose={vi.fn()} onStarted={onStarted} />);
		expect(screen.getByRole('dialog', { name: 'Run PM-2 headless' })).toBeInTheDocument();
		expect(screen.getByText('harness/PM-2-…')).toBeInTheDocument();
		expect(await screen.findByText((_, element) => element?.tagName === 'LI' && element.textContent === 'Writes the codeBuilder · Codex · gpt-5, Codex · gpt-5-pro when the plan is hard')).toBeInTheDocument();
		expect(screen.getByText('You approve the plan')).toBeInTheDocument();
		expect(screen.getByText('You try it, then hand it off')).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Run headless' }));
		await waitFor(() => expect(onStarted).toHaveBeenCalled());
		expect(harness.createTask).toHaveBeenCalledWith({ workspaceId: 'ws', key: 'PM-2', title: 'Quiet card', body: 'What the ticket says', startNow: true });
	});

	it('queues instead of starting and keeps the task from asking questions when unticked', async () => {
		const harness = controller();
		const onStarted = vi.fn();
		render(<RunWithHarnessDialog item={item} harness={harness} onClose={vi.fn()} onStarted={onStarted} />);
		await screen.findByText((_, element) => element?.tagName === 'LI' && (element.textContent?.startsWith('Writes the planPlanner · ') ?? false));
		fireEvent.click(screen.getByRole('radio', { name: /Queue it/ }));
		fireEvent.click(screen.getByRole('switch', { name: /may stop and ask me/ }));
		fireEvent.click(screen.getByRole('button', { name: 'Add to the Task Queue' }));
		await waitFor(() => expect(onStarted).toHaveBeenCalled());
		expect(harness.createTask).toHaveBeenCalledWith(expect.objectContaining({ startNow: false, askQuestions: false }));
	});

	it('shows Questions as the server decides it: the task, then its workspace, then the setting for every task', async () => {
		const workspace = (workspaceId: string, askQuestions?: boolean | null) => ({ workspaceId, askQuestions, verificationCommands: [], scope: [], models: {}, procedure: {} });
		const shows = async (props: { item: ItemSummary } | { task: HarnessTask }, patch: Partial<HarnessSettings>) => {
			const harness = controller();
			vi.mocked(harness.client.settings).mockResolvedValue({ ...settings, ...patch });
			render(<RunWithHarnessDialog {...props} harness={harness} onClose={vi.fn()} onStarted={vi.fn()} />);
			await screen.findByText((_, element) => element?.tagName === 'LI' && (element.textContent?.startsWith('Writes the planPlanner · ') ?? false));
			const { checked } = screen.getByRole<HTMLInputElement>('switch', { name: /may stop and ask me/ });
			cleanup();
			return checked;
		};
		expect(await shows({ item }, { workspaces: [workspace('ws', false)] })).toBe(false);
		expect(await shows({ item }, { askQuestions: false, workspaces: [workspace('ws', true)] })).toBe(true);
		expect(await shows({ task: task('PM-7') }, { workspaces: [workspace('ws', false)] })).toBe(false);
		expect(await shows({ task: task('PM-7', { askQuestions: true }) }, { workspaces: [workspace('ws', false)] })).toBe(true);
		// A workspace without its own value, and another workspace's, leave the setting for every task.
		expect(await shows({ item }, { askQuestions: false, workspaces: [workspace('ws', null), workspace('other', true)] })).toBe(false);
	});

	it('names the models that the workspace set for its own roles', async () => {
		const harness = controller();
		vi.mocked(harness.client.settings).mockResolvedValue({ ...settings, workspaceModels: true, workspaces: [{ workspaceId: 'ws', verificationCommands: [], scope: [], models: { coder: { engine: 'claudecode', model: 'claude-sonnet-5-5' } }, procedure: {} }] });
		render(<RunWithHarnessDialog item={item} harness={harness} onClose={vi.fn()} onStarted={vi.fn()} />);
		expect(await screen.findByText((_, element) => element?.tagName === 'LI' && element.textContent === 'Writes the codeBuilder · Claude · Sonnet 5.5')).toBeInTheDocument();
		expect(screen.getByText((_, element) => element?.tagName === 'LI' && element.textContent === 'Writes the planPlanner · Claude · Opus 5.5')).toBeInTheDocument();
	});

	it('says how the run ends by the workspace’s own review setting, then by the one for every task', async () => {
		const workspace = (workspaceId: string, requireReview?: boolean | null) => ({ workspaceId, requireReview, verificationCommands: [], scope: [], models: {}, procedure: {} });
		const ends = async (props: { item: ItemSummary } | { task: HarnessTask }, patch: Partial<HarnessSettings>) => {
			const harness = controller();
			vi.mocked(harness.client.settings).mockResolvedValue({ ...settings, ...patch });
			render(<RunWithHarnessDialog {...props} harness={harness} onClose={vi.fn()} onStarted={vi.fn()} />);
			await screen.findByText((_, element) => element?.tagName === 'LI' && (element.textContent?.startsWith('Writes the planPlanner · ') ?? false));
			const last = within(screen.getByRole('region', { name: 'How the run goes' })).getAllByRole('listitem').at(-1)?.querySelector('strong')?.textContent;
			cleanup();
			return last;
		};
		const tries = 'You try it, then hand it off';
		const opens = 'The draft pull request opens';
		expect(await ends({ item }, { workspaces: [workspace('ws', false)] })).toBe(opens);
		expect(await ends({ item }, { requireReview: false, workspaces: [workspace('ws', true)] })).toBe(tries);
		expect(await ends({ task: task('PM-7') }, { workspaces: [workspace('ws', false)] })).toBe(opens);
		// A workspace without its own value, and another workspace's, leave the setting for every task.
		expect(await ends({ item }, { requireReview: false, workspaces: [workspace('ws', null), workspace('other', true)] })).toBe(opens);
	});

	it('starts a task that is already queued, and offers no queueing', async () => {
		const harness = controller();
		const onStarted = vi.fn();
		const queued = task('PM-7', { title: 'Queued ticket' });
		render(<RunWithHarnessDialog task={queued} harness={harness} onClose={vi.fn()} onStarted={onStarted} />);
		expect(screen.getByRole('dialog', { name: 'Run PM-7 headless' })).toHaveTextContent('Queued ticket');
		expect(screen.queryByRole('radio', { name: /Queue it/ })).not.toBeInTheDocument();
		expect(harness.startWith).not.toHaveBeenCalled();
		await screen.findByText((_, element) => element?.tagName === 'LI' && (element.textContent?.startsWith('Writes the planPlanner · ') ?? false));
		fireEvent.click(screen.getByRole('switch', { name: /may stop and ask me/ }));
		fireEvent.click(screen.getByRole('button', { name: 'Run headless' }));
		await waitFor(() => expect(onStarted).toHaveBeenCalledWith(queued));
		expect(harness.startWith).toHaveBeenCalledWith(queued, { plan: undefined, askQuestions: false });
		expect(harness.setQuestions).not.toHaveBeenCalled();
		expect(harness.createTask).not.toHaveBeenCalled();
	});

	it('shows why Headless refused', async () => {
		const harness = controller();
		(harness.createTask as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('PM-2 already ran through Headless and does not reopen'));
		render(<RunWithHarnessDialog item={item} harness={harness} onClose={vi.fn()} onStarted={vi.fn()} />);
		fireEvent.click(screen.getByRole('button', { name: 'Run headless' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Headless could not take this card.');
	});

	it('starts from the ready plan of a key: the Plan step is skipped and the payload names the commit', async () => {
		const git = checkout();
		const harness = controller();
		const onStarted = vi.fn();
		render(<RunWithHarnessDialog item={planned} harness={harness} onClose={vi.fn()} onStarted={onStarted} />);
		expect(await screen.findByText(from('From main at aaaaaaa. Headless never pushes to it.'))).toBeInTheDocument();
		expect(screen.getByText('Skipped · the plan is ready').closest('li')).toHaveTextContent('Writes the plan');
		expect(screen.getByText('Only if the check sends the plan back.')).toBeInTheDocument();
		expect(screen.getByText('The next free Checker takes it')).toBeInTheDocument();
		expect(screen.queryByLabelText('Commit message')).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Run headless' }));
		await waitFor(() => expect(onStarted).toHaveBeenCalled());
		expect(git.commit).not.toHaveBeenCalled();
		expect(harness.createTask).toHaveBeenCalledWith({ workspaceId: 'ws', key: 'PM-2', title: 'Quiet card', body: 'What the ticket says', startNow: true, plan: { path: 'plans/platform/PM-2', commit: before } });
	});

	it('lists the uncommitted files of the plan, commits its folder alone and starts from the new commit', async () => {
		const git = checkout([change('plans/platform/PM-2/README.md'), change('plans/platform/PM-20/README.md'), change('src/app.ts')]);
		const harness = controller();
		const onStarted = vi.fn();
		render(<RunWithHarnessDialog item={planned} harness={harness} onClose={vi.fn()} onStarted={onStarted} />);
		const files = await screen.findByRole('list', { name: 'Plan files not committed' });
		expect(within(files).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['modifiedREADME.md']);
		expect(screen.getByText(from('From main at aaaaaaa, after Start commits the plan. Headless never pushes to it.'))).toBeInTheDocument();
		const message = screen.getByLabelText('Commit message');
		expect(message).toHaveValue('PM-2: Plan Quiet card');
		fireEvent.change(message, { target: { value: ' ' } });
		expect(screen.getByRole('button', { name: 'Run headless' })).toBeDisabled();
		fireEvent.change(message, { target: { value: 'PM-2: Finish the plan' } });
		fireEvent.click(screen.getByRole('button', { name: 'Run headless' }));
		await waitFor(() => expect(onStarted).toHaveBeenCalled());
		expect(git.commit).toHaveBeenCalledWith('ws', { message: 'PM-2: Finish the plan', paths: ['plans/platform/PM-2'] });
		expect(harness.createTask).toHaveBeenCalledWith(expect.objectContaining({ plan: { path: 'plans/platform/PM-2', commit: after } }));
	});

	it('starts a queued task from the plan of its card', async () => {
		checkout();
		const harness = controller();
		const queued = task('PM-2');
		render(<RunWithHarnessDialog item={planned} task={queued} harness={harness} onClose={vi.fn()} onStarted={vi.fn()} />);
		await screen.findByText(from('From main at aaaaaaa. Headless never pushes to it.'));
		fireEvent.click(screen.getByRole('button', { name: 'Run headless' }));
		await waitFor(() => expect(harness.startWith).toHaveBeenCalledWith(queued, { plan: { path: 'plans/platform/PM-2', commit: before }, askQuestions: undefined }));
	});

	it('stays open with the reason when a queued task does not start, and starts it on the next try', async () => {
		const start = vi.spyOn(api, 'startHarnessTask')
			.mockRejectedValueOnce(new ApiError('state moved', undefined, undefined, { status: 409 }))
			.mockImplementation(async (started) => task('PM-7', { ...started, startRequested: true, revision: 6 }));
		let latest = task('PM-7', { revision: 4 });
		// The page reads the tasks when it opens, and again after a start that failed.
		const read = vi.fn(async () => { if (read.mock.calls.length > 1) latest = { ...latest, revision: 5 }; return [latest]; });
		const client = { ...apiHarnessClient, settings: async () => settings, tasks: read, status: async () => { throw new Error('unused'); } };
		const onStarted = vi.fn();
		const onClose = vi.fn();
		function Page() {
			const harness = useHarness(client);
			return <RunWithHarnessDialog task={latest} harness={harness} onClose={onClose} onStarted={onStarted} />;
		}
		render(<Page />);
		fireEvent.click(screen.getByRole('switch', { name: /may stop and ask me/ }));
		fireEvent.click(screen.getByRole('button', { name: 'Run headless' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Someone changed this first.');
		expect(onStarted).not.toHaveBeenCalled();
		expect(onClose).not.toHaveBeenCalled();
		expect(screen.getByRole('switch', { name: /may stop and ask me/ })).not.toBeChecked();
		fireEvent.click(screen.getByRole('button', { name: 'Run headless' }));
		await waitFor(() => expect(onStarted).toHaveBeenCalled());
		expect(start.mock.calls.map(([started, , choices]) => [started.revision, choices?.askQuestions])).toEqual([[4, false], [5, false]]);
	});

	it('repeats a start under the same key when the answer got lost', async () => {
		const start = vi.spyOn(api, 'startHarnessTask').mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(task('PM-7', { startRequested: true }));
		const client = { ...apiHarnessClient, settings: async () => settings, status: async () => { throw new Error('network'); } };
		const queued = task('PM-7');
		const onStarted = vi.fn();
		function Page() {
			return <RunWithHarnessDialog task={queued} harness={useHarness(client)} onClose={vi.fn()} onStarted={onStarted} />;
		}
		render(<Page />);
		fireEvent.click(screen.getByRole('button', { name: 'Run headless' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Headless could not start this task.');
		fireEvent.click(screen.getByRole('button', { name: 'Run headless' }));
		await waitFor(() => expect(onStarted).toHaveBeenCalled());
		expect(start.mock.calls[1][1]).toBe(start.mock.calls[0][1]);
	});

	it('does not commit the plan again when the start after the commit failed', async () => {
		const git = checkout([change('plans/platform/PM-2/README.md')]);
		const harness = controller();
		(harness.createTask as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new ApiError('Headless is off', undefined, undefined, { status: 503 }));
		const onStarted = vi.fn();
		render(<RunWithHarnessDialog item={planned} harness={harness} onClose={vi.fn()} onStarted={onStarted} />);
		await screen.findByRole('list', { name: 'Plan files not committed' });
		fireEvent.click(screen.getByRole('button', { name: 'Run headless' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Headless is off');
		fireEvent.click(screen.getByRole('button', { name: 'Run headless' }));
		await waitFor(() => expect(onStarted).toHaveBeenCalled());
		expect(git.commit).toHaveBeenCalledTimes(1);
		expect(harness.createTask).toHaveBeenLastCalledWith(expect.objectContaining({ plan: { path: 'plans/platform/PM-2', commit: after } }));
	});

	it('goes on from its own commit when the checkout could not be read after it', async () => {
		const git = checkout([change('plans/platform/PM-2/README.md')]);
		const harness = controller();
		const onStarted = vi.fn();
		render(<RunWithHarnessDialog item={planned} harness={harness} onClose={vi.fn()} onStarted={onStarted} />);
		await screen.findByRole('list', { name: 'Plan files not committed' });
		const status = git.status.getMockImplementation()!;
		git.status.mockImplementationOnce(status).mockRejectedValueOnce(new ApiError('Git is busy'));
		fireEvent.click(screen.getByRole('button', { name: 'Run headless' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Git is busy');
		fireEvent.click(screen.getByRole('button', { name: 'Run headless' }));
		await waitFor(() => expect(onStarted).toHaveBeenCalled());
		expect(git.commit).toHaveBeenCalledTimes(1);
		expect(harness.createTask).toHaveBeenCalledWith(expect.objectContaining({ plan: { path: 'plans/platform/PM-2', commit: after } }));
	});

	it('shows the plan a queued task already holds', () => {
		const queued = task('PM-7', { plan: { path: 'plans/platform/PM-7', commit: before, branch: 'feature/PM-7' } });
		render(<RunWithHarnessDialog task={queued} harness={controller()} onClose={vi.fn()} onStarted={vi.fn()} />);
		expect(screen.getByText('Skipped · the plan is ready')).toBeInTheDocument();
		expect(screen.getByText(from('From feature/PM-7 at aaaaaaa. Headless never pushes to it.'))).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Run headless' })).toBeEnabled();
	});

	it('does not start when the checkout changed while it was open', async () => {
		const git = checkout();
		const harness = controller();
		render(<RunWithHarnessDialog item={planned} harness={harness} onClose={vi.fn()} onStarted={vi.fn()} />);
		await screen.findByText(from('From main at aaaaaaa. Headless never pushes to it.'));
		git.edit([change('plans/platform/PM-2/README.md')]);
		fireEvent.click(screen.getByRole('button', { name: 'Run headless' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('The checkout changed since this opened.');
		expect(screen.getByRole('list', { name: 'Plan files not committed' })).toBeInTheDocument();
		expect(git.commit).not.toHaveBeenCalled();
		expect(harness.createTask).not.toHaveBeenCalled();
	});

	it('does not start when the commit fails, and says why', async () => {
		const git = checkout([change('plans/platform/PM-2/README.md')]);
		git.commit.mockRejectedValue(new ApiError('A hook refused the commit', undefined, undefined, { status: 409 }));
		const harness = controller();
		render(<RunWithHarnessDialog item={planned} harness={harness} onClose={vi.fn()} onStarted={vi.fn()} />);
		await screen.findByRole('list', { name: 'Plan files not committed' });
		fireEvent.click(screen.getByRole('button', { name: 'Run headless' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('A hook refused the commit');
		expect(harness.createTask).not.toHaveBeenCalled();
	});

	it('says what to commit and keeps Start off when Git is off', () => {
		const git = checkout();
		render(
			<RuntimeContextProvider value={{ ...openRuntimeContext, capabilities: { ...openRuntimeContext.capabilities, git: false } }}>
				<RunWithHarnessDialog item={planned} harness={controller()} onClose={vi.fn()} onStarted={vi.fn()} />
			</RuntimeContextProvider>
		);
		expect(screen.getByRole('region', { name: 'Plan' })).toHaveTextContent('Git is off on this server, so Headless cannot start from this plan here. Commit plans/platform/PM-2 on your own machine.');
		expect(screen.getByRole('button', { name: 'Run headless' })).toBeDisabled();
		expect(git.status).not.toHaveBeenCalled();
	});

	it('leaves a plan on another branch to the server', async () => {
		const git = checkout();
		const harness = controller();
		render(<RunWithHarnessDialog item={{ ...planned, sourceMode: 'snapshot', branch: 'feature/PM-2' }} harness={harness} onClose={vi.fn()} onStarted={vi.fn()} />);
		fireEvent.click(screen.getByRole('button', { name: 'Run headless' }));
		await waitFor(() => expect(harness.createTask).toHaveBeenCalledWith(expect.objectContaining({ plan: undefined })));
		expect(git.status).not.toHaveBeenCalled();
	});

	it('names the branch the way Headless does', () => {
		expect(harnessBranchFor('PM-2')).toBe('harness/PM-2-…');
		expect(harnessBranchFor('a key/with spaces')).toBe('harness/a-key-with-spaces-…');
	});
});
